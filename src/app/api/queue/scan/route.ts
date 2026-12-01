import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { queueScanSchema, formatZodError } from '@/lib/validations';
import { processQrCheckIn } from '@/lib/checkin';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (
      !session ||
      !['STAFF', 'CASHIER', 'ADMIN', 'KIOSK'].includes(session.role)
    ) {
      return NextResponse.json(
        { error: 'Unauthorized: Only Finance Office Staff, Kiosk, or Admin can validate QR codes' },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = queueScanSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(formatZodError(validation.error), { status: 400 });
    }

    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const result = await processQrCheckIn({
      token: validation.data.token,
      counterName: validation.data.counterName || 'Window 1 - Cashier',
      session,
      ipAddress,
      source: 'STAFF',
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[Queue Scan Error]:', error);
    return NextResponse.json({ error: 'Failed to scan QR code' }, { status: 500 });
  }
}
