import crypto from 'crypto';
import prisma from '@/lib/db';
import { hashToken } from '@/lib/security';

export type OtpPurpose = 'REGISTER' | 'LOGIN' | 'RESET_PASSWORD';

/**
 * Normalizes Philippine mobile numbers to 09XXXXXXXXX format.
 * Accepts 09XXXXXXXXX, +639XXXXXXXXX, 639XXXXXXXXX, or 9XXXXXXXXX (with optional spaces/dashes).
 * Returns null if invalid.
 */
export function normalizePhPhone(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const digits = input.replace(/[\s\-()]/g, '');

  if (/^09\d{9}$/.test(digits)) {
    return digits;
  }
  if (/^\+639\d{9}$/.test(digits)) {
    return '0' + digits.slice(3);
  }
  if (/^639\d{9}$/.test(digits)) {
    return '0' + digits.slice(2);
  }
  if (/^9\d{9}$/.test(digits)) {
    return '0' + digits;
  }
  return null;
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export async function sendSmsOtp(
  phone: string,
  code: string,
  purpose: OtpPurpose
): Promise<{ sent: boolean; demoCode?: string; error?: string }> {
  const purposeLabel =
    purpose === 'REGISTER'
      ? 'account registration'
      : purpose === 'LOGIN'
      ? 'portal sign-in'
      : 'password reset';

  const message = `[UA Finance] Your 6-digit OTP for ${purposeLabel} is ${code}. Valid for 5 minutes. Do not share this code.`;

  const apiKey = process.env.SEMAPHORE_API_KEY;
  if (apiKey) {
    try {
      const params = new URLSearchParams({
        apikey: apiKey,
        number: phone,
        message,
        sendername: process.env.SEMAPHORE_SENDER_NAME || 'UAFinance',
      });

      const res = await fetch('https://api.semaphore.co/api/v4/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      if (!res.ok) {
        const text = await res.text();
        console.error('[Semaphore SMS Error]:', res.status, text);
        return { sent: false, error: 'Failed to send SMS via Semaphore' };
      }

      return { sent: true };
    } catch (err) {
      console.error('[Semaphore SMS Exception]:', err);
      return { sent: false, error: 'SMS gateway request failed' };
    }
  }

  // Demo / Presentation Mode when SEMAPHORE_API_KEY is not configured
  console.log(`[Demo SMS OTP] To: ${phone} | Purpose: ${purpose} | Code: ${code}`);
  return { sent: true, demoCode: code };
}

/**
 * Verifies a 6-digit OTP for a normalized phone number and purpose.
 * Enforces 5-minute expiry and max 5 attempts; consumes the OTP upon success.
 */
export async function verifyPhoneOtp(
  rawPhone: string,
  rawOtp: string,
  purpose: OtpPurpose
): Promise<{ valid: boolean; phone?: string; error?: string }> {
  const phone = normalizePhPhone(rawPhone);
  if (!phone) {
    return { valid: false, error: 'Please enter a valid Philippine mobile number (09XXXXXXXXX).' };
  }

  const otp = (rawOtp || '').trim();
  if (!/^\d{6}$/.test(otp)) {
    return { valid: false, error: 'Please enter the 6-digit OTP code.' };
  }

  const record = await prisma.otpVerification.findFirst({
    where: {
      phone,
      purpose,
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!record) {
    return { valid: false, error: 'No active OTP found. Please request a new code.' };
  }

  if (record.expiresAt < new Date()) {
    await prisma.otpVerification.delete({ where: { id: record.id } }).catch(() => {});
    return { valid: false, error: 'OTP has expired. Please request a new 6-digit code.' };
  }

  if (record.attempts >= 5) {
    return {
      valid: false,
      error: 'Maximum verification attempts reached. Please request a new OTP code.',
    };
  }

  const incomingHash = hashToken(otp);
  if (incomingHash !== record.codeHash) {
    await prisma.otpVerification.update({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
    });
    const remaining = Math.max(0, 4 - record.attempts);
    return {
      valid: false,
      error:
        remaining > 0
          ? `Invalid OTP code. ${remaining} attempt(s) remaining.`
          : 'Invalid OTP code. Maximum attempts reached; please request a new code.',
    };
  }

  // Consume OTP on success
  await prisma.otpVerification.deleteMany({
    where: { phone, purpose },
  });

  return { valid: true, phone };
}

