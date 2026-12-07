import { NextRequest, NextResponse } from 'next/server';
import prisma, { getSafeErrorDetails } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { generateCSPRNGToken } from '@/lib/security';
import { createAuditLog } from '@/lib/audit';
import { createAppointmentSchema, formatZodError } from '@/lib/validations';
import { broadcastQueueUpdate } from '@/lib/events';
import { sendQueueNotification } from '@/lib/notifications';
import { MAX_SLOT_CAPACITY, getDisplayReferenceNumber } from '@/lib/constants';
import { getPHTDateKey, getPHTDayRange, getPHTSlotWindow, getTodayPHTDateString, isPHTSlotPast } from '@/lib/date-utils';
import { getDateSlotAvailability, expireStaleAppointments } from '@/lib/schedule';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const date = searchParams.get('date');
    const query = searchParams.get('q');

    // Automatically mark stale past-day & past-due appointments as EXPIRED
    await expireStaleAppointments();

    const where: any = {};

    // Role-based scoping
    if (session.role === 'STUDENT' || session.role === 'PARENT') {
      where.userId = session.id;
    }

    if (status && status !== 'ALL') {
      where.status = status;
    }

    if (date) {
      const targetDate = new Date(date);
      if (!isNaN(targetDate.getTime())) {
        const { startOfDay, endOfDay } = getPHTDayRange(targetDate);
        where.appointmentDate = {
          gte: startOfDay,
          lt: endOfDay,
        };
      }
    }

    if (query) {
      where.OR = [
        { referenceNumber: { contains: query, mode: 'insensitive' } },
        { id: { contains: query, mode: 'insensitive' } },
        { purpose: { contains: query, mode: 'insensitive' } },
        { user: { firstName: { contains: query, mode: 'insensitive' } } },
        { user: { lastName: { contains: query, mode: 'insensitive' } } },
        { user: { studentId: { contains: query, mode: 'insensitive' } } },
      ];
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            email: session.role === 'ADMIN' || session.role === 'STUDENT' || session.role === 'PARENT',
            firstName: true,
            lastName: true,
            phone: session.role === 'ADMIN' || session.role === 'STUDENT' || session.role === 'PARENT',
            studentId: true,
            role: true,
          },
        },
      },
      orderBy: [
        { appointmentDate: 'desc' },
        { timeSlot: 'asc' },
      ],
    });

    // Sanitize raw qrToken for STAFF / KIOSK bulk reads so only owner or ADMIN sees it
    const sanitizedAppointments =
      session.role === 'STAFF' || session.role === 'CASHIER' || session.role === 'KIOSK'
        ? appointments.map(({ qrToken: _qr, ...rest }) => rest)
        : appointments;

    return NextResponse.json({ appointments: sanitizedAppointments });
  } catch (error) {
    console.error('Fetch appointments error:', error);
    return NextResponse.json({ error: 'Failed to fetch appointments' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Zod Validation
    const validation = createAppointmentSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(formatZodError(validation.error), { status: 400 });
    }

    const { purpose, purposes, customPurpose, appointmentDate, timeSlot, remarks } = validation.data;

    // Format single or multiple selected purposes (including custom "Others") as a comma-separated string
    const formattedPurpose =
      purposes && purposes.length > 0
        ? purposes
            .map((item) => (item === 'Others' ? customPurpose?.trim() || '' : item.trim()))
            .filter(Boolean)
            .join(', ')
        : purpose!;

    const apptDate = new Date(appointmentDate);
    const dateKey = getPHTDateKey(appointmentDate);
    if (dateKey < getTodayPHTDateString()) {
      return NextResponse.json(
        { error: 'Cannot book appointments for past dates' },
        { status: 400 }
      );
    }

    // Dynamic Schedule & Capacity Check
    const availability = await getDateSlotAvailability(dateKey);

    if (availability.isDateClosed) {
      return NextResponse.json(
        {
          error: availability.closedReason
            ? `The Finance Office is closed on this date (${availability.closedReason}).`
            : 'The Finance Office is closed on the selected date. Please choose another date.',
        },
        { status: 400 }
      );
    }

    const slotInfo = availability.slots.find((s) => s.slot === timeSlot);
    if (!slotInfo) {
      return NextResponse.json(
        { error: `Invalid or inactive time slot "${timeSlot}". Please select an active slot.` },
        { status: 400 }
      );
    }

    if (slotInfo.isClosed) {
      return NextResponse.json(
        { error: `The time slot "${timeSlot}" is currently closed/unavailable.` },
        { status: 400 }
      );
    }

    if (slotInfo.isPast) {
      return NextResponse.json(
        { error: `The time slot "${timeSlot}" has already passed for this date.` },
        { status: 400 }
      );
    }

    if (slotInfo.isFull) {
      return NextResponse.json(
        {
          error: `The time slot is already fully booked (${slotInfo.maxCapacity}/${slotInfo.maxCapacity}). Please choose another slot.`,
        },
        { status: 409 }
      );
    }

    // Reject booking for a slot whose start time has already passed in PHT
    const slotWindow = getPHTSlotWindow(dateKey, timeSlot);
    if (isPHTSlotPast(dateKey, timeSlot)) {
      return NextResponse.json(
        { error: `The time slot "${timeSlot}" has already passed for this date.` },
        { status: 400 }
      );
    }

    // Enforce per-user active appointment limit (max 2 active appointments for Student/Parent)
    if (session.role === 'STUDENT' || session.role === 'PARENT') {
      const activeUserAppts = await prisma.appointment.count({
        where: {
          userId: session.id,
          status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'SERVING'] },
        },
      });
      if (activeUserAppts >= 2) {
        return NextResponse.json(
          {
            error:
              'You already have 2 active appointments. Please complete or cancel an existing appointment before booking another.',
          },
          { status: 409 }
        );
      }
    }

    const effectiveCapacity = slotInfo.maxCapacity ?? MAX_SLOT_CAPACITY;
    const { startOfDay: targetStartOfDay, endOfDay: targetEndOfDay } = getPHTDayRange(dateKey);

    // Generate secure CSPRNG token and unique Reference Number
    const qrToken = generateCSPRNGToken();
    const referenceNumber = `UA-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const appointmentEnd =
      slotWindow?.endTime ||
      new Date(apptDate.getFullYear(), apptDate.getMonth(), apptDate.getDate(), 23, 59, 59, 999);
    const expiresAt = appointmentEnd;

    // Atomic capacity check and appointment creation inside Serializable transaction
    const appointment = await prisma.$transaction(
      async (tx) => {
        const existingCount = await tx.appointment.count({
          where: {
            appointmentDate: {
              gte: targetStartOfDay,
              lt: targetEndOfDay,
            },
            timeSlot,
            status: {
              notIn: ['CANCELLED', 'EXPIRED'],
            },
          },
        });

        if (existingCount >= effectiveCapacity) {
          throw new Error(`SLOT_FULL:${effectiveCapacity}`);
        }

        return await tx.appointment.create({
          data: {
            referenceNumber,
            userId: session.id,
            purpose: formattedPurpose,
            appointmentDate: apptDate,
            timeSlot,
            status: 'CONFIRMED',
            qrToken,
            isUsed: false,
            expiresAt,
            remarks: remarks || null,
          },
          include: {
            user: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                phone: true,
                studentId: true,
                role: true,
              },
            },
          },
        });
      },
      { maxWait: 5000, timeout: 10000, isolationLevel: 'Serializable' }
    );

    // Record audit logs
    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    await createAuditLog({
      userId: session.id,
      action: 'APPOINTMENT_CREATED',
      details: {
        appointmentId: appointment.id,
        purpose: appointment.purpose,
        date: appointment.appointmentDate,
        timeSlot: appointment.timeSlot,
      },
      ipAddress,
    });

    await createAuditLog({
      userId: session.id,
      action: 'QR_GENERATED',
      details: {
        appointmentId: appointment.id,
        tokenPrefix: qrToken.substring(0, 8) + '...',
      },
      ipAddress,
    });

    // Broadcast real-time queue update
    broadcastQueueUpdate({
      action: 'APPOINTMENT_CREATED',
      appointmentId: appointment.id,
    });

    // Dispatch confirmation email/alert asynchronously
    sendQueueNotification({
      to: appointment.user.email,
      recipientName: `${appointment.user.firstName} ${appointment.user.lastName}`,
      userId: appointment.userId,
      appointmentId: appointment.id,
      type: 'BOOKING_CONFIRMATION',
      details: {
        referenceNumber: getDisplayReferenceNumber(appointment),
        purpose: appointment.purpose,
        appointmentDate: new Date(appointment.appointmentDate).toLocaleDateString('en-US', {
          timeZone: 'Asia/Manila',
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        timeSlot: appointment.timeSlot,
        token: appointment.qrToken,
      },
    }).catch((err) => console.error('Notification error:', err));

    return NextResponse.json({ success: true, appointment }, { status: 201 });
  } catch (error: any) {
    if (error?.message?.startsWith('SLOT_FULL:')) {
      const cap = error.message.split(':')[1];
      return NextResponse.json(
        {
          error: `The time slot is already fully booked (${cap}/${cap}). Please choose another slot.`,
        },
        { status: 409 }
      );
    }
    if (error?.code === 'P2034') {
      return NextResponse.json(
        { error: 'The selected slot was updated concurrently. Please try booking again.' },
        { status: 409 }
      );
    }
    if (error?.code === 'P2003') {
      return NextResponse.json(
        { error: 'Your user session is no longer valid. Please sign out and log in again.' },
        { status: 401 }
      );
    }
    const safeErr = getSafeErrorDetails(error);
    console.error('[Create Appointment Error]:', safeErr);
    return NextResponse.json(
      {
        error: 'Failed to create appointment',
        code: safeErr.code,
        details: safeErr.details,
      },
      { status: 500 }
    );
  }
}
