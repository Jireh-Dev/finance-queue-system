import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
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
        { error: 'Unauthorized: Only Finance Office Staff, Kiosk, or Admin can scan tokens.' },
        { status: 403 }
      );
    }

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rateLimit = checkRateLimit(`kiosk-scan:${session.id}:${ip}`, {
      limit: 20,
      windowSeconds: 60,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          code: 'RATE_LIMITED',
          error: `Too many scan requests. Please wait ${rateLimit.retryAfterSeconds} seconds before trying again.`,
          retryAfter: rateLimit.retryAfterSeconds,
        },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || !body.token || typeof body.token !== 'string') {
      return NextResponse.json(
        { code: 'INVALID_INPUT', error: 'Please provide a valid token.' },
        { status: 400 }
      );
    }

    const result = await processQrCheckIn({
      token: body.token,
      counterName: (body.counterName || 'Door Kiosk Self-Service Check-In').trim(),
      session,
      ipAddress: ip,
      source: 'KIOSK',
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[Kiosk Scan Error]:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred while processing the kiosk scan.' },
      { status: 500 }
    );
  }
}
