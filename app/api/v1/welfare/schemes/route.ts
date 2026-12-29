import { requirePermission } from '@/lib/auth/permissions';
import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { welfareService } from '@/lib/services/welfare.service';
import { schemeAction } from '@/lib/welfare/schemes';
import { ok } from '@/lib/utils/response';

export async function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    return ok(await welfareService.schemes(auth));
  });
}

export async function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.manage', async (auth) => {
    const data = schemeAction.parse(await req.json());
    if (data.action === 'reminders') {
      if (data.channel === 'whatsapp') requirePermission(auth, 'communications.send');
      if (data.channel === 'sms') requirePermission(auth, 'messaging.send');
    }
    return ok(await welfareService.manageScheme(auth, data));
  });
}
