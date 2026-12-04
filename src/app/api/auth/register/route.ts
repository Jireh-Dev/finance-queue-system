import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { hashPassword, signUserToken, SESSION_COOKIE_OPTIONS } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { registerSchema, formatZodError } from '@/lib/validations';
import { checkRateLimit } from '@/lib/rate-limit';
import { normalizePhPhone, verifyPhoneOtp } from '@/lib/sms';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    const rateLimit = checkRateLimit(`register:${ip}`, { limit: 5, windowSeconds: 60 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Registration limit reached. Please wait ${rateLimit.retryAfterSeconds} seconds before creating another account.`,
          retryAfter: rateLimit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = registerSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(formatZodError(validation.error), { status: 400 });
    }

    const {
      email: rawEmail,
      password,
      role: requestedRole,
      registrationMethod,
      firstName,
      lastName,
      phone: rawPhone,
      otp,
      studentId,
    } = validation.data;

    // Restrict public registration to STUDENT & PARENT
    const rawRole = (body?.role || '').toString().trim().toUpperCase();
    if (['ADMIN', 'STAFF', 'CASHIER', 'KIOSK'].includes(rawRole) || ['ADMIN', 'STAFF', 'KIOSK'].includes(requestedRole as string)) {
      return NextResponse.json(
        { error: 'Unauthorized role registration. System roles must be seeded.' },
        { status: 403 }
      );
    }

    const role = requestedRole === 'PARENT' ? 'PARENT' : 'STUDENT';
    const cleanStudentId = studentId?.trim() || null;

    if (role === 'STUDENT' && !cleanStudentId) {
      return NextResponse.json(
        { error: 'Student ID Number is required for student accounts.' },
        { status: 400 }
      );
    }

    const finalEmail: string | null = rawEmail ? rawEmail.trim().toLowerCase() : null;
    let finalPhone: string | null = null;
    let phoneVerified = false;

    if (registrationMethod === 'PHONE') {
      if (role !== 'PARENT') {
        return NextResponse.json(
          { error: 'Phone OTP registration is available for Parent / Guardian accounts.' },
          { status: 400 }
        );
      }
      if (!rawPhone || !otp) {
        return NextResponse.json(
          { error: 'Mobile number and 6-digit OTP code are required.' },
          { status: 400 }
        );
      }

      const otpCheck = await verifyPhoneOtp(rawPhone, otp, 'REGISTER');
      if (!otpCheck.valid || !otpCheck.phone) {
        return NextResponse.json(
          { error: otpCheck.error || 'Invalid OTP code.' },
          { status: 400 }
        );
      }

      finalPhone = otpCheck.phone;
      phoneVerified = true;
    } else {
      if (!finalEmail) {
        return NextResponse.json(
          { error: 'Please provide a valid institutional or personal email address.' },
          { status: 400 }
        );
      }
      if (rawPhone && rawPhone.trim()) {
        const normalized = normalizePhPhone(rawPhone);
        if (!normalized) {
          return NextResponse.json(
            { error: 'Please enter a valid Philippine mobile number (09XXXXXXXXX).' },
            { status: 400 }
          );
        }
        finalPhone = normalized;
      }
    }

    if (finalEmail) {
      const existingEmail = await prisma.user.findUnique({ where: { email: finalEmail } });
      if (existingEmail) {
        return NextResponse.json(
          { error: 'An account with this email already exists' },
          { status: 409 }
        );
      }
    }

    if (finalPhone) {
      const existingPhone = await prisma.user.findUnique({ where: { phone: finalPhone } });
      if (existingPhone) {
        return NextResponse.json(
          { error: 'An account with this mobile number already exists' },
          { status: 409 }
        );
      }
    }

    const passwordHash = await hashPassword(password);

    const user = await prisma.user.create({
      data: {
        email: finalEmail,
        passwordHash,
        role,
        firstName,
        lastName,
        phone: finalPhone,
        phoneVerified,
        studentId: cleanStudentId,
      },
    });

    const token = signUserToken(user);

    await createAuditLog({
      userId: user.id,
      action: 'USER_REGISTERED',
      details: {
        email: user.email,
        phone: user.phone,
        phoneVerified: user.phoneVerified,
        role: user.role,
        name: `${user.firstName} ${user.lastName}`,
      },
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
        phoneVerified: user.phoneVerified,
      },
    });

    response.cookies.set(
      SESSION_COOKIE_OPTIONS.name,
      token,
      SESSION_COOKIE_OPTIONS.options
    );

    return response;
  } catch (error) {
    console.error('Registration error:', error);
    return NextResponse.json(
      { error: 'Failed to create user account' },
      { status: 500 }
    );
  }
}
