import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { hashPassword } from '@/lib/auth';
import { hashToken } from '@/lib/security';
import { createAuditLog } from '@/lib/audit';
import { strongPasswordSchema } from '@/lib/validations';
import { verifyPhoneOtp } from '@/lib/sms';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const body = await req.json().catch(() => null);

    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const newPassword = body.newPassword ?? body.password;
    const passwordValidation = strongPasswordSchema.safeParse(newPassword);
    if (!passwordValidation.success) {
      return NextResponse.json(
        { error: passwordValidation.error.issues[0]?.message || 'Invalid password' },
        { status: 400 }
      );
    }

    // Mode 1: Phone OTP Password Reset
    if (body.mode === 'PHONE_OTP') {
      const rawPhone = typeof body.phone === 'string' ? body.phone : '';
      const rawOtp = typeof body.otp === 'string' ? body.otp : '';

      const otpCheck = await verifyPhoneOtp(rawPhone, rawOtp, 'RESET_PASSWORD');
      if (!otpCheck.valid || !otpCheck.phone) {
        return NextResponse.json(
          { error: otpCheck.error || 'Invalid or expired OTP code.' },
          { status: 400 }
        );
      }

      const user = await prisma.user.findUnique({
        where: { phone: otpCheck.phone },
      });

      if (!user) {
        return NextResponse.json(
          { error: 'No account found for this mobile number.' },
          { status: 404 }
        );
      }

      const newPasswordHash = await hashPassword(passwordValidation.data);

      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 },
        },
      });

      await createAuditLog({
        userId: user.id,
        action: 'PASSWORD_RESET_SUCCESS',
        details: { phone: user.phone, method: 'PHONE_OTP' },
        ipAddress: ip,
      });

      return NextResponse.json(
        {
          success: true,
          message: 'Your password has been successfully reset. You can now sign in.',
        },
        { status: 200 }
      );
    }

    // Mode 2: Email Token Reset
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) {
      return NextResponse.json({ error: 'Reset token is required.' }, { status: 400 });
    }

    const hashedToken = hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        resetPasswordToken: hashedToken,
        resetPasswordExpiry: {
          gt: new Date(),
        },
      },
    });

    if (!user) {
      return NextResponse.json(
        { error: 'Invalid or expired password reset token. Please request a new link.' },
        { status: 400 }
      );
    }

    const newPasswordHash = await hashPassword(passwordValidation.data);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newPasswordHash,
        resetPasswordToken: null,
        resetPasswordExpiry: null,
        tokenVersion: { increment: 1 },
      },
    });

    await createAuditLog({
      userId: user.id,
      action: 'PASSWORD_RESET_SUCCESS',
      details: { email: user.email, method: 'EMAIL_LINK' },
      ipAddress: ip,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Your password has been successfully reset. You can now log in.',
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[Reset Password Error]:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred while resetting password.' },
      { status: 500 }
    );
  }
}
