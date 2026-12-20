import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withPlatformRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import { OUTREACH_ELIGIBILITY, type OutreachDraft, type OutreachDraftSummary } from '@/lib/enterprise-outreach';
import { OUTREACH_SUPPRESSED, outreachDeliveryEnabled } from '@/lib/services/enterprise-outreach-delivery.service';
import { badRequest, created, errorResponse, notFound, ok } from '@/lib/utils/response';

const messageFields = {
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\r\n]+$/),
  body: z.string().trim().min(1).max(10000),
};
const contactSchema = z.object({
  organization: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254).toLowerCase(),
  source_url: z.url({ protocol: /^https?$/ }).max(2048),
  source_checked_on: z.iso.date(),
});
const intakeSchema = z.union([
  contactSchema.extend(messageFields),
  z.object({
    prospects: z
      .array(
        contactSchema.extend({
          focus: z.enum(['savings_groups', 'enterprise_development', 'community_programmes']),
        }),
      )
      .min(1)
      .max(100),
  }),
]);

const introductionTopics = {
  savings_groups: 'digitising savings, welfare and financial records for every group',
  enterprise_development: 'giving programme managers one real-time view of participating groups and their finances',
  community_programmes: 'coordinating group records across teams, locations and field offices',
};

function generateIntroduction(prospect: z.infer<typeof contactSchema> & { focus: keyof typeof introductionTopics }) {
  const topic = introductionTopics[prospect.focus];
  return {
    subject: 'Digitise group savings and welfare records in real time',
    body: `Hello ${prospect.organization} programme team,

I’m reaching out because Kitabu Yetu helps programme managers digitise savings, welfare and financial records for chamas and community groups. Each group keeps its own records, while authorised teams get a shared, real-time view of contributions, welfare activity, balances and reports across locations.

The result is ${topic}, without waiting for paper books, spreadsheets or end-of-month consolidation. Would you be open to a 20-minute demonstration with your programme and finance leads?

If you prefer that we do not follow up, please reply to let us know.`,
  };
}
const revision = { id: z.string().uuid(), revision: z.number().int().nonnegative() };
const changeSchema = z.discriminatedUnion('action', [
  z.object({ ...revision, action: z.literal('edit'), ...messageFields }),
  z.object({
    ...revision,
    action: z.literal('eligibility'),
    eligibility: z.enum(OUTREACH_ELIGIBILITY),
    reason: z.string().trim().min(1).max(2000),
  }),
  z.object({ ...revision, action: z.literal('submit') }),
  z.object({ ...revision, action: z.literal('approve') }),
  z.object({ ...revision, action: z.literal('approve_and_send') }),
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
    const id = request.nextUrl.searchParams.get('id');
    if (id !== null) {
      if (!z.string().uuid().safeParse(id).success) return badRequest('Invalid draft ID');
      const draft = await withAdminDb(async (db) => {
        const {
          rows: [row],
        } = await db.query<OutreachDraft>(
          'SELECT *, source_checked_on::text FROM public.enterprise_outreach_drafts WHERE id = $1',
          [id],
        );
        return row;
      });
      return draft
        ? ok({ ...draft, delivery_enabled: outreachDeliveryEnabled() })
        : notFound('Prospect draft not found');
    }

    if (request.nextUrl.searchParams.get('view') === 'summary') {
      const drafts = await withAdminDb(async (db) => {
        const { rows } = await db.query<OutreachDraftSummary>(
          `SELECT id, organization, email, subject, status, eligibility, revision, submitted_by
             FROM public.enterprise_outreach_drafts ORDER BY organization, id`,
        );
        return rows;
      });
      return ok(drafts);
    }

    const drafts = await withAdminDb(async (db) => {
      const { rows } = await db.query<OutreachDraft>(
        'SELECT *, source_checked_on::text FROM public.enterprise_outreach_drafts ORDER BY organization, id',
      );
      return rows;
    });
    return ok(drafts);
  });
}

