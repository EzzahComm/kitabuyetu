'use client';
import { useQuery, useMutation } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type Settings = { billing: boolean; onboarding: boolean; language: string; ending?: string; eligible: boolean };
const path = '/organization/whatsapp-preferences';

export function WhatsAppPreferences({ organizationId }: { organizationId?: string | null }) {
  const query = useQuery({
    queryKey: ['enterprise', 'wa-preferences', organizationId],
    queryFn: () => adminApi.get<{ settings: Settings | null }>(path),
    enabled: !!organizationId,
  });
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const result = await adminApi.post<{ settings: Settings | null }>(path, {
        billing: form.has('billing'),
        onboarding: form.has('onboarding'),
        language: form.get('language'),
      });
      if (!result.settings) throw new Error('Preferences unavailable');
      await query.refetch();
    },
  });
  const prefs = query.data?.settings;
  if (query.isError) return <p role="alert">WhatsApp preferences could not be loaded.</p>;
  if (!prefs) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>WhatsApp from Kitabu Yetu</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          key={JSON.stringify(prefs)}
          className="space-y-3 text-sm"
          onChange={() => save.reset()}
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(new FormData(e.currentTarget));
          }}
        >
          <p>
            Choose messages for your mobile number ending in {prefs.ending ?? '—'}. Your organisation’s messaging wallet
            will not be charged. Reply STOP to unsubscribe across organisations.
          </p>
          {!prefs.eligible && (
            <p>
              You need a verified mobile number and WhatsApp enabled on your account. Contact support if you need help.
            </p>
          )}
          <fieldset className="space-y-3" disabled={save.isPending || !prefs.eligible}>
            <label className="flex gap-2">
              <input name="billing" type="checkbox" defaultChecked={prefs.billing && prefs.eligible} />
              Send me billing, trial expiry and payment notices.
            </label>
            <label className="flex gap-2">
              <input name="onboarding" type="checkbox" defaultChecked={prefs.onboarding && prefs.eligible} />
              Send me onboarding tips and progress check-ins.
            </label>
          </fieldset>
          <label className="block">
            Language{' '}
            <select className="rounded border p-1" name="language" defaultValue={prefs.language}>
              <option value="en">English</option>
              <option value="sw">Kiswahili</option>
            </select>
          </label>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save preferences'}
          </Button>
          <p aria-live="polite">
            {save.isSuccess
              ? 'Preferences saved.'
              : save.isError
                ? 'Could not save preferences. Please try again.'
                : ''}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
