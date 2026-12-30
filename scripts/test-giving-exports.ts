// Offline integration test. Run with tsx and Poppler's pdftotext on PATH.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import ExcelJS from 'exceljs';
import { givingPdf } from '../components/pdf/giving-report';
import { givingWorkbook } from '../lib/utils/giving-workbook';
import { givingReport } from '../lib/utils/giving-report';
import { exportData, givingSections } from '../lib/utils/giving-export';
import type { Gift } from '../lib/utils/dues';

const happy = 'Happy Dollar',
  project = 'Project fundraising',
  fellowship = 'Fellowship contributions';
const member = 'Member',
  guest = 'Non-member',
  old = '2025–2026',
  current = '2026–2027';
const june = '2026-06',
  july = '2026-07',
  aug = '2026-08';
const gifts: Gift[] = [];
function add(
  id: string,
  date: string,
  category: string,
  type: string,
  amount: string,
  link: string | null,
  state: Gift['state'] = 'received',
) {
  gifts.push({
    id,
    date,
    category,
    amount,
    state,
    pledge_id: link,
    method: state === 'pledged' ? 'pledge' : 'cash',
    receipt: null,
    note: '',
    membership_id: type === member ? 'm' : null,
    guest_id: type === guest ? 'g' : null,
    guest_name: type === guest ? 'Jo' : null,
  });
}
add('P1', june + '-30', happy, member, '100.50', null, 'pledged');
add('R1', july + '-01', happy, member, '25.25', 'P1');
add('R2', aug + '-02', happy, member, '15.25', 'P1');
add('P2', july + '-05', project, guest, '1500', null, 'pledged');
add('P3', july + '-06', fellowship, member, '80', null, 'pledged');
add('R3', aug + '-03', fellowship, member, '80', 'P3');
add('R4', june + '-29', happy, guest, '10', null);
add('R5', aug + '-04', project, member, '200', null);
for (const state of ['failed', 'pending', 'review', 'withdrawn'] as const)
  add(state, july + '-07', happy, member, '50', 'P1', state);

// Independent expected ledger, including later settlements on the pledge date.
const ledger: [string, string, string, string, number[], string?][] = [
  [happy, member, old, june, [0, 100.5, 40.5, 60], 'P1'],
  [happy, member, current, july, [25.25, 0, 0, 0]],
  [happy, member, current, aug, [15.25, 0, 0, 0]],
  [project, guest, current, july, [0, 1500, 0, 1500], 'P2'],
  [fellowship, member, current, july, [0, 80, 80, 0]],
  [fellowship, member, current, aug, [80, 0, 0, 0]],
  [happy, guest, old, june, [10, 0, 0, 0]],
  [project, member, current, aug, [200, 0, 0, 0]],
];
const club = 'Rotary Club of Bungoma · TEST';
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
async function check(filters: string[]) {
  const selected = ledger.filter((row) => filters.every((v, i) => !v || row[i] === v));
  const data = exportData(club, filters, givingSections(givingReport(gifts, new Map([['m', 'Sam']]), ...filters)));
  const pdf = clean(
    execFileSync('pdftotext', ['-layout', '-', '-'], { input: await givingPdf(data), encoding: 'utf8' }),
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await givingWorkbook(data)).arrayBuffer());
  const [c, t, y, m] = filters.map((v) => v || 'All');
  const labels = [
    club,
    'Giving & pledge report',
    'Category · ' + c + ' Contributor type · ' + t,
    'Rotary year · ' + y + ' Month · ' + m + ' Currency · KES',
  ];
  for (const label of labels) assert.ok(pdf.includes(label), label);
  const titles = ['Contributor', 'Outstanding pledges', 'Month', 'Rotary year'];
  assert.deepEqual(
    book.worksheets.map((s) => s.name),
    titles,
  );
  let remaining = pdf.slice(pdf.indexOf('Contributor Received'));
  for (const [i, sheet] of book.worksheets.entries()) {
    const open = i === 1;
    const sums = new Map<string, number[]>();
    const total = open ? [0, 0, 0] : [0, 0, 0, 0];
    for (const [category, type, year, month, amounts, id] of selected) {
      if (open && !id) continue;
      const name = type === member ? 'Sam · Member' : 'Jo · g · Non-member';
      const key = [
        name,
        (id === 'P1' ? '2026-06-30' : '2026-07-05') + ' · ' + name + ' · ' + category + ' · ' + id,
        month,
        year,
      ][i];
      const row = sums.get(key) ?? total.map(() => 0);
      amounts.slice(open ? 1 : 0).forEach((v, j) => {
        row[j] += v;
        total[j] += v;
      });
      sums.set(key, row);
    }
    const keys = [...sums.keys()];
    if (i >= 2) keys.sort().reverse();
    const expected: (string | number)[][] = [
      [titles[i], ...['Received', 'Pledged', 'Applied', 'Outstanding'].slice(open ? 1 : 0)],
      ...keys.map((k) => [k, ...sums.get(k)!]),
    ];
    if (!keys.length) expected.push([open ? 'No outstanding pledges in this selection.' : 'No matching activity.']);
    expected.push(['Total', ...total]);
    labels.forEach((v, j) => assert.equal(clean(String(sheet.getCell(j + 1, 1).value)), v));
    assert.equal(sheet.rowCount, 5 + expected.length);
    for (const [j, row] of expected.entries()) {
      assert.deepEqual((sheet.getRow(j + 6).values as unknown[]).slice(1), row);
      const line = row
        .map((v) => (typeof v === 'number' ? v.toLocaleString('en-US', { minimumFractionDigits: 2 }) : v))
        .join(' ');
      assert.ok(remaining.startsWith(line), line + ' vs ' + remaining.slice(0, 150));
      remaining = remaining.slice(line.length).trim();
    }
  }
  assert.match(remaining, /^Page 1 \/ 1$/);
}
async function run() {
  let n = 0,
    empty = 0;
  for (const c of ['', happy, project, fellowship])
    for (const t of ['', member, guest])
      for (const [y, m] of [
        ['', ''],
        [old, ''],
        [current, ''],
        ['', june],
        ['', july],
        ['', aug],
        [old, june],
        [current, july],
        [current, aug],
        [old, aug],
      ]) {
        const filters = [c, t, y, m];
        try {
          await check(filters);
        } catch (e) {
          console.error(filters);
          throw e;
        }
        n++;
        if (!ledger.some((row) => filters.every((v, i) => !v || row[i] === v))) empty++;
      }
  assert.equal(n, 120, 'Expected the full giving export matrix');
  assert.equal(empty, 47, 'Unexpected number of empty selections');
  console.log({ passed: n, empty, nonempty: n - empty });
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
