export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withOneOf } from '@/lib/auth/middleware';
import { whatsappService } from '@/lib/services/whatsapp.service';
import { ok } from '@/lib/utils/response';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const { id } = await params;
  return withOneOf(req, ['chairperson', 'secretary', 'treasurer'], async (auth) => {
    const msg = await whatsappService.get({ userId: auth.userId, groupId: auth.groupId, role: auth.role }, id);
    return ok(msg);
  });
}
