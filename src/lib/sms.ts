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

/**
 * Normalizes Philippine mobile numbers to international E.164 format (+639XXXXXXXXX).
 * Accepts 09XXXXXXXXX, +639XXXXXXXXX, 639XXXXXXXXX, or 9XXXXXXXXX (with optional spaces/dashes).
 * Returns null if invalid.
 */
export function toE164PhPhone(input: string): string | null {
  const local = normalizePhPhone(input);
  if (!local) return null;
  return `+63${local.slice(1)}`;
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export async function sendSmsOtp(
  phone: string,
  code: string,
  _purpose?: OtpPurpose
): Promise<{ sent: true }> {
  const apiKey = process.env.TEXTBEE_API_KEY?.trim();
  const deviceId = process.env.TEXTBEE_DEVICE_ID?.trim();

  if (!apiKey || !deviceId) {
    throw new Error('SMS gateway is not configured (missing TEXTBEE_API_KEY or TEXTBEE_DEVICE_ID).');
  }

  const recipient = toE164PhPhone(phone);
  if (!recipient) {
    throw new Error('Invalid Philippine mobile number for SMS delivery.');
  }

  const message = `Your UA Finance Portal verification code is ${code}. Valid for 5 minutes.`;

  const res = await fetch(
    `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(deviceId)}/send-sms`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        recipients: [recipient],
        message,
        simSlotIndex: 0,
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('[TextBee SMS Error]:', res.status, text);
    throw new Error(
      `Failed to send SMS via TextBee (HTTP ${res.status})${text ? `: ${text}` : ''}`
    );
  }

  return { sent: true };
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

