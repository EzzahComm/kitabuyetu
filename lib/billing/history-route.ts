import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { documentKinds } from './document-history';
import { listDocuments, queueDocumentCopy, type BillingScope } from '@/lib/services/billing-document-history.service';
import { ok } from '@/lib/utils/response';

const lookup = z.object({ q: z.string().trim().max(150), page: z.coerce.number().int().min(0).max(100000) });
const copy = z.object({ kind: z.enum(documentKinds), id: z.string().trim().min(1).max(100) }).strict();

export async function documentHistory(req: NextRequest, scope: BillingScope) {
  if (req.method === 'GET') {
    const { q, page } = lookup.parse({
      q: req.nextUrl.searchParams.get('q') ?? '',
      page: req.nextUrl.searchParams.get('page') ?? 0,
    });
    return ok(await listDocuments(scope, q, page));
  }
  const { kind, id } = copy.parse(await req.json());
  return ok(await queueDocumentCopy(scope, kind, id), 202);
}
