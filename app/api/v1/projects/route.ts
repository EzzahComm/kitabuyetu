import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withAuth, withOneOf } from '@/lib/auth/middleware';
import { withDb } from '@/lib/db';
import { GroupProjectSchema, type GroupProject } from '@/lib/groups/projects';
import { NotFoundError } from '@/lib/utils/errors';
import { created, ok } from '@/lib/utils/response';

const fields = 'id, name, description, budget, due_date::text AS "dueDate", status';
const officers = ['chairperson', 'secretary', 'treasurer'] as const;
const pageSchema = z.coerce.number().int().min(1).max(1_000_000);

export async function GET(req: NextRequest) {
  return withAuth(req, async (auth) => {
    const page = pageSchema.parse(req.nextUrl.searchParams.get('page') ?? 1);
    const { rows } = await withDb(auth, (db) =>
      db.query<GroupProject>(
        `SELECT ${fields} FROM group_projects WHERE group_id = $1
       ORDER BY created_at DESC, id DESC LIMIT 21 OFFSET $2`,
        [auth.groupId, (page - 1) * 20],
      ),
    );
    return ok({ items: rows.slice(0, 20), hasNext: rows.length > 20 });
  });
}

export async function POST(req: NextRequest) {
  return withOneOf(req, [...officers], async (auth) => {
    const input = GroupProjectSchema.parse(await req.json());
    const { rows } = await withDb(auth, (db) =>
      db.query<GroupProject>(
        `INSERT INTO group_projects (group_id, name, description, budget, due_date, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${fields}`,
        [auth.groupId, input.name, input.description, input.budget, input.dueDate, input.status],
      ),
    );
    return created(rows[0]);
  });
}

export async function PATCH(req: NextRequest) {
  return withOneOf(req, [...officers], async (auth) => {
    const { id, ...input } = GroupProjectSchema.extend({ id: z.string().uuid() }).parse(await req.json());
    const { rows } = await withDb(auth, (db) =>
      db.query<GroupProject>(
        `UPDATE group_projects SET name = $3, description = $4, budget = $5, due_date = $6, status = $7
       WHERE group_id = $1 AND id = $2 RETURNING ${fields}`,
        [auth.groupId, id, input.name, input.description, input.budget, input.dueDate, input.status],
      ),
    );
    if (!rows[0]) throw new NotFoundError('Project', id);
    return ok(rows[0]);
  });
}
