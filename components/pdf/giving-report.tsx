import { Document, Page, View, Text, renderToBuffer } from '@react-pdf/renderer';
import type { GivingExport } from '@/lib/utils/giving-export';

const money = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function Row({ values, band }: { values: (string | number)[]; band?: string }) {
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        padding: 6,
        backgroundColor: band || '#f2f6fa',
        color: band ? 'white' : '#173958',
        fontFamily: band ? 'Helvetica-Bold' : 'Helvetica',
        marginBottom: 1,
      }}
    >
      {values.map((value, i) => (
        <Text key={i} style={{ width: i ? 83 : 517 - 83 * (values.length - 1), textAlign: i ? 'right' : 'left' }}>
          {typeof value === 'number' ? money.format(value) : value}
        </Text>
      ))}
    </View>
  );
}
export function givingPdf(data: GivingExport) {
  return renderToBuffer(
    <Document title={data.title}>
      <Page
        size="A4"
        style={{ paddingHorizontal: 33, paddingTop: 32, paddingBottom: 48, fontSize: 9, color: '#173958' }}
      >
        <View fixed style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 17, fontFamily: 'Helvetica-Bold' }}>{data.group}</Text>
          <Text style={{ fontSize: 13, color: '#086959', marginVertical: 6 }}>{data.title}</Text>
          {data.filters.map((line) => (
            <Text key={line} style={{ marginBottom: 3 }}>
              {line}
            </Text>
          ))}
        </View>
        <Text style={{ lineHeight: 1.4 }}>{data.note}</Text>
        {data.tables.map((table) => (
          <View key={table.title} style={{ marginTop: 14 }}>
            <View minPresenceAhead={25}>
              <Row values={table.headers} band="#173958" />
            </View>
            {table.rows.length ? (
              table.rows.map((row, i) => <Row key={i} values={row} />)
            ) : (
              <Text style={{ padding: 6 }}>{table.empty}</Text>
            )}
            <Row values={table.total} band="#086959" />
          </View>
        ))}
        <Text
          fixed
          style={{ position: 'absolute', bottom: 22, right: 33 }}
          render={({ pageNumber, totalPages }) => 'Page ' + pageNumber + ' / ' + totalPages}
        />
      </Page>
    </Document>,
  );
}
