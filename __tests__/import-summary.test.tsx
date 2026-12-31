import { renderToStaticMarkup } from 'react-dom/server';
import { ImportPreviewSummary, ImportResultIssues } from '@/components/shared/import-summary';

const job = {
  filename: 'members.csv',
  total_rows: 102,
  valid_rows: 1,
  error_rows: 101,
  errors: Array.from({ length: 101 }, (_, row) => ({ row, message: `issue-${row}` })),
};

it('limits the preview to 100 issues and keeps the full result available', () => {
  const preview = renderToStaticMarkup(<ImportPreviewSummary job={job} />);
  expect(preview).toContain('members.csv');
  expect(preview).toContain('file:');
  expect(preview).toContain('row 99:');
  expect(preview).toContain('…and 1 more');
  expect(preview).not.toContain('issue-100');
  expect(renderToStaticMarkup(<ImportResultIssues job={job} />)).toContain('row 100: issue-100');
});

it('omits issue lists and missing filenames for a clean import', () => {
  const clean = { ...job, filename: null, errors: [], error_rows: 0, valid_rows: 102 };
  const preview = renderToStaticMarkup(<ImportPreviewSummary job={clean} />);
  expect(preview).not.toContain('File:');
  expect(preview).not.toContain('Issues');
  expect(renderToStaticMarkup(<ImportResultIssues job={clean} />)).toBe('');
});
