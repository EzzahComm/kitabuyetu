export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { getPublishedListing, toPublicOpportunity } from '@/lib/services/ecosystem.service';
import { ok, notFound } from '@/lib/utils/response';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withAdminDb(async (db) => {
    const opportunity = await getPublishedListing(db, (await params).id);
    if (!opportunity || opportunity.status !== 'published') return notFound('Opportunity not found');
    return ok(toPublicOpportunity(opportunity));
  });
}
