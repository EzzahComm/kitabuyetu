import { NextResponse, type NextRequest } from 'next/server';
import { receiveFloat } from '@/lib/services/admin-b2c-balance.service';

export async function POST(req: NextRequest) {
  try {
    await receiveFloat(req.nextUrl.searchParams, await req.json().catch(() => null));
    return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch {
    return new Response(null, { status: 503 });
  }
}
