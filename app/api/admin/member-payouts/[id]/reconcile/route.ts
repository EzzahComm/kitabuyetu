export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { getPilotPayout, reconcilePilotPayout } from '@/lib/services/member-payout-b2c-pilot.service';
import { ok } from '@/lib/utils/response';

type Params = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Params): Promise<Response> {
  return withSuperAdminRole(req, async () =>
    ok(
      await getPilotPayout(
        z
          .string()
          .uuid()
          .parse((await params).id),
      ),
    ),
  );
}

export function POST(req: NextRequest, { params }: Params): Promise<Response> {
  return withSuperAdminRole(req, async ({ userId }) => {
    const id = z
      .string()
      .uuid()
      .parse((await params).id);
    z.object({ action: z.literal('query_status') })
      .strict()
      .parse(await req.json());
    return ok(await reconcilePilotPayout(id, userId));
  });
}
