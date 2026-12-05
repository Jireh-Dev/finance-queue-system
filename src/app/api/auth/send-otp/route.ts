import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { hashToken } from '@/lib/security';
import { checkDistributedRateLimit } from '@/lib/rate-limit';
import {
  normalizePhPhone,
  generateSixDigitOtp,
  sendSmsOtp,
  OtpPurpose,
} from '@/lib/sms';

const ALLOWED_PURPOSES: OtpPurpose[] = ['REGISTER', 'LOGIN', 'RESET_PASSWORD'];

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const body = await req.json().catch(() => null);

    if (!body || !body.phone || !body.purpose) {
      return NextResponse.json(
        { error: 'Phone number and OTP purpose are required.' },
        { status: 400 }
      );
    }

    const purpose = String(body.purpose).toUpperCase() as OtpPurpose;
    if (!ALLOWED_PURPOSES.includes(purpose)) {
      return NextResponse.json({ error: 'Invalid OTP purpose.' }, { status: 400 });
    }

    const normalizedPhone = normalizePhPhone(String(body.phone));
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: 'Please enter a valid Philippine mobile number (09XXXXXXXXX).' },
        { status: 400 }
      );
    }

    // Rate limiting per phone + IP
    const rateLimit = await checkDistributedRateLimit(`otp:${normalizedPhone}:${ip}`, {
      limit: 5,
      windowSeconds: 300,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many OTP requests. Please wait ${rateLimit.retryAfterSeconds} seconds before requesting another code.`,
          retryAfter: rateLimit.retryAfterSeconds,
        },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
      );
    }

    const existingUser = await prisma.user.findUnique({
      where: { phone: normalizedPhone },
      select: { id: true },
    });

    if (purpose === 'REGISTER' && existingUser) {
      return NextResponse.json(
        { error: 'An account with this mobile number already exists.' },
        { status: 409 }
      );
    }

    if ((purpose === 'LOGIN' || purpose === 'RESET_PASSWORD') && !existingUser) {
      return NextResponse.json(
        { error: 'No account found with this mobile number.' },
        { status: 404 }
      );
    }

    // Invalidate any older active OTPs for the same phone + purpose
    await prisma.otpVerification.deleteMany({
      where: { phone: normalizedPhone, purpose },
    });

    const code = generateSixDigitOtp();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5-minute expiry

    const otpRecord = await prisma.otpVerification.create({
      data: {
        phone: normalizedPhone,
        codeHash: hashToken(code),
        purpose,
        expiresAt,
        attempts: 0,
      },
    });

    try {
      await sendSmsOtp(normalizedPhone, code, purpose);
    } catch (smsError) {
      await prisma.otpVerification.delete({ where: { id: otpRecord.id } }).catch(() => {});
      const errorMessage =
        smsError instanceof Error ? smsError.message : 'Failed to send SMS OTP. Please try again.';
      console.error('[Send OTP SMS Failure]:', smsError);
      return NextResponse.json({ error: errorMessage }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'Verification code sent via SMS to your mobile number.',
    });
  } catch (error) {
    console.error('[Send OTP Error]:', error);
    return NextResponse.json(
      { error: 'Failed to process OTP request.' },
      { status: 500 }
    );
  }
}

