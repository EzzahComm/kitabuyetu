import React from 'react';
import { BRAND_TAGLINE, BRAND_TONES, MARK_DOTS, MARK_PAGES, MARK_VIEWBOX } from '@/lib/ui/brand-mark';
import { departmentEmail } from '@/lib/departments';

export type BillingDocument = {
  kind: 'Quotation' | 'Invoice' | 'Receipt';
  number: string;
  client: string;
  metadata: [string, string][];
  items: { description: string; quantity?: string; plan?: string; rate?: number; amount: number }[];
  totals: [string, number][];
  notes?: string;
  instructions?: string;
};

export const money = (amount: number) =>
  amount.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const dateLabel = (value: string | Date) =>
  new Date(value).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Nairobi',
  });

const colors = BRAND_TONES.light;
const navy = '#011A41';
const section = {
  color: colors.wordKitabu,
  fontSize: 10,
  fontFamily: 'Helvetica-Bold',
  marginBottom: 5,
  marginTop: 12,
};
const row = { flexDirection: 'row' as const };
const bold = { fontFamily: 'Helvetica-Bold' };

export async function billingAttachment(doc: BillingDocument) {
  const { Circle, Document, Page, Path, Svg, Text, View, renderToBuffer } = await import('@react-pdf/renderer');
  const receipt = doc.kind === 'Receipt';
  const plan = doc.items.some((item) => item.plan);
  const headers = receipt
    ? ['#', 'Payment details', 'Amount (KES)']
    : ['#', 'Description / service', 'Qty', ...(plan ? ['Plan'] : []), 'Rate (KES)', 'Amount (KES)'];
  const widths = receipt ? [6, 72, 22] : plan ? [6, 32, 8, 18, 17, 19] : [6, 46, 8, 19, 21];
  function tableRow(values: string[], index: number) {
    const header = index === -1;
    return (
      <View
        key={index}
        wrap={false}
        style={{ ...row, backgroundColor: header ? navy : index % 2 ? '#FFFFFF' : '#F8FAFC' }}
      >
        {values.map((value, i) => (
          <Text
            key={i}
            style={{
              width: widths[i] + '%',
              padding: 5,
              borderWidth: 0.35,
              borderColor: navy,
              color: header ? '#FFFFFF' : navy,
              textAlign: i >= values.length - (receipt ? 1 : 2) ? 'right' : 'left',
              fontFamily: header ? 'Helvetica-Bold' : 'Helvetica',
            }}
          >
            {value}
          </Text>
        ))}
      </View>
    );
  }
  const content = await renderToBuffer(
    <Document title={doc.kind + ' ' + doc.number} author="Kitabu Yetu Billing Team">
      <Page size="A4" style={{ padding: 42, paddingBottom: 59, fontSize: 9, color: navy }}>
        <View
          fixed
          style={{
            position: 'absolute',
            top: 22,
            left: 22,
            right: 22,
            bottom: 22,
            borderWidth: 0.7,
            borderColor: navy,
          }}
        />
        <View
          style={{
            ...row,
            justifyContent: 'space-between',
            paddingBottom: 10,
            borderBottomWidth: 2,
            borderBottomColor: colors.tagline,
          }}
        >
          <View>
            <View style={{ ...row, alignItems: 'center' }}>
              <Svg width={38} height={38} viewBox={MARK_VIEWBOX}>
                {MARK_DOTS.map((dot) => (
                  <Circle key={dot.cx} cx={dot.cx} cy={dot.cy} r={dot.r} fill={colors[dot.fill]} />
                ))}
                {MARK_PAGES.map((page) => (
                  <Path key={page.d} d={page.d} fill={colors[page.fill]} />
                ))}
              </Svg>
              <Text style={{ ...bold, fontSize: 24, color: colors.wordKitabu }}>
                {' '}
                Kitabu <Text style={{ color: colors.wordYetu }}>Yetu</Text>
              </Text>
            </View>
            <Text style={{ ...bold, fontSize: 8, color: colors.tagline, marginTop: 5 }}>
              {BRAND_TAGLINE.toUpperCase()}
            </Text>
          </View>
          <View style={{ textAlign: 'right', lineHeight: 1.45 }}>
            <Text style={{ ...bold, fontSize: 23 }}>{doc.kind.toUpperCase()}</Text>
            <Text>Bungoma, Kenya | +254 182 625 807</Text>
            <Text>{departmentEmail('general')}</Text>
            <Text>www.kitabuyetu.co.ke</Text>
          </View>
        </View>
        <Text style={section}>{receipt ? 'RECEIVED FROM' : 'PREPARED FOR'}</Text>
        <View style={{ ...row, flexWrap: 'wrap' }}>
          {[['Client', doc.client], [doc.kind + ' no.', doc.number], ...doc.metadata].map(([key, value], i) => (
            <Text
              key={key}
              style={{ width: '50%', padding: 5, backgroundColor: Math.floor(i / 2) % 2 ? '#FFFFFF' : '#F8FAFC' }}
            >
              <Text style={bold}>{key}: </Text>
              {value}
            </Text>
          ))}
        </View>
        <Text minPresenceAhead={36} style={section}>
          {receipt ? 'PAYMENT DETAILS' : 'PRODUCTS & SERVICES'}
        </Text>
        {tableRow(headers, -1)}
        {doc.items.map((item, i) =>
          tableRow(
            receipt
              ? [String(i + 1), item.description, money(item.amount)]
              : [
                  String(i + 1),
                  item.description,
                  item.quantity ?? '',
                  ...(plan ? [item.plan ?? ''] : []),
                  item.rate == null ? '' : money(item.rate),
                  money(item.amount),
                ],
            i,
          ),
        )}
        <View wrap={false}>
          {doc.totals.map(([label, amount], i) => (
            <View
              key={label}
              style={{
                ...row,
                ...bold,
                backgroundColor: i === doc.totals.length - 1 ? colors.wordKitabu : '#F8FAFC',
                color: i === doc.totals.length - 1 ? '#FFFFFF' : navy,
                justifyContent: 'space-between',
                padding: 6,
              }}
            >
              <Text>{label.toUpperCase()}</Text>
              <Text>KES {money(amount)}</Text>
            </View>
          ))}
        </View>
        {doc.notes && (
          <View>
            <Text minPresenceAhead={18} style={section}>
              {doc.kind === 'Quotation' ? 'TERMS & CONDITIONS' : 'NOTES'}
            </Text>
            <Text>{doc.notes}</Text>
          </View>
        )}
        {doc.instructions && (
          <View wrap={false}>
            <Text style={section}>PAYMENT INSTRUCTIONS</Text>
            <Text>{doc.instructions}</Text>
          </View>
        )}
        <Text style={{ ...bold, marginTop: 21 }}>Kitabu Yetu Billing Team</Text>
        <Text
          fixed
          style={{ position: 'absolute', bottom: 31, left: 40, right: 40, textAlign: 'center', fontSize: 8 }}
          render={({ pageNumber, totalPages }) =>
            'www.kitabuyetu.co.ke   •   ' + departmentEmail('billing') + '   •   ' + pageNumber + '/' + totalPages
          }
        />
      </Page>
    </Document>,
  );
  return {
    filename: doc.kind + '-' + doc.number.replace(/[^a-zA-Z0-9._-]/g, '_') + '.pdf',
    content,
    contentType: 'application/pdf',
  };
}

export function invoiceInstructions(reference: string) {
  const paybill = process.env.MPESA_SHORTCODE;
  return paybill
    ? 'M-Pesa PayBill ' + paybill + ', account ' + reference + '.'
    : 'For payment instructions, contact ' + departmentEmail('billing') + '.';
}