export async function POST(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async ({ userId }) => {
    const parsed = intakeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest('Enter a valid organization, email, source, date and message or focus.');

    const batch = 'prospects' in parsed.data;
    const prospects =
      'prospects' in parsed.data
        ? parsed.data.prospects.map((prospect) => ({ ...prospect, ...generateIntroduction(prospect) }))
        : [parsed.data];

    const drafts = await withAdminDb(async (db) => {
      const { rows } = await db.query<OutreachDraft>(
        `WITH imported AS (
           SELECT DISTINCT ON (contact->>'email') contact, position
             FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS source(contact, position)
            ORDER BY contact->>'email', position
         ),
         inserted AS (
           INSERT INTO public.enterprise_outreach_drafts
             (organization, email, source_url, source_checked_on, subject, body, status, submitted_by)
           SELECT contact->>'organization', contact->>'email', contact->>'source_url',
                  (contact->>'source_checked_on')::date, contact->>'subject', contact->>'body', $2, $3
             FROM imported
            ORDER BY contact->>'email'
           ON CONFLICT (email) DO NOTHING
           RETURNING *
         ),
         recorded AS (
           INSERT INTO public.enterprise_outreach_review_events (draft_id, actor_id, revision, action)
           SELECT id, $4, revision, $5 FROM inserted
           RETURNING draft_id
         )
         SELECT inserted.*, inserted.source_checked_on::text
           FROM inserted
           JOIN recorded ON recorded.draft_id = inserted.id
           JOIN imported ON imported.contact->>'email' = inserted.email
          ORDER BY imported.position`,
        [
          JSON.stringify(prospects),
          batch ? 'pending_review' : 'draft',
          batch ? userId : null,
          userId,
          batch ? 'submit' : 'create',
        ],
      );
      return rows;
    });

    if (batch) return created({ drafts, duplicates: prospects.length - drafts.length });
    return drafts[0] ? created(drafts[0]) : errorResponse('This email already has a prospect draft.', 'CONFLICT', 409);
  });
}

export async function PATCH(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async ({ userId }) => {
    const parsed = changeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest('Invalid draft change');

    const change = parsed.data;
    if (change.action === 'eligibility') {
      const draft = await withAdminDb(async (db) => {
        const {
          rows: [updated],
        } = await db.query<OutreachDraft>(
          `UPDATE public.enterprise_outreach_drafts
              SET eligibility = $3, eligibility_reason = $4, revision = revision + 1
            WHERE id = $1 AND revision = $2
            RETURNING *, source_checked_on::text`,
          [change.id, change.revision, change.eligibility, change.reason],
        );
        if (!updated) return null;
        await db.query(
          `INSERT INTO public.enterprise_outreach_review_events
             (draft_id, actor_id, revision, action, eligibility, eligibility_reason)
           VALUES ($1, $2, $3, 'eligibility', $4, $5)`,
          [updated.id, userId, updated.revision, change.eligibility, change.reason],
        );
        return updated;
      });
      return draft
        ? ok({ ...draft, delivery_enabled: outreachDeliveryEnabled() })
        : errorResponse('Prospect changed. Refresh and try again.', 'CONFLICT', 409);
    }

    const queueDelivery = change.action === 'approve_and_send';
    const deliveryEnabled = outreachDeliveryEnabled();
    if (queueDelivery && !deliveryEnabled) {
      return errorResponse('Outreach delivery is disabled.', 'CONFLICT', 409);
    }
    const reviewAction = change.action === 'approve_and_send' ? 'approve' : change.action;
    const [previous, next] = transitions[reviewAction];
    const updated = await withAdminDb(async (db) => {
      const {
        rows: [draft],
      } = await db.query<OutreachDraft>(
        `UPDATE public.enterprise_outreach_drafts AS draft
            SET status = $4,
                delivery_status = CASE WHEN $9 THEN 'queued' ELSE delivery_status END,
                revision = revision + 1,
                subject = COALESCE($6, subject),
                body = COALESCE($7, body),
                submitted_by = CASE WHEN $4 = 'draft' THEN NULL
                                    WHEN $8 = 'submit' THEN $5::uuid
                                    ELSE submitted_by END
          WHERE id = $1 AND revision = $2 AND status = $3
            AND ($8 <> 'approve' OR submitted_by <> $5::uuid)
            AND (NOT $9 OR (eligibility = 'eligible' AND NOT ${OUTREACH_SUPPRESSED}))
          RETURNING *, source_checked_on::text`,
        [
          change.id,
          change.revision,
          previous,
          next,
          userId,
          change.action === 'edit' ? change.subject : null,
          change.action === 'edit' ? change.body : null,
          reviewAction,
          queueDelivery,
        ],
      );
      if (!draft) return null;

      await db.query(
        `INSERT INTO public.enterprise_outreach_review_events (draft_id, actor_id, revision, action)
         VALUES ($1, $2, $3, $4)`,
        [draft.id, userId, draft.revision, reviewAction],
      );
      return draft;
    });
    return updated
      ? ok({ ...updated, delivery_enabled: deliveryEnabled })
      : errorResponse(
          queueDelivery
            ? 'Draft changed, requires a different reviewer, or is ineligible for outreach. Refresh and review the draft.'
            : 'Draft changed or this review action is unavailable. Refresh and try again.',
          'CONFLICT',
          409,
        );
  });
}
