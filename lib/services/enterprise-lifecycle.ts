import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { ValidationError } from '@/lib/utils/errors';
import { enqueuePlatformEvent } from './platform-delivery';

const days = z.coerce.number().int().min(1).max(365);

export async function initializeEnterpriseTrial(db: PoolClient, organizationId: string, policy: 'standard' | 'pilot') {
  if (policy === 'pilot' && process.env.ENTERPRISE_PILOTS_ENABLED !== 'true') {
    throw new ValidationError('Enterprise pilots are disabled');
  }
  const duration =
    policy === 'pilot'
      ? days.parse(process.env.ENTERPRISE_PILOT_TRIAL_DAYS ?? 60)
      : days.parse(process.env.ENTERPRISE_STANDARD_TRIAL_DAYS ?? 7);
  const grace = z.coerce
    .number()
    .int()
    .min(0)
    .max(30)
    .parse(process.env.ENTERPRISE_GRACE_DAYS ?? 5);
  const lead = z.coerce
    .number()
    .int()
    .min(0)
    .max(duration)
    .parse(process.env.ENTERPRISE_INVOICE_LEAD_DAYS ?? 5);
  // Only initialize the coverage row inserted by the creation trigger in this transaction.
  const result = await db.query(
    `UPDATE enterprise_coverage SET trial_policy=$2,trial_started_at=now(),trial_days=$3,
     grace_days=$4,invoice_lead_days=$5,trial_ends_at=now()+$3::integer*interval '24 hours'
     WHERE organization_id=$1 AND trial_policy IS NULL AND paid_until IS NULL
       AND xmin = pg_current_xact_id()::xid`,
    [organizationId, policy, duration, grace, lead],
  );
  if (result.rowCount !== 1) throw new Error('Expected newly created Enterprise coverage');
  await enqueuePlatformEvent(db, organizationId, 'trial.started', organizationId);
  return { policy, duration, grace, lead };
}
