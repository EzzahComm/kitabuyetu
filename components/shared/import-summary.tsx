import { AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCard } from '@/components/shared/stat-card';

interface ImportSummary {
  filename: string | null;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  errors: { row: number; message: string }[];
}

export function ImportPreviewSummary({ job }: { job: ImportSummary }) {
  const hasErrors = job.error_rows > 0;
  return (
    <>
      <div className="grid gap-3 md:grid-cols-3">
        <StatCard title="Total rows" value={job.total_rows} />
        <StatCard title="Valid" value={job.valid_rows} />
        {/* Not converted: color here is a real signal (turns red only when
            error_rows > 0), which StatCard's plain string|number value can't
            express — kept on SummaryCard per the component-reference skip rule. */}
        <SummaryCard label="Errors" value={job.error_rows} valueClass={hasErrors ? 'text-red-600' : ''} />
      </div>

      {job.filename && (
        <p className="text-sm text-muted-foreground">
          File: <span className="font-mono">{job.filename}</span>
        </p>
      )}

      {job.errors.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="h-5 w-5" /> Issues ({job.errors.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
              {job.errors.slice(0, 100).map((e, i) => (
                <li key={i} className="font-mono">
                  {e.row > 0 ? (
                    <span className="text-muted-foreground">row {e.row}:</span>
                  ) : (
                    <span className="text-amber-600">file:</span>
                  )}{' '}
                  {e.message}
                </li>
              ))}
              {job.errors.length > 100 && (
                <li className="italic text-muted-foreground">…and {job.errors.length - 100} more</li>
              )}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}

export function ImportResultIssues({ job }: { job: Pick<ImportSummary, 'errors'> }) {
  return (
    <>
      {job.errors.length > 0 && (
        <details className="rounded border p-3">
          <summary className="cursor-pointer text-sm font-medium">View {job.errors.length} issue(s)</summary>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-sm">
            {job.errors.map((e, i) => (
              <li key={i} className="font-mono">
                {e.row > 0 ? `row ${e.row}: ` : 'file: '}
                {e.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function SummaryCard({ label, value, valueClass = '' }: { label: string; value: number; valueClass?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs uppercase text-muted-foreground">{label}</p>
        <p className={`mt-1 text-2xl font-semibold ${valueClass}`}>{value}</p>
      </CardContent>
    </Card>
  );
}
