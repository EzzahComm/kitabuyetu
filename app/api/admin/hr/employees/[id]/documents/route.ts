import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { withAdminDb } from '@/lib/db';
import { ok, notFound } from '@/lib/utils/response';
import { employeeDocument } from '@/lib/services/hr-staff-work';
export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withHrAccess(req, async (ctx) => {
    const { id } = await params;
    const docs = await withAdminDb((db) =>
      db.query<{ id: string; kind: string }>(
        'SELECT id,kind FROM hr_employee_documents WHERE employee_id=$1 ORDER BY created_at DESC',
        [id],
      ),
    );
    const doc = req.nextUrl.searchParams.get('document');
    if (!doc) return ok(docs.rows);
    if (!docs.rows.some((d) => d.id === doc)) return notFound('Document');
    const response = ok(await employeeDocument(ctx.userId, doc, true));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
