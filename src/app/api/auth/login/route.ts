import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { verifyPassword, signUserToken, SESSION_COOKIE_OPTIONS } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { loginSchema, formatZodError } from '@/lib/validations';
import { checkRateLimit, checkDistributedRateLimit } from '@/lib/rate-limit';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    // Rate Limiting: higher IP threshold (25/min) for shared campus Wi-Fi/NAT, plus strict per-email+IP lockout
    const ipRateLimit = checkRateLimit(`login-ip:${ip}`, { limit: 25, windowSeconds: 60 });
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many login attempts from this network. Please try again in ${ipRateLimit.retryAfterSeconds} seconds.`,
          retryAfter: ipRateLimit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(ipRateLimit.retryAfterSeconds),
          },
        }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Zod Schema Validation
    const validation = loginSchema.safeParse(body);
    if (!validation.success) {
      const formatted = formatZodError(validation.error);
      return NextResponse.json(formatted, { status: 400 });
    }

    const { email, password } = validation.data;
    const normalizedEmail = email.toLowerCase().trim();

    // Distributed Rate-Limiting per targeted account + IP
    const accountRateLimit = await checkDistributedRateLimit(`auth:${normalizedEmail}:${ip}`, {
      limit: 5,
      windowSeconds: 60,
    });
    if (!accountRateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts for this account. Please wait ${accountRateLimit.retryAfterSeconds} seconds before trying again.`,
          retryAfter: accountRateLimit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(accountRateLimit.retryAfterSeconds),
          },
        }
      );
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      await createAuditLog({
        action: 'LOGIN_FAILED',
        details: { key: `auth:${normalizedEmail}`, email: normalizedEmail, reason: 'USER_NOT_FOUND' },
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const isMatch = await verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      await createAuditLog({
        userId: user.id,
        action: 'LOGIN_FAILED',
        details: { key: `auth:${normalizedEmail}`, email: normalizedEmail, reason: 'INVALID_CREDENTIALS' },
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const token = signUserToken(user);

    await createAuditLog({
      userId: user.id,
      action: 'USER_LOGIN',
      details: { email: user.email, role: user.role },
      ipAddress: ip,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
        studentId: user.studentId,
        phone: user.phone,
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
      { error: 'An unexpected error occurred during login' },
      { status: 500 }
    );
  }
}
