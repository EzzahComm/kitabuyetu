import { checkJobForm } from './job-form';
import { SaxesParser } from 'saxes';
import { withAdminDb } from '@/lib/db';
import { matchesBase, noticeFields, screenNotice, type Source } from '@/lib/opportunity-review';

type FeedEntry = { title: string; url: string; closesAt: string };

export function parseOpportunityFeed(xml: string): FeedEntry[] {
  const parser = new SaxesParser({ xmlns: true });
  const entries: FeedEntry[] = [];
  const stack: string[] = [];
  let entry: FeedEntry | undefined;
  let entryDepth = 0;
  let field: keyof FeedEntry | undefined;
  let fieldDepth = 0;
  let root = '';
  const append = (value: string) => {
    if (entry && field) entry[field] += value;
  };
  parser.on('doctype', () => {
    throw new Error('Opportunity feeds must not contain a document type');
  });
  parser.on('opentag', (tag) => {
    stack.push(tag.local);
    if (stack.length === 1) {
      root = tag.local;
      if (root !== 'rss' && root !== 'feed') throw new Error('Expected RSS 2 or Atom');
    }
    if (stack.join('/') === (root === 'rss' ? 'rss/channel/item' : 'feed/entry')) {
      entryDepth = stack.length;
      entry = { title: '', url: '', closesAt: '' };
    }
    if (!entry || stack.length !== entryDepth + 1) return;
    if (tag.local === 'link' && root === 'feed') {
      const rel = tag.attributes.rel?.value;
      if (!entry.url && (!rel || rel === 'alternate')) entry.url = tag.attributes.href?.value ?? '';
      return;
    }
    field = { title: 'title', link: 'url', closingDate: 'closesAt' }[tag.local] as keyof FeedEntry | undefined;
    fieldDepth = stack.length;
  });
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (stack.length === fieldDepth) field = undefined;
    if (entry && stack.length === entryDepth) {
      if (entries.length >= 250) throw new Error('Opportunity feed exceeds 250 entries');
      entries.push(entry);
      entry = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  return entries;
}

export function parseGreenhouseJobs(body: string): FeedEntry[] {
  const payload = JSON.parse(body) as { jobs?: unknown };
  if (!Array.isArray(payload?.jobs) || payload.jobs.length > 250) throw new Error('Expected up to 250 Greenhouse jobs');
  return payload.jobs.flatMap((job) => {
    if (
      typeof job?.title !== 'string' ||
      typeof job.absolute_url !== 'string' ||
      typeof job.location?.name !== 'string' ||
      !/\b(?:Kenya|Nairobi)\b/i.test(job.location.name)
    )
      return [];
    return [{ title: job.title, url: job.absolute_url, closesAt: '' }];
  });
}

async function fetchFeed(endpoint: string) {
  const response = await fetch(endpoint, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok || !response.body) throw new Error(`Opportunity feed HTTP status ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let xml = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return xml + decoder.decode();
      size += value.byteLength;
      if (size > 1024 * 1024) throw new Error('Opportunity feed exceeds 1 MiB');
      xml += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

export async function syncOpportunityFeed() {
  if (process.env.OPPORTUNITY_FEED_ENABLED !== 'true') return { staged: 0, revised: 0, skipped: 0 };
  const primary = new URL(process.env.OPPORTUNITY_FEED_URL ?? '');
  const tasks = [
    refreshForms(),
    syncSource(
      primary,
      process.env.OPPORTUNITY_FEED_KIND,
      process.env.OPPORTUNITY_FEED_FORMAT === 'greenhouse' ? 'api' : 'rss',
    ),
  ];
  if (primary.href !== oneAcreBoard) tasks.push(syncSource(new URL(oneAcreBoard), 'job', 'api', true));
  const results = await Promise.allSettled(tasks);
  const totals = { staged: 0, revised: 0, skipped: 0 };
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
    totals.staged += result.value.staged;
    totals.revised += result.value.revised;
    totals.skipped += result.value.skipped;
  }
  return totals;
}

// The secondary endpoint is fixed in code and must also be enabled in Sources.
const oneAcreBoard = 'https://boards-api.greenhouse.io/v1/boards/oneacrefund/jobs';
async function syncSource(endpoint: URL, kind: string | undefined, sourceKind: 'api' | 'rss', optional = false) {
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.port ||
    endpoint.hash ||
    !/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(endpoint.hostname) ||
    (kind !== 'grant' && kind !== 'job')
  )
    throw new Error('Invalid opportunity feed configuration');

  if (
    sourceKind === 'api' &&
    (kind !== 'job' ||
      endpoint.hostname !== 'boards-api.greenhouse.io' ||
      endpoint.search ||
      !/^\/v1\/boards\/[a-z0-9_-]+\/jobs$/i.test(endpoint.pathname))
  )
    throw new Error('Expected an official Greenhouse jobs endpoint');
  const getSource = 'SELECT * FROM private.opportunity_sources WHERE endpoint=$1 AND enabled AND kind=$2';
  const sourceParams = [endpoint.href, sourceKind];
  const source = await withAdminDb(async (db) => (await db.query<Source>(getSource, sourceParams)).rows[0]);
  if (!source && optional) return { staged: 0, revised: 0, skipped: 0 };
  if (!source) throw new Error('No enabled source matches the configured opportunity feed');
  const body = await fetchFeed(endpoint.href);
  const entries = sourceKind === 'api' ? parseGreenhouseJobs(body) : parseOpportunityFeed(body);

  return withAdminDb(async (db) => {
    const locked = (await db.query<Source>(getSource + ' FOR UPDATE', sourceParams)).rows[0];
    if (!locked || locked.id !== source.id || locked.version !== source.version)
      throw new Error('Opportunity source changed during fetch');

    const result = { staged: 0, revised: 0, skipped: 0 };
    for (const entry of entries) {
      const notice = noticeFields.safeParse({
        kind,
        title: entry.title.trim().slice(0, 200),
        issuer: source.name,
        notice_url: entry.url.trim(),
        application_url: null,
        location: '',
        audience: '',
        summary: '',
        kenya_evidence: '',
        closes_at: null,
      });
      if (!notice.success || !matchesBase(notice.data.notice_url, source.notice_base)) {
        result.skipped++;
        continue;
      }
      const candidateDeadline = noticeFields.shape.closes_at.safeParse(entry.closesAt.trim());
      const closesAt = candidateDeadline.success ? candidateDeadline.data : null;
      const item = { ...notice.data, closes_at: closesAt };
      const { state, flags } = screenNotice(source, item);
      const snapshot = JSON.stringify({ title: item.title, closesAt, kind });
      const { rows } = await db.query<{ id: string; version: number }>(
        `INSERT INTO private.opportunity_imports AS existing
          (source_id,source_version,external_id,kind,title,issuer,notice_url,location,audience,summary,
           kenya_evidence,closes_at,state,flags,feed_snapshot)
          VALUES ($1,$2,'feed:'||md5($3),$4,$5,$6,$3,'','','','',$7,$8,$9,$10::jsonb)
          ON CONFLICT (notice_url) DO UPDATE SET
            title=EXCLUDED.title, kind=EXCLUDED.kind, closes_at=EXCLUDED.closes_at,
            source_version=EXCLUDED.source_version, state=EXCLUDED.state, flags=EXCLUDED.flags,
            feed_snapshot=EXCLUDED.feed_snapshot, version=existing.version+1, updated_at=now()
          WHERE existing.source_id=EXCLUDED.source_id AND existing.feed_snapshot IS NOT NULL
            AND existing.state <> 'rejected' AND existing.feed_snapshot IS DISTINCT FROM EXCLUDED.feed_snapshot
          RETURNING id,version`,
        [source.id, source.version, item.notice_url, kind, item.title, item.issuer, closesAt, state, flags, snapshot],
      );
      const revision = rows[0];
      if (!revision) {
        result.skipped++;
        continue;
      }
      const staged = revision.version === 1;
      await db.query(
        `INSERT INTO private.opportunity_history
         (source_id,source_version,import_id,import_version,action,reason)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          source.id,
          source.version,
          revision.id,
          revision.version,
          staged ? 'feed_staged' : 'feed_revised',
          'Check the official notice, eligibility and deadline before approval.',
        ],
      );
      if (staged) result.staged++;
      else result.revised++;
    }
    // Rolling vacancies can be withdrawn early. Never infer removal from an RSS page.
    if (endpoint.href === oneAcreBoard) {
      const seen = entries.map((entry) => noticeFields.shape.notice_url.parse(entry.url));
      const withdrawn = await db.query(
        `WITH changed AS (
          UPDATE private.opportunity_imports SET state='needs_evidence',flags=ARRAY['No longer listed on the employer board.'],
            version=version+1,updated_at=now(),feed_snapshot='{"withdrawn":true}'::jsonb
          WHERE source_id=$1 AND source_version=$2 AND state='approved' AND feed_snapshot IS NOT NULL
            AND (closes_at IS NULL OR closes_at>now()) AND NOT (notice_url=ANY($3::text[]))
          RETURNING id,version)
          INSERT INTO private.opportunity_history(source_id,source_version,import_id,import_version,action,reason)
          SELECT $1,$2,id,version,'feed_revised','Employer removed vacancy. Recheck before publishing again.' FROM changed`,
        [source.id, source.version, seen],
      );
      result.revised += withdrawn.rowCount ?? 0;
    }
    return result;
  });
}

