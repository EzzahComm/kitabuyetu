import { Input } from '@/components/ui/input';
import type { Schedule } from '@/lib/opportunity-schedule';

const fields = {
  start: 'Programme starts',
  end: 'Programme ends',
  opens: 'Applications open',
  closes: 'Apply by',
  location: 'Location or online',
  eligibility: 'Who can apply',
};
export function ScheduleFields({ value, onChange }: { value: Schedule; onChange: (next: Schedule) => void }) {
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-medium">Public details (optional)</legend>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Nairobi dates include the final day. For upcoming or unverified notices, the URL links to the official source
        and applications are disabled. Otherwise, leave the URL blank to use the in-app form.
      </p>
      <label className="space-y-1 text-sm sm:col-span-2">
        <span>Application status</span>
        <select
          className="block w-full rounded-md border border-input bg-background px-3 py-2"
          value={value.noticeStatus ?? ''}
          onChange={(e) => {
            const status = e.target.value;
            onChange({ ...value, noticeStatus: status === 'upcoming' || status === 'unverified' ? status : undefined });
          }}
        >
          <option value="">Use application dates or accept applications until closed</option>
          <option value="upcoming">Upcoming · Applications have not opened</option>
          <option value="unverified">Application status unverified</option>
        </select>
      </label>
      {(Object.keys(fields) as Array<keyof typeof fields>).map((key) => (
        <label key={key} className="space-y-1 text-sm">
          {fields[key]}
          <Input
            type={key === 'location' || key === 'eligibility' ? 'text' : 'date'}
            maxLength={key === 'eligibility' ? 240 : 100}
            value={value[key] ?? ''}
            onChange={(e) => onChange({ ...value, [key]: e.target.value || undefined })}
          />
        </label>
      ))}
    </fieldset>
  );
}
