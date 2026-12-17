import React from 'react';
import { Document, Page, Text, View, StyleSheet, pdf } from '@react-pdf/renderer';
import type { StatementReport } from '@/lib/communications/statement-export';

const s = StyleSheet.create({
  page: { padding: 34, fontSize: 9, color: '#173744', fontFamily: 'Helvetica' },
  brand: { color: '#08745d', fontSize: 10, fontFamily: 'Helvetica-Bold', letterSpacing: 1.2 },
  title: { fontSize: 22, fontFamily: 'Helvetica-Bold', marginTop: 10, marginBottom: 5 },
  muted: { color: '#47636c', fontSize: 8 },
  band: {
    backgroundColor: '#e7f4ef',
    marginVertical: 13,
    padding: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  line: { flexDirection: 'row', alignItems: 'center' },
  header: { backgroundColor: '#105446', color: '#ffffff', padding: 7, fontFamily: 'Helvetica-Bold' },
  row: { padding: 7, borderBottomWidth: 0.6, borderBottomColor: '#d9e6e3' },
  num: { width: '17%', textAlign: 'right', fontSize: 8.5 },
  detail: { fontSize: 7.5, color: '#49656c', marginTop: 5 },
  footer: {
    position: 'absolute',
    bottom: 25,
    left: 34,
    right: 34,
    flexDirection: 'row',
    justifyContent: 'space-between',
    color: '#47636c',
    fontSize: 8,
  },
});
const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Nairobi',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function money(cents: string) {
  const value = BigInt(cents);
  const abs = value < 0n ? -value : value;
  return (value < 0n ? '-' : '') + (abs / 100n).toLocaleString('en-GB') + '.' + String(abs % 100n).padStart(2, '0');
}
const perPage = 15;
export function StatementDocument({ report }: { report: StatementReport }) {
  const { items, ownerName, kind, from, to } = report;
  const pages = Math.ceil(items.length / perPage);
  const generated = date.format(new Date());
  return (
    <Document title="Communications wallet statement" author="Kitabu Yetu">
      {Array.from({ length: pages }, (_, i) => (
        <Page key={i} size="A4" style={s.page}>
          <Text style={s.brand}>KITABU YETU / COMMUNICATIONS</Text>
          <Text style={s.title}>Wallet statement</Text>
          <Text style={{ fontSize: 12 }}>{ownerName}</Text>
          <View style={s.band}>
            <Text>
              {from || 'Beginning'} to {to || 'present'} / {kind || 'All transactions'}
            </Text>
            <Text>
              {items.length} {items.length === 1 ? 'entry' : 'entries'} / KES
            </Text>
          </View>
          <View style={[s.line, s.header]}>
            <Text style={{ width: '27%' }}>Date and time (EAT)</Text>
            <Text style={{ width: '22%' }}>Transaction</Text>
            {['Amount', 'Available', 'Held'].map((label) => (
              <Text key={label} style={s.num}>
                {label}
              </Text>
            ))}
          </View>
          {items.slice(i * perPage, (i + 1) * perPage).map((r) => (
            <View key={r.id} wrap={false} style={s.row}>
              <View style={s.line}>
                <Text style={{ width: '27%' }}>{date.format(new Date(r.created_at))}</Text>
                <Text style={{ width: '22%' }}>{r.kind}</Text>
                <Text style={s.num}>{money(r.amount)}</Text>
                <Text style={s.num}>{money(r.available_after)}</Text>
                <Text style={s.num}>{money(r.reserved_after)}</Text>
              </View>
              <Text style={s.detail}>
                {[
                  '#' + r.id,
                  r.receipt,
                  r.reference || (r.original && 'Original #' + r.original),
                  r.channel,
                  r.category,
                  BigInt(r.tax) ? 'Tax KES ' + money(r.tax) : null,
                ]
                  .filter(Boolean)
                  .join('   /   ')}
              </Text>
            </View>
          ))}
          <Text style={[s.muted, { marginTop: 12 }]}>
            Available and held balances reflect the wallet after each entry, including activity outside the selected
            filters.
          </Text>
          <View fixed style={s.footer}>
            <Text>Generated {generated} EAT</Text>
            <Text render={({ pageNumber, totalPages }) => 'Page ' + pageNumber + ' of ' + totalPages} />
          </View>
        </Page>
      ))}
    </Document>
  );
}
export function statementBlob(report: StatementReport) {
  return pdf(<StatementDocument report={report} />).toBlob();
}
