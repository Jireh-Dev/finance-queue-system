import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getBaseUrl } from '@/lib/app-url';
import { generateCSPRNGToken, hashToken } from '@/lib/security';
import { sendPasswordResetEmail } from '@/lib/mailer';
import { checkDistributedRateLimit } from '@/lib/rate-limit';

const GENERIC_RESPONSE = {
  success: true,
  message: 'If an account exists with this email address, a password reset link has been sent.',
};

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const body = await req.json().catch(() => null);
    if (!body || !body.email || typeof body.email !== 'string') {
      return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
    }

    const email = body.email.trim().toLowerCase();

    const rateLimit = await checkDistributedRateLimit(`forgot-pw:${email}:${ip}`, {
      limit: 3,
      windowSeconds: 300,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many password reset requests. Please wait ${rateLimit.retryAfterSeconds} seconds before trying again.`,
        },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
      );
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user || !user.email) {
      return NextResponse.json(GENERIC_RESPONSE);
    }

    // Generate raw token for email link and store SHA-256 hash in DB
    const rawToken = generateCSPRNGToken();
    const hashedToken = hashToken(rawToken);
    const resetPasswordExpiry = new Date(Date.now() + 3600000);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetPasswordToken: hashedToken,
        resetPasswordExpiry,
      },
    });

    const baseUrl = getBaseUrl(req);
    const resetUrl = `${baseUrl}/reset-password?token=${rawToken}`;
    const recipientName = `${user.firstName} ${user.lastName}`.trim() || 'User';

    // Send email via unified mailer; always return generic 200 OK to prevent email enumeration
    const mailResult = await sendPasswordResetEmail({
      to: user.email,
      recipientName,
      resetUrl,
    });

    if (!mailResult.success) {
      console.error('[Forgot Password SMTP Error]:', mailResult.error);
    }

    return NextResponse.json(GENERIC_RESPONSE);
  } catch (error) {
    console.error('[Forgot Password Error]:', error);
    return NextResponse.json(GENERIC_RESPONSE);
  }
}
