import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withPlatformRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import type { OutreachDraft } from '@/lib/enterprise-outreach';
import { badRequest, errorResponse, ok } from '@/lib/utils/response';

const revision = { id: z.string().uuid(), revision: z.number().int().nonnegative() };
const changeSchema = z.discriminatedUnion('action', [
  z.object({
    ...revision,
    action: z.literal('edit'),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/),
    body: z.string().trim().min(1).max(10000),
  }),
  z.object({ ...revision, action: z.literal('submit') }),
  z.object({ ...revision, action: z.literal('approve') }),
  z.object({ ...revision, action: z.literal('return') }),
]);

const transitions = {
  edit: ['draft', 'draft'],
  submit: ['draft', 'pending_review'],
  approve: ['pending_review', 'approved'],
  return: ['pending_review', 'draft'],
} as const;

export async function GET(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async () => {
    const drafts = await withAdminDb(async (db) => {
      const { rows } = await db.query<OutreachDraft>(
        'SELECT * FROM public.enterprise_outreach_drafts ORDER BY organization',
      );
      return rows;
    });
    return ok(drafts);
  });
}

export async function PATCH(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async ({ userId }) => {
    const parsed = changeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest('Invalid draft change');

    const change = parsed.data;
    const [previous, next] = transitions[change.action];
    const updated = await withAdminDb(async (db) => {
      const {
        rows: [draft],
      } = await db.query<OutreachDraft>(
        `UPDATE public.enterprise_outreach_drafts
            SET status = $4,
                revision = revision + 1,
                subject = COALESCE($6, subject),
                body = COALESCE($7, body),
                submitted_by = CASE WHEN $4 = 'draft' THEN NULL
                                    WHEN $8 = 'submit' THEN $5::uuid
                                    ELSE submitted_by END
          WHERE id = $1 AND revision = $2 AND status = $3
            AND ($8 <> 'approve' OR submitted_by <> $5::uuid)
          RETURNING *`,
        [
          change.id,
          change.revision,
          previous,
          next,
          userId,
          change.action === 'edit' ? change.subject : null,
          change.action === 'edit' ? change.body : null,
          change.action,
        ],
      );
      if (!draft) return null;

      await db.query(
        `INSERT INTO public.enterprise_outreach_review_events (draft_id, actor_id, revision, action)
         VALUES ($1, $2, $3, $4)`,
        [draft.id, userId, draft.revision, change.action],
      );
      return draft;
    });
    return updated
      ? ok(updated)
      : errorResponse('Draft changed or this review action is unavailable. Refresh and try again.', 'CONFLICT', 409);
  });
}
