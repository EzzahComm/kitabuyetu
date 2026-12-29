import type { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { requirePermission } from '@/lib/auth/permissions';
import { ok } from '@/lib/utils/response';
import { readRecords, saveRecord, RotaryChange } from '@/lib/services/rotary-records';

export function GET(req: NextRequest) {
  return withPermission(req, 'meetings.manage', async (auth) => {
    requirePermission(auth, 'members.manage');
    return ok(await readRecords(auth));
  });
}
export function POST(req: NextRequest) {
  return withPermission(req, 'meetings.manage', async (auth) => {
    requirePermission(auth, 'members.manage');
    return ok(await saveRecord(auth, RotaryChange.parse(await req.json())));
  });
}
