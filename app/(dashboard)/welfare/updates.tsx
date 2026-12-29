'use client';
import { useState, useRef } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { billingApi } from '@/lib/api/endpoints';
import { useHasPermission } from '@/lib/auth/use-permission';
import { noticeText, type UpdateAction, type Updates } from '@/lib/welfare/updates';
import { getErrorMessage } from '@/lib/utils';

function Plan({ group, sw, included }: { group: string; sw: boolean; included: boolean }) {
  const product = included ? 'kitabu_yetu' : 'welfare_yetu';
  const q = useQuery({
    queryKey: ['welfare', 'subscription', group, product],
    queryFn: () => billingApi.plans(product),
    refetchInterval: 60000,
  });
  const c = q.data?.current;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t pt-3">
      <strong>{included ? 'Kitabu Yetu' : 'Welfare Yetu'}</strong>
      {q.isError ? (
        <p>{sw ? 'Imeshindikana kuthibitisha usajili' : 'Could not confirm subscription'}</p>
      ) : q.isLoading ? (
        '…'
      ) : c ? (
        <span className="capitalize">
          {c.planType} · {c.status}
          {c.nextBillingDate && (
            <>
              {' '}
              · {sw ? 'Tarehe ya malipo' : 'Renewal due'} {c.nextBillingDate.slice(0, 10)}
            </>
          )}
          {c.expiresAt && (
            <>
              {' '}
              · {sw ? 'Mwisho' : 'Expires'}{' '}
              {new Date(c.expiresAt).toLocaleDateString(sw ? 'sw-KE' : 'en-KE', { timeZone: 'Africa/Nairobi' })}
            </>
          )}
        </span>
      ) : (
        <span>{sw ? 'Hakuna usajili' : 'No plan found'}</span>
      )}
      <Link className="font-semibold underline" href="/billing">
        {sw ? 'Dhibiti usajili' : 'Manage subscription'}
      </Link>
    </div>
  );
}
export function WelfareUpdates({
  group,
  user,
  manage,
  sw,
  language,
  standalone,
  included,
  focus,
}: {
  group: string;
  user: string;
  manage: boolean;
  sw: boolean;
  language: (value: boolean) => void;
  standalone: boolean;
  included: boolean;
  focus: (scheme: string, id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [show, setShow] = useState(false);
  const [text, setText] = useState('');
  const key = useRef('');
  const billing = useHasPermission('billing.manage');
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['welfare', 'updates', group, user, manage, page],
    queryFn: () => api.get<Updates>('/welfare/updates?page=' + page),
    refetchInterval: 60000,
    gcTime: 0,
  });
  const action = useMutation({
    mutationFn: (data: UpdateAction) => api.post<{ recipients?: number }>('/welfare/updates', data),
    onSuccess: (_, data) => {
      if (data.action === 'announce') {
        setText('');
        key.current = '';
        setPage(1);
      }
      return cache.invalidateQueries({ queryKey: ['welfare', 'updates', group] });
    },
  });
  const review = manage && !query.isError ? query.data?.review : null;
  const t = (en: string, ki: string) => (sw ? ki : en);
  return (
    <section lang={sw ? 'sw' : 'en'} className="space-y-3 rounded-xl border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" aria-expanded={show} onClick={() => setShow(!show)}>
          {t('Welfare inbox', 'Arifa za ustawi')} · {query.data?.unread ?? '…'} {t('unread', 'hazijasomwa')}
        </Button>
        <select
          aria-label="Language / Lugha"
          className="min-h-10 rounded-md border bg-background px-3"
          value={sw ? 'sw' : 'en'}
          onChange={(e) => language(e.target.value === 'sw')}
        >
          <option value="en">English</option>
          <option value="sw">Kiswahili</option>
        </select>
      </div>
      {query.isError ? (
        <Button onClick={() => void query.refetch()}>{t('Retry updates', 'Jaribu tena')}</Button>
      ) : (
        show &&
        query.data && (
          <>
            {!query.data.items.length && <p>{t('No notices yet.', 'Hakuna arifa bado.')}</p>}
            <ul className="divide-y">
              {query.data.items.map((n) => (
                <li key={n.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>
                      {n.reference_type === 'welfare:announcement'
                        ? t('Group announcement', 'Tangazo la kikundi')
                        : t('Member update', 'Arifa ya mwanachama')}
                    </strong>
                    <time>
                      {new Date(n.created_at).toLocaleString(sw ? 'sw-KE' : 'en-KE', { timeZone: 'Africa/Nairobi' })}{' '}
                      EAT
                    </time>
                  </div>
                  <p className="whitespace-pre-wrap wrap-anywhere">{noticeText(n, sw)}</p>
                  {!n.is_read && (
                    <Button
                      variant="link"
                      size="sm"
                      disabled={action.isPending}
                      onClick={() => action.mutate({ action: 'read', id: n.id })}
                    >
                      {t('Mark as read', 'Weka kama imesomwa')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {page > 1 && (
              <Button variant="ghost" onClick={() => setPage(page - 1)}>
                {t('Previous', 'Nyuma')}
              </Button>
            )}
            {query.data.more && (
              <Button variant="ghost" onClick={() => setPage(page + 1)}>
                {t('Next', 'Mbele')}
              </Button>
            )}
          </>
        )
      )}
      {review && (
        <>
          {review.total > 0 && (
            <details className="rounded-md border border-amber-500 p-3">
              <summary className="cursor-pointer font-semibold">
                {review.total} {t('claims awaiting review for at least', 'maombi yanayosubiri ukaguzi kwa angalau')}{' '}
                {review.hours} {t('hours', 'saa')}
              </summary>
              <p>
                {t(
                  'Oldest 10 shown. Review each claim before deciding.',
                  'Maombi 10 ya zamani kwanza. Kagua kila ombi kabla ya kuamua.',
                )}
              </p>
              {review.claims.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                  <span>
                    {r.name} · {r.wait} h ·{' '}
                    {r.status === 'pending' ? t('Pending', 'Linasubiri') : t('Second review', 'Ukaguzi wa pili')}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => focus(r.scheme, r.id)}>
                    {t('Open claim', 'Fungua ombi')}
                  </Button>
                </div>
              ))}
            </details>
          )}
          <details>
            <summary className="cursor-pointer font-semibold">
              {t('Announcements and review settings', 'Matangazo na mipangilio ya ukaguzi')}
            </summary>
            <form
              className="my-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!window.confirm(t('Publish to every active group member?', 'Chapisha kwa wanachama wote hai?')))
                  return;
                key.current ||= crypto.randomUUID();
                action.mutate({ action: 'announce', body: text, id: key.current });
              }}
            >
              <label>
                {t(
                  'In-app announcement for all active members. Omit private details.',
                  'Tangazo kwa wanachama wote hai ndani ya programu. Usijumuishe taarifa za siri.',
                )}
                <textarea
                  className="block w-full rounded border bg-background p-2"
                  rows={3}
                  required
                  maxLength={600}
                  value={text}
                  disabled={action.isPending}
                  onChange={(e) => {
                    key.current = '';
                    setText(e.target.value);
                    action.reset();
                  }}
                />
              </label>
              <Button disabled={action.isPending || text.trim().length < 3}>
                {t('Publish announcement', 'Chapisha tangazo')}
              </Button>
            </form>
            <form
              key={review.hours}
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                action.mutate({ action: 'window', hours: Number(new FormData(e.currentTarget).get('hours')) });
              }}
            >
              <label>
                {t('Flag open claims after this many hours', 'Onyesha maombi yaliyochelewa baada ya saa')}{' '}
                <input
                  type="number"
                  className="w-20 rounded border bg-background p-2"
                  name="hours"
                  min="1"
                  max="720"
                  defaultValue={review.hours}
                  required
                />
              </label>
              <Button variant="outline" disabled={action.isPending}>
                {t('Save', 'Hifadhi')}
              </Button>
            </form>
          </details>
        </>
      )}
      {action.isError && <p role="alert">{getErrorMessage(action.error)}</p>}
      {action.isSuccess && action.variables.action !== 'read' && (
        <p role="status">
          {action.variables.action === 'announce'
            ? t('New inbox deliveries', 'Arifa mpya') + ' · ' + action.data.recipients
            : t('Settings saved', 'Mipangilio imehifadhiwa')}
        </p>
      )}
      {standalone && billing && <Plan group={group} sw={sw} included={included} />}
    </section>
  );
}
