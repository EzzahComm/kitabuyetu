export type Statement = {
  memberCode: string;
  rows: { created_at: string; amount: string; scheme: string; mpesa_receipt_number: string | null }[];
};
export function cell(value: string) {
  const text = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function statementCSV(statement: Statement) {
  return [
    ['Member code', 'Recorded at (UTC)', 'Fund', 'KES', 'Receipt'],
    ...statement.rows.map((r) => [
      statement.memberCode,
      new Date(r.created_at).toISOString(),
      r.scheme,
      r.amount,
      r.mpesa_receipt_number ?? '',
    ]),
  ]
    .map((row) => row.map(cell).join(','))
    .join('\r\n');
}

export function receiptText(
  group: string,
  item: {
    confirmed: boolean;
    id: string;
    created_at: string;
    member_name: string;
    amount: string;
    mpesa_receipt_number: string | null;
  },
) {
  if (!item.confirmed) throw new Error('A confirmed payment is required.');
  const line = (s: string) => s.replace(/[\r\n]+/g, ' ');
  return [
    'WELFARE YETU',
    'Confirmed contribution',
    line(group),
    'Member · ' + line(item.member_name),
    'Amount · KES ' + Number(item.amount).toFixed(2),
    'Recorded · ' + new Date(item.created_at).toISOString(),
    'M-Pesa · ' + line(item.mpesa_receipt_number ?? 'Reference unavailable'),
    'Contribution ID · ' + item.id,
  ].join('\n');
}
