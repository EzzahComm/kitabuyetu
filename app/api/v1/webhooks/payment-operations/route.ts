import { NextRequest, NextResponse } from 'next/server';
import { deliverPaymentFollowUp } from '@/lib/services/payment-operations.service';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const raw = await req.json().catch(() => null);
  try {
    if (!(await deliverPaymentFollowUp(raw))) return new NextResponse('Forbidden', { status: 403 });
    return NextResponse.json({ accepted: true });
  } catch {
    return new NextResponse('Delivery unavailable', { status: 503 });
  }
}
