import ExcelJS from 'exceljs';
import type { GivingExport } from './giving-export';

export async function givingWorkbook(data: GivingExport) {
  const book = new ExcelJS.Workbook();
  for (const table of data.tables) {
    const sheet = book.addWorksheet(table.title, {
      views: [{ state: 'frozen', ySplit: 6 }],
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: '1:6',
      },
    });
    const band = (row: ExcelJS.Row, color: string) => {
      row.height = 23;
      row.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { vertical: 'middle', horizontal: Number(cell.col) === 1 ? 'left' : 'right' };
      });
    };
    sheet.columns = table.headers.map((_, i) => ({ width: i ? 18 : 54 }));
    for (const text of [data.group, data.title, ...data.filters, data.note]) {
      const row = sheet.addRow([text]);
      sheet.mergeCells(row.number, 1, row.number, table.headers.length);
      row.height = row.number === 5 ? 38 : 28;
      row.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
      row.getCell(1).font = { bold: row.number <= 2, size: row.number === 1 ? 15 : 11, color: { argb: 'FF173958' } };
    }
    band(sheet.addRow(table.headers), 'FF173958');
    for (const values of table.rows) {
      const row = sheet.addRow(values);
      row.height = Math.max(22, 17 * Math.ceil(String(values[0]).length / 42));
      row.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
    }
    if (!table.rows.length) sheet.addRow([table.empty]);
    band(sheet.addRow(table.total), 'FF086959');
    for (let i = 2; i <= table.headers.length; i++) sheet.getColumn(i).numFmt = '#,##0.00';
  }
  return new Blob([new Uint8Array(await book.xlsx.writeBuffer())], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