// Check outside the transaction. A concurrent edit or withdrawal wins over an old response.
async function refreshForms() {
  const jobs = await withAdminDb(
    async (db) =>
      (
        await db.query<{ id: string; version: number; endpoint: string; notice_url: string; application_url: string }>(`
 SELECT q.id,q.version,s.endpoint,q.notice_url,q.application_url
 FROM private.opportunity_queue q JOIN private.opportunity_sources s ON s.id=q.source_id
 WHERE q.status='approved' AND q.kind='job' AND q.closes_at IS NULL AND s.kind='api'`)
      ).rows,
  );
  const counts = { staged: 0, revised: 0, skipped: 0 };
  for (let i = 0; i < jobs.length; i += 5) {
    await Promise.all(
      jobs.slice(i, i + 5).map(async (job) => {
        const active = await checkJobForm({ kind: 'api', endpoint: job.endpoint }, { ...job, kind: 'job' }).catch(
          () => null,
        );
        if (active === null) {
          counts.skipped++;
          return;
        }
        await withAdminDb(async (db) => {
          const args = [job.id, job.version];
          if (active) {
            await db.query(
              `UPDATE private.opportunity_imports SET form_checked_at=clock_timestamp()
 WHERE id=$1 AND version=$2 AND state='approved' AND closes_at IS NULL`,
              args,
            );
            return;
          }
          const result = await db.query(
            `WITH changed AS (
 UPDATE private.opportunity_imports SET state='needs_evidence',flags=ARRAY['Recheck the application form and closing date.'],
 form_checked_at=NULL,version=version+1,updated_at=now()
 WHERE id=$1 AND version=$2 AND state='approved' AND closes_at IS NULL
 RETURNING source_id,source_version,id,version)
 INSERT INTO private.opportunity_history(source_id,source_version,import_id,import_version,action,reason)
 SELECT source_id,source_version,id,version,'feed_revised','Undated application form closed or changed. Review before republication.' FROM changed`,
            args,
          );
          counts.revised += result.rowCount ?? 0;
        });
      }),
    );
  }
  return counts;
}
