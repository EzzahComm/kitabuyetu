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
    if (
      !hits.length ||
      hits.some((row) => row.status !== 'finished') ||
      new Set(hits.map((row) => row.id)).size !== hits.length
    )
      continue;
    const details = [];
    let ambiguous = false;
    for (const hit of hits) {
      const entry = z
        .object({
          id: z.literal(hit.id),
          kind: z.literal('live'),
          workflow_id: z.literal(workflow),
          workflow_version_id: z.literal(version),
          status: z.literal('finished'),
          error: z.null().optional(),
          trigger_id: z.string().min(1),
          input: run.shape.input,
          output: z
            .object({
              send: z.literal(false),
              contact: z.literal('hold'),
              verified: z.boolean(),
              duplicate: z.boolean().optional(),
              key: z.literal(String(item.id)),
              taskId: z.string(),
            })
            .passthrough(),
        })
        .safeParse(await query('check_workflow_run', { workflow, run: hit.id }));
      if (!entry.success || fingerprint(entry.data.input.payload, entry.data.input.signature) !== item.hash) {
        ambiguous = true;
        break;
      }
      const o = entry.data.output;
      if (o.verified === (o.duplicate === true)) {
        ambiguous = true;
        break;
      }
      details.push(entry.data);
    }
    const accepted = details.filter((d) => d.output.verified);
    if (ambiguous || accepted.length !== 1 || details.some((d) => d.output.taskId !== accepted[0].output.taskId))
      continue;
    const candidate = run.safeParse(accepted[0]);
    if (!candidate.success) continue;
    box.confirm(candidate.data);
    matched++;
  }
  return matched;
}
