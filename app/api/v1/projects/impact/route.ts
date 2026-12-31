import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withOneOf } from '@/lib/auth/middleware';
import { ImpactActionSchema, IMPACT_OFFICERS } from '@/lib/groups/project-impact';
import { projectImpactService, projectImpactEnabled } from '@/lib/services/project-impact.service';
import { withDb } from '@/lib/db';
import { ok } from '@/lib/utils/response';
import { ValidationError } from '@/lib/utils/errors';
import { readImpactReport } from '@/lib/services/project-impact-report.service';
import { ImpactReportRangeSchema } from '@/lib/groups/project-impact-report';
import { assertAuthFresh } from '@/lib/services/membership-guard';

async function noStore(response: Promise<Response>) {
  const result = await response;
  result.headers.set('Cache-Control', 'private, no-store');
  return result;
}

export function GET(req: NextRequest) {
  return noStore(
    withOneOf(req, [...IMPACT_OFFICERS], async (auth) => {
      await assertAuthFresh(auth);
      const q = req.nextUrl.searchParams;
      if (!q.has('projectId')) return ok({ enabled: await withDb(auth, (db) => projectImpactEnabled(db, auth)) });
      const projectId = z.string().uuid().parse(q.get('projectId'));
      if (q.get('view') === 'report') {
        const range = ImpactReportRangeSchema.parse({ from: q.get('from'), to: q.get('to') });
        return ok(await readImpactReport(auth, projectId, range));
      }
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .parse(q.get('page') ?? '1');
      const importId = z
        .string()
        .uuid()
        .optional()
        .parse(q.get('importId') ?? undefined);
      return ok(await projectImpactService.page(auth, projectId, page, importId));
    }),
  );
}
export function POST(req: NextRequest) {
  return noStore(
    withOneOf(req, [...IMPACT_OFFICERS], async (auth) => {
      await assertAuthFresh(auth);
      // Bound JSON before parse; no spreadsheets, files, or personal rows are accepted here.
      const reader = req.body?.getReader();
      if (!reader) throw new ValidationError('A JSON body is required.');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let length = 0,
        body = '';
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          length += part.value.byteLength;
          if (length > 350_000) throw new ValidationError('Use a batch under 350 KB.');
          body += decoder.decode(part.value, { stream: true });
        }
        body += decoder.decode();
      } catch (err) {
        await reader.cancel().catch(() => {});
        if (err instanceof ValidationError) throw err;
        throw new ValidationError('Invalid JSON encoding.');
      }
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        throw new ValidationError('Invalid JSON body.');
      }
      const input = ImpactActionSchema.parse(raw);
      if (input.action === 'indicator')
        return ok(await projectImpactService.createIndicator(auth, input.projectId, input.indicator), 201);
      if (input.action === 'template') {
        const result = await projectImpactService.applyTemplate(
          auth,
          input.projectId,
          input.templateId,
          input.templateVersion,
        );
        return ok(result, result.replayed ? 200 : 201);
      }
      if (input.action === 'stage') {
        const result = await projectImpactService.stage(auth, input.projectId, input.batch);
        return ok(result, result.replayed ? 200 : 201);
      }
      return ok(await projectImpactService.review(auth, input.projectId, input.importId, input.decision));
    }),
  );
}
