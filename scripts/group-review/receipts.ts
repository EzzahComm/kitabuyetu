import { createHash } from 'node:crypto';
import { z } from 'zod/v3';
import type { inbox } from './inbox';

export const workflow = '01a29f28-195c-73a2-a68c-cf3269623811';
export const version = '01a29f2f-49f3-7512-9990-519ee69131aa';
export const fingerprint = (payload: string, signature: string) =>
  createHash('sha256')
    .update(JSON.stringify([payload, signature]))
    .digest('hex');
const run = z.object({
  id: z.string().min(1),
  kind: z.literal('live'),
  workflow_id: z.literal(workflow),
  workflow_version_id: z.literal(version),
  status: z.literal('finished'),
  error: z.null().optional(),
  trigger_id: z.string().min(1),
  input: z.object({ payload: z.string(), signature: z.string() }),
  output: z.object({
    verified: z.literal(true),
    send: z.literal(false),
    contact: z.literal('hold'),
    key: z.string(),
    ref: z.string(),
    taskId: z.string(),
    milestone: z.string(),
    action: z.string().min(1),
  }),
});
type Box = ReturnType<typeof inbox>;
type Query = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
export async function reconcile(box: Box, query: Query) {
  const pending = box.db
    .prepare('SELECT r.id,p.hash FROM reviews r JOIN proofs p ON r.id=p.id WHERE r.run IS NULL')
    .all();
  if (!pending.length) return 0;
  const rows = z
    .array(
      z.object({
        id: z.string(),
        kind: z.string(),
        status: z.string(),
        workflow_version_id: z.string().nullish(),
        input: z.unknown(),
      }),
    )
    .parse(await query('list_workflow_runs', { workflow, kind: 'live', maxItems: 100 }));
  let matched = 0;
  for (const item of pending) {
    const hits = rows.filter((row) => {
      if (row.kind !== 'live' || row.workflow_version_id !== version) return false;
      const input = run.shape.input.safeParse(row.input);
      return input.success && fingerprint(input.data.payload, input.data.signature) === item.hash;
    });
    if (hits.length !== 1 || hits[0].status !== 'finished') continue;
    const candidate = run.safeParse(await query('check_workflow_run', { workflow, run: hits[0].id }));
    if (!candidate.success) continue;
    const result = candidate.data;
    if (
      result.id !== hits[0].id ||
      result.output.key !== item.id ||
      fingerprint(result.input.payload, result.input.signature) !== item.hash
    )
      continue;
    box.confirm(result);
    matched++;
  }
  return matched;
}
