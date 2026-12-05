'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { adminFetch, useCareersOverview, useEmployees } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
export function VacancySettings() {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="rounded-lg border p-4" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">Vacancy settings</summary>
      {expanded && <VacancyEditor />}
    </details>
  );
}
function VacancyEditor() {
  const { data } = useCareersOverview();
  const { data: employees } = useEmployees({ status: 'active' });
  const qc = useQueryClient();
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState(true);
  const [cv, setCv] = useState(false);
  const [manager, setManager] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  function select(value: string) {
    setSlug(value);
    const rule = data?.rules.find((r) => r.job_slug === value);
    setOpen(rule?.intake_open ?? true);
    setCv(rule?.cv_required ?? false);
    setManager(rule?.manager_id ?? '');
    setStatus('');
  }
  return (
    <form
      className="grid gap-3 pt-4 max-w-lg"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await adminFetch('/api/admin/careers/overview', {
            method: 'PUT',
            json: { slug, open, cv, manager: manager || null },
          });
          await qc.invalidateQueries({ queryKey: ['admin', 'careers', 'overview'] });
          setStatus('Vacancy settings saved.');
        } catch (err) {
          setStatus(err instanceof Error ? err.message : 'Save failed.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <Label htmlFor="vacancySlug">Vacancy slug from the careers URL</Label>
      <Input
        id="vacancySlug"
        required
        maxLength={180}
        list="vacancyOptions"
        value={slug}
        onChange={(e) => select(e.target.value)}
      />
      <datalist id="vacancyOptions">
        {Array.from(new Set([...(data?.roles ?? []), ...(data?.rules ?? [])].map((r) => r.job_slug))).map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <label>
        <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Accept applications for
        this published vacancy
      </label>
      <label>
        <input type="checkbox" checked={cv} onChange={(e) => setCv(e.target.checked)} /> Require a PDF CV
      </label>
      <Label htmlFor="hiringManager">Hiring manager</Label>
      <select
        className="rounded border p-2"
        id="hiringManager"
        value={manager}
        onChange={(e) => setManager(e.target.value)}
      >
        <option value="">Unassigned</option>
        {employees
          ?.filter((e) => e.member_id)
          .map((e) => (
            <option key={e.id} value={e.id}>
              {e.first_name} {e.last_name}
            </option>
          ))}
      </select>
      <Button disabled={busy || !slug.trim()}>Save vacancy</Button>
      <p role="status">{status}</p>
    </form>
  );
}
