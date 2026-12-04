import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { verifyPassword, signUserToken, SESSION_COOKIE_OPTIONS } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { checkRateLimit, checkDistributedRateLimit } from '@/lib/rate-limit';
import { normalizePhPhone, verifyPhoneOtp } from '@/lib/sms';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    const ipRateLimit = checkRateLimit(`login-ip:${ip}`, { limit: 25, windowSeconds: 60 });
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many login attempts from this network. Please try again in ${ipRateLimit.retryAfterSeconds} seconds.`,
          retryAfter: ipRateLimit.retryAfterSeconds,
        },
        { status: 429, headers: { 'Retry-After': String(ipRateLimit.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Mode 1: Passwordless Phone OTP Login (for Parents / Phone-registered accounts)
    if (body.mode === 'OTP') {
      const rawPhone = typeof body.phone === 'string' ? body.phone : '';
      const rawOtp = typeof body.otp === 'string' ? body.otp : '';

      const normalizedPhone = normalizePhPhone(rawPhone);
      if (!normalizedPhone) {
        return NextResponse.json(
          { error: 'Please enter a valid Philippine mobile number (09XXXXXXXXX).' },
          { status: 400 }
        );
      }

      const accountRateLimit = await checkDistributedRateLimit(`auth-otp:${normalizedPhone}:${ip}`, {
        limit: 5,
        windowSeconds: 60,
      });
      if (!accountRateLimit.allowed) {
        return NextResponse.json(
          {
            error: `Too many login attempts. Please wait ${accountRateLimit.retryAfterSeconds} seconds before trying again.`,
          },
          { status: 429, headers: { 'Retry-After': String(accountRateLimit.retryAfterSeconds) } }
        );
      }

      const otpCheck = await verifyPhoneOtp(normalizedPhone, rawOtp, 'LOGIN');
      if (!otpCheck.valid) {
        return NextResponse.json(
          { error: otpCheck.error || 'Invalid OTP code.' },
          { status: 401 }
        );
      }

      const user = await prisma.user.findUnique({
        where: { phone: normalizedPhone },
      });

      if (!user) {
        return NextResponse.json({ error: 'No account found for this mobile number.' }, { status: 404 });
      }

      const token = signUserToken(user);

      await createAuditLog({
        userId: user.id,
        action: 'USER_LOGIN',
        details: { phone: user.phone, role: user.role, method: 'PHONE_OTP' },
        ipAddress: ip,
      });

      const response = NextResponse.json({
        success: true,
        user: {
          id: user.id,
          email: user.email,
          phone: user.phone,
          phoneVerified: user.phoneVerified,
          role: user.role,
          firstName: user.firstName,
          lastName: user.lastName,
          studentId: user.studentId,
        },
      });

      response.cookies.set(
        SESSION_COOKIE_OPTIONS.name,
        token,
        SESSION_COOKIE_OPTIONS.options
      );
      return response;
    }

    // Mode 2: Password Login (Email OR Philippine Mobile Number + Password)
    const identifier = String(body.identifier || body.email || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return NextResponse.json(
        { error: 'Please enter your email or mobile number and password.' },
        { status: 400 }
      );
    }

    const normalizedPhone = normalizePhPhone(identifier);
    const normalizedKey = normalizedPhone || identifier.toLowerCase();

    const accountRateLimit = await checkDistributedRateLimit(`auth:${normalizedKey}:${ip}`, {
      limit: 5,
      windowSeconds: 60,
    });
    if (!accountRateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts for this account. Please wait ${accountRateLimit.retryAfterSeconds} seconds before trying again.`,
          retryAfter: accountRateLimit.retryAfterSeconds,
        },
        { status: 429, headers: { 'Retry-After': String(accountRateLimit.retryAfterSeconds) } }
      );
    }

    const user = normalizedPhone
      ? await prisma.user.findUnique({ where: { phone: normalizedPhone } })
      : await prisma.user.findUnique({ where: { email: normalizedKey } });

    if (!user) {
      await createAuditLog({
        action: 'LOGIN_FAILED',
        details: { key: `auth:${normalizedKey}`, identifier: normalizedKey, reason: 'USER_NOT_FOUND' },
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    const isMatch = await verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      await createAuditLog({
        userId: user.id,
        action: 'LOGIN_FAILED',
        details: { key: `auth:${normalizedKey}`, identifier: normalizedKey, reason: 'INVALID_CREDENTIALS' },
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    const token = signUserToken(user);

    await createAuditLog({
      userId: user.id,
      action: 'USER_LOGIN',
      details: { email: user.email, phone: user.phone, role: user.role, method: 'PASSWORD' },
      ipAddress: ip,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        phoneVerified: user.phoneVerified,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
        studentId: user.studentId,
      },
    });

    response.cookies.set(
      SESSION_COOKIE_OPTIONS.name,
      token,
      SESSION_COOKIE_OPTIONS.options
    );

    return response;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'An error occurred during login' },
      { status: 500 }
    );
  }
}
