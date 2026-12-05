export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { getEmployeeById, updateEmployee } from '@/lib/services/hr.service';
import { UpdateEmployeeSchema } from '@/lib/validators/hr.schema';
import { ok, notFound } from '@/lib/utils/response';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async () => {
    const employee = await getEmployeeById((await params).id);
    if (!employee) return notFound('Employee not found');
    return ok(employee);
  });
}

export function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withHrAccess(req, async (ctx) => {
    const input = UpdateEmployeeSchema.parse(await req.json());
    const employee = await updateEmployee(ctx.userId, (await params).id, input);
    return ok(employee);
  });
}
