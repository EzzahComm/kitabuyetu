export const dynamic = 'force-dynamic';
import { revalidatePath } from 'next/cache';
import { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { publishOpportunity } from '@/lib/services/ecosystem.service';
import { ok } from '@/lib/utils/response';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return withPlatformRole(request, 'super_admin', async (ctx) => {
    const opportunity = await publishOpportunity({ userId: ctx.userId }, id);
    revalidatePath('/');
    return ok(opportunity);
  });
}
