export const dynamic = 'force-dynamic';
import { revalidatePath } from 'next/cache';
import { scheduleSchema } from '@/lib/opportunity-schedule';
import { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import { getOpportunityById, updateOpportunity, type Opportunity } from '@/lib/services/ecosystem.service';
import { ok, notFound, badRequest } from '@/lib/utils/response';

type OpportunityUpdates = Partial<
  Pick<
    Opportunity,
    | 'title'
    | 'description'
    | 'category'
    | 'amount_min'
    | 'amount_max'
    | 'terms_summary'
    | 'eligibility_rules'
    | 'application_url'
    | 'featured'
    | 'schedule'
  >
>;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return withPlatformRole(request, 'super_admin', async () => {
    const opportunity = await withAdminDb((db) => getOpportunityById(db, id));
    if (!opportunity) return notFound('Opportunity not found');
    return ok(opportunity);
  });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return withPlatformRole(request, 'super_admin', async (ctx) => {
    const body = await request.json();
    const parsed = scheduleSchema.optional().safeParse(body.schedule);
    if (!parsed.success) return badRequest(parsed.error.issues[0].message);
    const {
      title,
      description,
      category,
      amount_min,
      amount_max,
      terms_summary,
      eligibility_rules,
      application_url,
      featured,
    } = body;

    const updates: OpportunityUpdates = {};
    if (title !== undefined) updates.title = title;
    if (description !== undefined) updates.description = description;
    if (category !== undefined) updates.category = category;
    if (amount_min !== undefined) updates.amount_min = amount_min;
    if (amount_max !== undefined) updates.amount_max = amount_max;
    if (terms_summary !== undefined) updates.terms_summary = terms_summary;
    if (eligibility_rules !== undefined) updates.eligibility_rules = eligibility_rules;
    if (application_url !== undefined) updates.application_url = application_url;
    if (parsed.data) updates.schedule = parsed.data;
    if (featured !== undefined) updates.featured = featured;

    const opportunity = await updateOpportunity({ userId: ctx.userId }, id, updates);
    revalidatePath('/');
    return ok(opportunity);
  });
}
