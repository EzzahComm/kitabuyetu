import { checkJobForm } from './job-form';
import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import {
  screenNotice,
  isNairobiMidnight,
  type Source,
  type SourceWrite,
  type ReviewItem,
  type ReviewPage,
  type ReviewWrite,
  type queueQuery,
} from '@/lib/opportunity-review';
import type { z } from 'zod';

const stale = () => new ConflictError('This listing or source has changed. Refresh and review the latest version.');

export function listSources() {
  return withAdminDb(
    async (db) =>
      (await db.query<Source>('SELECT * FROM private.opportunity_sources ORDER BY enabled DESC, lower(name)')).rows,
  );
}

export function saveSource(actor: string, { source: s, current }: SourceWrite) {
  return withAdminDb(async (db) => {
    const fields = [s.name, s.kind, s.endpoint, s.notice_base, s.application_base, s.permission_note, s.enabled];
    const result = current
      ? await db.query<Source>(
          `UPDATE private.opportunity_sources SET
      name=$1, kind=$2, endpoint=$3, notice_base=$4, application_base=$5, permission_note=$6,
      enabled=$7, version=version+1, updated_at=now() WHERE id=$8 AND version=$9 RETURNING *`,
          [...fields, current.id, current.version],
        )
      : await db.query<Source>(
          `INSERT INTO private.opportunity_sources
      (name,kind,endpoint,notice_base,application_base,permission_note,enabled)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          fields,
        );
    const saved = result.rows[0];
    if (!saved) throw stale();
    await db.query(
      `INSERT INTO private.opportunity_history(source_id,source_version,actor_id,action,reason)
      VALUES($1,$2,$3,$4,$5)`,
      [
        saved.id,
        saved.version,
        actor,
        current ? 'source_updated' : 'source_created',
        saved.enabled ? 'Enabled' : 'Paused',
      ],
    );
    return saved;
  });
}

export function listImports(query: z.infer<typeof queueQuery>): Promise<ReviewPage> {
  return withAdminDb(async (db) => {
    const size = 25;
    const { rows } = await db.query<ReviewItem>(
      `
      SELECT q.*, history.entries AS history,
        (q.status='approved' AND EXISTS (SELECT 1 FROM private.opportunity_history a
        WHERE a.import_id=q.id AND a.import_version=q.version AND a.publish)) AS published FROM (
        SELECT * FROM private.opportunity_queue
        WHERE ($1='all' OR status=$1) AND ($2::uuid IS NULL OR source_id=$2)
          AND strpos(lower(concat_ws(' ',title,issuer,external_id,location)),lower($3))>0
        ORDER BY updated_at DESC,id LIMIT $4 OFFSET $5
      ) q
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('actor',CASE WHEN h.actor_id IS NULL THEN 'Feed importer' ELSE concat_ws(' ',m.first_name,m.last_name) END,
          'action',h.action,'reason',h.reason,'created_at',h.created_at) ORDER BY h.import_version DESC) entries
        FROM (SELECT * FROM private.opportunity_history WHERE import_id=q.id ORDER BY import_version DESC LIMIT 10) h
        LEFT JOIN public.members m ON m.id=h.actor_id
      ) history ON true ORDER BY q.updated_at DESC,q.id`,
      [query.status, query.source ?? null, query.search, size + 1, (query.page - 1) * size],
    );
    return { items: rows.slice(0, size), hasMore: rows.length > size };
  });
}

type Revision = { id: string; version: number };
async function record(
  db: PoolClient,
  actor: string,
  source: Source,
  revision: Revision,
  action: string,
  reason = '',
  publication?: Extract<ReviewWrite, { action: 'approve' }>['publication'],
) {
  await db.query(
    `INSERT INTO private.opportunity_history
    (source_id,source_version,import_id,import_version,actor_id,action,reason,publish,job_department,employment_type,deadline_date_only)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      source.id,
      source.version,
      revision.id,
      revision.version,
      actor,
      action,
      reason,
      !!publication,
      publication?.department ?? null,
      publication?.employmentType ?? null,
      publication?.dateOnly ?? false,
    ],
  );
  return revision;
}

