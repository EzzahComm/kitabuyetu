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
        Nairobi dates include the final day. Without a deadline, applications run until the programme ends or you close
        the listing.
      </p>
      {(Object.keys(fields) as Array<keyof Schedule>).map((key) => (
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
