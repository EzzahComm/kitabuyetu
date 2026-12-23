import { greenhouseForm, type Notice, type Source } from '@/lib/opportunity-review';

export async function checkJobForm(
  source: Pick<Source, 'endpoint' | 'kind'>,
  notice: Pick<Notice, 'kind' | 'application_url' | 'notice_url'>,
) {
  const form = greenhouseForm(source, notice);
  if (!form) return false;
  const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000) } as const;
  const response = await fetch(form.api, options);
  if ([404, 410].includes(response.status)) return false;
  if (!response.ok) throw new Error('Cannot verify Greenhouse job');
  const job = await response.json();
  if (
    String(job.id) !== form.id ||
    job.absolute_url !== notice.application_url ||
    job.application_deadline ||
    !Array.isArray(job.questions) ||
    !job.questions.length
  )
    return false;
  const page = await fetch(form.embed, options);
  if ([404, 410].includes(page.status)) return false;
  if (!page.ok) throw new Error('Cannot verify Greenhouse application');
  return /<button\b(?=[^>]*\btype="submit")(?![^>]*\sdisabled\b|[^>]*aria-disabled="true")[^>]*>\s*Submit application\s*<\/button>/i.test(
    await page.text(),
  );
}
