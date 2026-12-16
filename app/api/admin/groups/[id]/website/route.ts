import { withAdminDb } from '@/lib/db';
import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { ForbiddenError } from '@/lib/utils/errors';
import { badRequest, ok } from '@/lib/utils/response';
import { websiteProvision } from '@/lib/group-website';
import { provisionWebsite } from '@/lib/services/group-websites';
import { z } from 'zod';

export function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withSuperAdminRole(req, async (auth) => {
    if (auth.organizationLocked) throw new ForbiddenError();
    const id = z.uuid().safeParse((await params).id);
    const input = websiteProvision.safeParse(await req.json().catch(() => null));
    if (!id.success || !input.success) return badRequest('Enter a group ID, website slug and optional HTTPS address.');
    await provisionWebsite(id.data, auth.userId, input.data);
    return ok({ slug: input.data.slug });
  });
}

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withSuperAdminRole(req, async (auth) => {
    if (auth.organizationLocked) throw new ForbiddenError();
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return badRequest('Enter a valid group ID.');
    const site = await withAdminDb((db) =>
      db.query('SELECT slug,linked_url AS "linkedUrl",enabled FROM group_websites WHERE group_id=$1', [id.data]),
    );
    return ok(site.rows[0] ?? null);
  });
}
