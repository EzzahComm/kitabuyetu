import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withOneOf } from '@/lib/auth/middleware';
import { IMPACT_OFFICERS } from '@/lib/groups/project-impact';
import { ImpactReleaseActionSchema } from '@/lib/groups/project-impact-report';
import { projectImpactReleaseService } from '@/lib/services/project-impact-release.service';
import { assertAuthFresh } from '@/lib/services/membership-guard';
import { ValidationError } from '@/lib/utils/errors';
import { ok } from '@/lib/utils/response';

async function privateResponse(r: Promise<Response>) {
  const response = await r;
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export function GET(req: NextRequest) {
  return privateResponse(
    withOneOf(req, [...IMPACT_OFFICERS], async (auth) => {
      await assertAuthFresh(auth);
      const id = z.string().uuid().parse(req.nextUrl.searchParams.get('projectId'));
      const publicId = req.nextUrl.searchParams.get('publicReleaseId');
      if (publicId)
        return ok(await projectImpactReleaseService.publicArtifact(auth, id, z.string().uuid().parse(publicId)));
      return ok(await projectImpactReleaseService.list(auth, id));
    }),
  );
}
export function POST(req: NextRequest) {
  return privateResponse(
    withOneOf(req, [...IMPACT_OFFICERS], async (auth) => {
      await assertAuthFresh(auth);
      // Small control payload only; the server derives the actual release from reviewed data.
      const reader = req.body?.getReader();
      if (!reader) throw new ValidationError('JSON required.');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let body = '',
        length = 0;
      let raw: unknown;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          length += part.value.byteLength;
          if (length > 16000) throw new ValidationError('Release request too large.');
          body += decoder.decode(part.value, { stream: true });
        }
        raw = JSON.parse(body + decoder.decode());
      } catch (error) {
        await reader.cancel().catch(() => {});
        if (error instanceof ValidationError) throw error;
        throw new ValidationError('Invalid JSON.');
      }
      const v = ImpactReleaseActionSchema.parse(raw);
      if (v.action === 'stage') {
        const row = await projectImpactReleaseService.stage(auth, v.release);
        return ok(row, row.replayed ? 200 : 201);
      }
      return ok(
        await projectImpactReleaseService.change(
          auth,
          v.projectId,
          v.releaseId,
          v.action === 'revoke' ? 'revoked' : v.decision,
        ),
      );
    }),
  );
}