export function reviewImport(actor: string, input: ReviewWrite) {
  return withAdminDb(async (db) => {
    // Lock in source → item order. No decision can race a change of permission or portal.
    const source = (
      await db.query<Source>(
        `SELECT * FROM private.opportunity_sources WHERE id=` +
          (input.action === 'stage' ? '$1' : '(SELECT source_id FROM private.opportunity_imports WHERE id=$1)') +
          ' FOR SHARE',
        [input.action === 'stage' ? input.source_id : input.id],
      )
    ).rows[0];
    if (!source) throw new NotFoundError('Source or listing');
    if (source.version !== input.source_version) throw stale();

    if (input.action === 'stage' || input.action === 'revise') {
      if (!source.enabled) throw new ValidationError('Enable the source before adding or revising a listing.');
      const n = input.notice;
      const { state, flags } = screenNotice(source, n);
      const fields = [
        n.kind,
        n.title,
        n.issuer,
        n.notice_url,
        n.application_url,
        n.location,
        n.audience,
        n.summary,
        n.kenya_evidence,
        n.closes_at,
        source.id,
        source.version,
        state,
        flags,
      ];
      const result =
        input.action === 'stage'
          ? await db.query<Revision>(
              `INSERT INTO private.opportunity_imports
          (kind,title,issuer,notice_url,application_url,location,audience,summary,kenya_evidence,closes_at,
          source_id,source_version,state,flags,external_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id,version`,
              [...fields, input.external_id],
            )
          : await db.query<Revision>(
              `UPDATE private.opportunity_imports SET
          kind=$1,title=$2,issuer=$3,notice_url=$4,application_url=$5,location=$6,audience=$7,summary=$8,
          kenya_evidence=$9,closes_at=$10,source_version=$12,state=$13,flags=$14,updated_at=now(),version=version+1
          WHERE source_id=$11 AND id=$15 AND version=$16 AND state<>'rejected' RETURNING id,version`,
              [...fields, input.id, input.version],
            );
      if (!result.rows[0]) throw stale();
      return record(
        db,
        actor,
        source,
        result.rows[0],
        input.action === 'stage' ? 'staged' : 'revised',
        flags.join(' '),
      );
    }

    const item = (
      await db.query<ReviewItem & { state: string }>(
        'SELECT * FROM private.opportunity_imports WHERE id=$1 AND version=$2 FOR UPDATE',
        [input.id, input.version],
      )
    ).rows[0];
    if (!item) throw stale();
    let state: string;
    let action: string;
    if (input.action === 'approve') {
      if (
        !source.enabled ||
        source.version !== item.source_version ||
        item.state !== 'pending_review' ||
        screenNotice(source, item).state !== 'pending_review'
      ) {
        throw new ValidationError('Resolve the flags and recheck the source before approval.');
      }
      if (input.publication?.dateOnly && (!item.closes_at || !isNairobiMidnight(item.closes_at)))
        throw new ValidationError('Use midnight in Nairobi on the closing date for a date-only notice.');
      if (item.kind !== 'job' && (input.publication?.department || input.publication?.employmentType))
        throw new ValidationError('Only jobs can have employment details.');
      if (
        !item.closes_at &&
        (process.env.OPPORTUNITY_FEED_ENABLED !== 'true' || !(await checkJobForm(source, item).catch(() => false)))
      )
        throw new ValidationError('Unable to verify an active monitored application form.');
      state = action = 'approved';
    } else if (input.action === 'reject') {
      if (item.state === 'rejected') throw stale();
      state = action = 'rejected';
    } else {
      if (item.state !== 'rejected' && item.state !== 'approved')
        throw new ValidationError('Only a completed decision can be reopened.');
      state = screenNotice(source, item).state;
      action = 'reopened';
    }
    // Use database wall time after acquiring the locks, including at the exact deadline.
    const result = await db.query<Revision>(
      `UPDATE private.opportunity_imports
      SET state=$2,form_checked_at=CASE WHEN $2='approved' AND closes_at IS NULL THEN clock_timestamp() END,version=version+1,updated_at=clock_timestamp()
      WHERE id=$1 AND ($2<>'approved' OR closes_at>clock_timestamp() OR (kind='job' AND closes_at IS NULL)) RETURNING id,version`,
      [input.id, state],
    );
    if (!result.rows[0]) throw new ValidationError('The deadline has passed.');
    return record(
      db,
      actor,
      source,
      result.rows[0],
      action,
      input.action === 'approve'
        ? item.closes_at
          ? 'Eligibility, issuer, deadline and application link verified.'
          : 'Eligibility, issuer and active application form verified. Closing date not specified.'
        : input.reason,
      input.action === 'approve' ? input.publication : undefined,
    );
  });
}

// Never send source permissions, eligibility evidence or review history to public pages.
export interface PublicNotice {
  id: string;
  kind: 'job' | 'grant';
  title: string;
  issuer: string;
  summary: string;
  audience: string;
  location: string;
  notice_url: string;
  application_url: string;
  closes_at: Date | null;
  reviewed_at: Date;
  deadline_date_only: boolean;
  job_department: string | null;
  employment_type: string | null;
}
export function publicNotices(kind: PublicNotice['kind'], id?: string) {
  return withAdminDb(
    async (db) =>
      (
        await db.query<PublicNotice>(
          `
 SELECT q.id,q.kind,q.title,q.issuer,q.summary,q.audience,q.location,q.notice_url,q.application_url,q.closes_at,
        h.created_at AS reviewed_at,h.deadline_date_only,h.job_department,h.employment_type
 FROM private.opportunity_queue q
 JOIN private.opportunity_history h ON h.import_id=q.id AND h.import_version=q.version
 JOIN private.opportunity_imports i ON i.id=q.id
 WHERE (q.closes_at IS NOT NULL OR (q.kind='job' AND i.form_checked_at>now()-interval '3 hours'))
 AND q.status='approved' AND h.action='approved' AND h.publish AND q.kind=$1
 AND ($2::uuid IS NULL OR q.id=$2)
 ORDER BY h.created_at DESC,q.id`,
          [kind, id ?? null],
        )
      ).rows,
  );
}
