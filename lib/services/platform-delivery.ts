import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { insertJob } from '@/lib/jobs/db';

const destinations = ['clickup', 'slack', 'sheets'] as const;
type Destination = (typeof destinations)[number];
type EventType =
  | 'clickup.bootstrap'
  | 'clickup.support'
  | 'trial.started'
  | 'invoice.settled'
  | 'customer.health_changed'
  | 'customer.followup'
  | 'onboarding.completed';
export interface Delivery {
  id: string;
  organization_id: string;
  event_type: EventType;
  entity_key: string;
  destination: Destination;
  created_at: Date;
}
type Adapters = Partial<Record<Destination, (delivery: Readonly<Delivery>) => Promise<void>>>;
// Only register provisioned adapters. They must use delivery.id as their stable
// idempotency key and scope all source lookups by organization_id.
const adapters: Adapters = {
  slack: async (d) => (await import('./platform-slack')).sendSlackAlert(d),
  clickup: async (d) => (await import('./platform-clickup')).syncClickUp(d),
};
function enabled(destination: Destination) {
  return process.env['PLATFORM_' + destination.toUpperCase() + '_ENABLED'] === 'true';
}

export async function enqueuePlatformEvent(db: PoolClient, org: string, type: EventType, key: string) {
  for (const destination of destinations.filter(enabled)) {
    // Sheets reconciles complete snapshots on a separate schedule, including deletions.
    if (destination === 'sheets') continue;
    if (type.startsWith('clickup.') && destination !== 'clickup') continue;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO platform_integration_deliveries (organization_id,event_type,entity_key,destination)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
      [org, type, key, destination],
    );
    if (rows.length) {
      const id = rows[0].id;
      const job = await insertJob('platform_delivery', { id }, { dedup_key: 'platform:' + id, max_attempts: 5 }, db);
      if (!job) throw new Error('Platform delivery queue conflict');
    }
  }
}

export async function deliverPlatformEvent(payload: unknown, providers: Adapters = adapters) {
  const { id } = z.object({ id: z.string().uuid() }).strict().parse(payload);
  // Fence concurrent workers without holding a database transaction across network I/O.
  const claim = await withAdminDb(async (db) => {
    const { rows } = await db.query<Delivery & { lease_token: string }>(
      `UPDATE platform_integration_deliveries SET lease_token=gen_random_uuid(),lease_until=now()+interval '1 minute'
       WHERE id=$1 AND delivered_at IS NULL AND (lease_until IS NULL OR lease_until<=now())
       RETURNING id,organization_id,event_type,entity_key,destination,created_at,lease_token`,
      [id],
    );
    if (rows[0]) return rows[0];
    const pending = await db.query(
      'SELECT 1 FROM platform_integration_deliveries WHERE id=$1 AND delivered_at IS NULL',
      [id],
    );
    return pending.rowCount ? 'busy' : null;
  });
  if (!claim) return { message: 'No outstanding delivery' };
  if (claim === 'busy') return { message: 'Delivery already in progress', deferSeconds: 60 };
  const { lease_token: token, ...delivery } = claim;
  const send = providers[delivery.destination];
  try {
    if (!enabled(delivery.destination) || !send) throw new Error('Unavailable');
    await send(delivery);
  } catch {
    await withAdminDb((db) =>
      db.query(
        'UPDATE platform_integration_deliveries SET lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2',
        [id, token],
      ),
    );
    throw new Error('Platform delivery failed');
  }
  const result = await withAdminDb((db) =>
    db.query(
      'UPDATE platform_integration_deliveries SET delivered_at=now(),lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2',
      [id, token],
    ),
  );
  if (!result.rowCount) throw new Error('Delivery lease expired');
  return { message: 'Platform event delivered' };
}
