export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { terminateEmployee } from '@/lib/services/hr.service';
import { TerminateEmployeeSchema } from '@/lib/validators/hr.schema';
import { ok } from '@/lib/utils/response';

export function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = TerminateEmployeeSchema.parse(await req.json());
    const employee = await terminateEmployee(ctx.userId, (await params).id, input);
    return ok(employee);
  });
}
