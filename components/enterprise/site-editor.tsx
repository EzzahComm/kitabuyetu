'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { siteSchema, type Site, type SiteState } from '@/lib/enterprise-site';
import { getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SiteDashboard } from './site-dashboard';
import { shopOwner } from '@/lib/enterprise-shop';
import { ShopOrders } from './shop-orders';
import { CatalogEditor } from './catalog-editor';
import { Website } from './website';

const path = '/organization/site';
const key = (id: string) => ['enterprise', 'site', id];
type Props = { organizationId: string; color: string | null };
export function SiteEditor(props: Props) {
  const { data, isError } = useQuery({
    queryKey: key(props.organizationId),
    queryFn: () => adminApi.get<SiteState>(path),
  });
  if (isError) return <p role="alert">Website settings unavailable.</p>;
  if (!data || data.organizationId !== props.organizationId) return null;
  return <Editor key={props.organizationId} {...props} initial={data} />;
}
/** Explicitly assigned external client website; never derives tenant from a selector. */
export function BackofficeSiteEditor({ organizationId }: { organizationId: string }) {
  const path = `/organizations/${organizationId}/site`;
  const queryKey = ['backoffice', 'external-site', organizationId];
  const cache = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => adminApi.get<SiteState>(path),
  });
  if (isLoading) return <p>Loading external website…</p>;
  if (isError || !data || data.organizationId !== organizationId)
    return <p role="alert">External website settings unavailable.</p>;
  return (
    <Editor
      key={organizationId}
      organizationId={organizationId}
      color={null}
      initial={data}
      showDashboard={false}
      save={async (action, revision, site) => {
        const result = await adminApi.post<SiteState>(path, {
          action,
          organizationId,
          revision,
          ...(action === 'unpublish' ? {} : { site }),
        });
        cache.setQueryData(queryKey, result);
        return result;
      }}
    />
  );
}
const blank: Site = { headline: '', intro: '', layout: 'cards', campaign: '', events: [] };
type EventItem = Site['events'][number];
function local(iso: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function Editor({
  organizationId,
  color,
  initial,
  scope = 'administrator',
  save,
  showDashboard = true,
}: Props & {
  initial: SiteState;
  scope?: 'administrator' | 'editor' | 'store_manager';
  save?: (action: 'save' | 'publish' | 'unpublish', revision: number, site: Site) => Promise<SiteState>;
  showDashboard?: boolean;
}) {
  const cache = useQueryClient();
  const [section, selectSection] = useState(scope === 'store_manager' ? 'Products & prices' : 'Content');
  const [version, setVersion] = useState(initial);
  const [site, set] = useState(initial.draft ?? blank);
  const [preview, setPreview] = useState<number | null>(null);
  const [notice, message] = useState('');
  const parsed = siteSchema.safeParse(site);
  const change = useMutation({
    mutationFn: (action: 'save' | 'publish' | 'unpublish') =>
      save
        ? save(action, version.revision, site)
        : adminApi.post<SiteState>(path, {
            action,
            organizationId,
            revision: version.revision,
            ...(action === 'unpublish' ? {} : { site }),
          }),
    onSuccess: (data, action) => {
      setVersion(data);
      // The group manager's save callback updates its own cache.
      if (!save) cache.setQueryData(key(organizationId), data);
      message(
        action === 'publish'
          ? 'Published.'
          : action === 'save'
            ? 'Draft saved.'
            : showDashboard
              ? 'Staff welcome page restored.'
              : 'Website unpublished.',
      );
    },
  });
  function edit(patch: Partial<Site>) {
    message('');
    setPreview(null);
    set({ ...site, ...patch });
  }
  function update(i: number, patch: Partial<EventItem>) {
    edit({ events: site.events.map((e, j) => (i === j ? { ...e, ...patch } : e)) });
  }
  const shopPath =
    organizationId === shopOwner && scope === 'administrator'
      ? showDashboard
        ? '/organization/shop'
        : '/organizations/' + organizationId + '/shop'
      : undefined;
  const select = 'block rounded-md border bg-background p-2';
  return (
    <>
      {showDashboard && <SiteDashboard state={version} />}
      <Card className="max-w-3xl space-y-4 p-5 text-sm">
        <h2 className="text-lg font-semibold">Public website · {version.live ? 'Published' : 'Draft'}</h2>
        <p>Publishing updates all sections together and keeps staff sign-in.</p>
        <fieldset disabled={change.isPending} className="grid min-w-0 gap-4">
          <div className="flex flex-wrap gap-2">
            {(scope === 'store_manager'
              ? ['Products & prices']
              : scope === 'editor'
                ? ['Content', 'Events']
                : ['Content', 'Events', 'Products & prices', ...(shopPath ? ['Orders'] : [])]
            ).map((label) => (
              <Button
                key={label}
                variant={section === label ? 'default' : 'outline'}
                aria-pressed={section === label}
                onClick={() => selectSection(label)}
              >
                {label}
              </Button>
            ))}
          </div>
          {section === 'Content' && (
            <>
              <label>
                Headline
                <Input maxLength={90} value={site.headline} onChange={(e) => edit({ headline: e.target.value })} />
              </label>
              <label>
                Introduction (optional)
                <Input maxLength={200} value={site.intro} onChange={(e) => edit({ intro: e.target.value })} />
              </label>
              <label>
                Changi$ha campaign slug (optional)
                <Input
                  placeholder="Last part of the public campaign URL"
                  value={site.campaign}
                  onChange={(e) => edit({ campaign: e.target.value })}
                />
              </label>
            </>
          )}
          {section === 'Products & prices' && (
            <CatalogEditor site={site} edit={edit} shopPath={shopPath} published={version.published} />
          )}
          {section === 'Orders' && shopPath && (
            <ShopOrders path={shopPath} dirty={JSON.stringify(site) !== JSON.stringify(version.draft ?? blank)} />
          )}
          {section === 'Events' && (
            <>
              <label>
                Event layout
                <select
                  className={select}
                  value={site.layout}
                  onChange={(e) => edit({ layout: e.target.value as Site['layout'] })}
                >
                  <option value="cards">Cards</option>
                  <option value="list">List</option>
                </select>
              </label>
              <p>
                Enter times in your device’s time zone. Visitors see East Africa Time. Use public HTTPS links only.
                Never share private webinar access links.
              </p>
              {site.events.map((item, i) => (
                <fieldset key={i} className="grid min-w-0 gap-3 rounded-xl border p-4 sm:grid-cols-2">
                  <legend>Event {i + 1}</legend>
                  <label>
                    Title
                    <Input maxLength={90} value={item.title} onChange={(e) => update(i, { title: e.target.value })} />
                  </label>
                  <label>
                    Format
                    <select
                      className={select}
                      value={item.kind}
                      onChange={(e) => update(i, { kind: e.target.value as EventItem['kind'] })}
                    >
                      <option>Event</option>
                      <option>Webinar</option>
                    </select>
                  </label>
                  {(['start', 'end'] as const).map((field) => (
                    <label key={field} className="min-w-0">
                      {field === 'start' ? 'Start' : 'End'}
                      <Input
                        type="datetime-local"
                        value={local(item[field])}
                        onChange={(e) =>
                          update(i, { [field]: e.target.value ? new Date(e.target.value).toISOString() : '' })
                        }
                      />
                    </label>
                  ))}
                  <label>
                    Venue
                    <Input maxLength={80} value={item.venue} onChange={(e) => update(i, { venue: e.target.value })} />
                  </label>
                  <label>
                    Button
                    <select
                      className={select}
                      value={item.action}
                      onChange={(e) => update(i, { action: e.target.value as EventItem['action'] })}
                    >
                      <option>Register</option>
                      <option>Get tickets</option>
                    </select>
                  </label>
                  <label>
                    Registration or ticket URL
                    <Input value={item.url} onChange={(e) => update(i, { url: e.target.value })} />
                  </label>
                  <label>
                    Recap URL after event
                    <Input value={item.replay} onChange={(e) => update(i, { replay: e.target.value })} />
                  </label>
                  <Button variant="outline" onClick={() => edit({ events: site.events.filter((_, j) => j !== i) })}>
                    Remove event
                  </Button>
                </fieldset>
              ))}
              <div>
                <Button
                  disabled={site.events.length >= 30}
                  variant="outline"
                  onClick={() =>
                    edit({
                      events: [
                        ...site.events,
                        {
                          title: '',
                          kind: 'Event',
                          start: '',
                          end: '',
                          venue: '',
                          action: 'Register',
                          url: '',
                          replay: '',
                        },
                      ],
                    })
                  }
                >
                  Add event
                </Button>
              </div>
            </>
          )}
          {!parsed.success && (
            <p>
              {parsed.error.issues[0].path.join(' · ')} — {parsed.error.issues[0].message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!parsed.success}
              onClick={() => setPreview(preview ? null : Date.now())}
            >
              {preview ? 'Close preview' : 'Preview'}
            </Button>
            <Button variant="outline" disabled={!parsed.success} onClick={() => change.mutate('save')}>
              Save draft
            </Button>
            {scope === 'administrator' && (
              <Button
                disabled={!parsed.success}
                onClick={() => {
                  if (window.confirm('Publish these details and links on your public website?'))
                    change.mutate('publish');
                }}
              >
                Publish
              </Button>
            )}
            {scope === 'administrator' && version.live && (
              <Button
                variant="outline"
                onClick={() => {
                  if (window.confirm('Unpublish this website?')) change.mutate('unpublish');
                }}
              >
                Unpublish
              </Button>
            )}
          </div>
        </fieldset>
        {change.isError ? <p role="alert">{getErrorMessage(change.error)}</p> : <p role="status">{notice}</p>}
        {preview && parsed.success && <Website site={parsed.data} color={color} now={preview} />}
      </Card>
    </>
  );
}
