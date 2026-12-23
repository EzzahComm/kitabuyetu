import { createHash } from 'node:crypto';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { ConflictError, ForbiddenError } from '@/lib/utils/errors';

const requestId = 'FIN-20261216-01';
const cases = {
  A: {
    title: 'Duplicate postings',
    count: 2,
    kes: 150,
    proposal:
      'Retain both receipt entries. Cancel the two extra recoveries (KES 50 and 100) and link the originals. Debit 4001 and credit 1001 in an open period on the Nairobi execution date. Cash, income and completed contributions each decrease by KES 150.',
    fingerprint: 'c0e689e58269a7684f709980b7f701be80a1806f62df9ec3aa0cb37f72a37d22',
  },
  B: {
    title: 'Missing payment links',
    count: 7,
    kes: 2500,
    proposal:
      'Link seven existing contributions to their completed payments. Preserve all journals, contributions and balances.',
    fingerprint: '70790db52784aceeb226f53ec921123e2cd14ff23cb0c7b5a44176c95c0940b6',
  },
};
export const reviewSchema = z
  .object({
    requestId: z.literal(requestId),
    batch: z.enum(['A', 'B']),
    scope: z.string().regex(/^[a-f0-9]{64}$/),
    action: z.enum(['submit', 'approve', 'reject']),
    reference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,95}$/, 'Enter a restricted record reference (3–96 characters).'),
  })
  .strict();
type Input = z.infer<typeof reviewSchema>;
type EventRow = {
  batch: Input['batch'];
  action: Input['action'];
  actor: string;
  scope_hash: string;
  evidence_ref: string;
  recorded_at: string;
};

export async function financeReviews(userId: string, input?: Input) {
  return withAdminDb(async (db) => {
    const actor = userId.toLowerCase();
    const active = await db.query(
      "SELECT id FROM members WHERE id=$1 AND platform_role='super_admin' AND is_active FOR SHARE",
      [actor],
    );
    if (!active.rowCount) throw new ForbiddenError();
    if (input) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [requestId + input.batch]);
    const { rows } = await db.query<EventRow>(
      'SELECT batch,action,actor,scope_hash,evidence_ref,recorded_at FROM finance_reviews.events WHERE request_id=$1 ORDER BY recorded_at,id',
      [requestId],
    );
    const batches = (['A', 'B'] as const).flatMap((batch) => {
      const maker = process.env['FIN_20261216_01_' + batch + '_MAKER']?.toLowerCase();
      const reviewer = process.env['FIN_20261216_01_' + batch + '_REVIEWER']?.toLowerCase();
      if (
        !maker ||
        !reviewer ||
        maker === reviewer ||
        ![maker, reviewer].includes(actor) ||
        ![maker, reviewer].every((id) => z.string().uuid().safeParse(id).success)
      )
        return [];
      const scope = createHash('sha256')
        .update(JSON.stringify({ requestId, batch, maker, reviewer, ...cases[batch] }))
        .digest('hex');
      const history = rows.filter((e) => e.batch === batch);
      const submission = history.find((e) => e.action === 'submit');
      const decision = history.find((e) => e.action !== 'submit');
      const stale = history.some((e) => e.scope_hash !== scope);
      const actions: Input['action'][] = [];
      if (!stale && !decision) {
        if (!submission && actor === maker) actions.push('submit');
        if (submission?.actor === maker && actor === reviewer) actions.push('approve', 'reject');
      }
      return [
        {
          ...cases[batch],
          requestId,
          batch,
          scope,
          history,
          actions,
          status: stale
            ? 'Scope changed'
            : decision?.action === 'approve'
              ? 'Finance approved'
              : decision
                ? 'Rejected'
                : submission
                  ? 'Awaiting review'
                  : 'Awaiting preparation',
        },
      ];
    });
    if (!batches.length) throw new ForbiddenError('No finance review assignment.');
    if (input) {
      const target = batches.find((b) => b.batch === input.batch);
      if (!target) throw new ForbiddenError();
      if (target.scope !== input.scope || target.history.some((e) => e.scope_hash !== target.scope))
        throw new ConflictError('Scope changed. Prepare a new request.');
      const previous = target.history.find((e) => e.actor === actor);
      if (previous && previous.action === input.action && previous.evidence_ref === input.reference) return batches;
      if (!target.actions.includes(input.action)) throw new ConflictError('Action unavailable. Refresh the review.');
      await db.query(
        'INSERT INTO finance_reviews.events(request_id,batch,scope_hash,action,actor,evidence_ref) VALUES ($1,$2,$3,$4,$5,$6)',
        [requestId, input.batch, target.scope, input.action, actor, input.reference],
      );
    }
    return batches;
  });
}
export type FinanceBatch = Awaited<ReturnType<typeof financeReviews>>[number];
