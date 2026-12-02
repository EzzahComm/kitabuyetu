export const documentKinds = ['quotation', 'invoice', 'receipt', 'enterprise_invoice', 'enterprise_receipt'] as const;
export type DocumentKind = (typeof documentKinds)[number];
export type BillingPortal = 'group' | 'enterprise' | 'admin';

export interface DocumentRow {
  kind: DocumentKind;
  id: string;
  number: string;
  client: string;
  date: string;
  amount: string;
  balance: string | null;
  related_invoice: string | null;
  copy_status: 'pending' | 'processing' | 'completed' | 'failed' | null;
}
export interface DocumentPage {
  documents: DocumentRow[];
  hasMore: boolean;
}
export interface QuoteAccount {
  kind: 'group' | 'organization';
  id: string;
  name: string;
  email: string | null;
}
