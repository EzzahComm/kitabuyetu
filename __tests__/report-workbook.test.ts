import { Workbook } from 'exceljs';

test('a report workbook survives an XLSX round trip without losing minor units or identifiers', async () => {
  const original = new Workbook();
  const sheet = original.addWorksheet('Reconciliation');
  const rows = [
    ['000123', 12505],
    ['000124', -12505],
  ];
  sheet.addRows(rows);
  const restored = new Workbook();
  await restored.xlsx.load(await original.xlsx.writeBuffer());
  const report = restored.getWorksheet('Reconciliation')!;
  expect(report.actualRowCount).toBe(2);
  rows.forEach((row, index) => {
    expect(report.getCell(index + 1, 1).value).toBe(row[0]);
    expect(report.getCell(index + 1, 2).value).toBe(row[1]);
  });
});
