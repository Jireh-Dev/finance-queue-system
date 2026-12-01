import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { generateCSPRNGToken } from '@/lib/security';
import { createAuditLog } from '@/lib/audit';
import { createAppointmentSchema, formatZodError } from '@/lib/validations';
import { broadcastQueueUpdate } from '@/lib/events';
import { sendQueueNotification } from '@/lib/notifications';
import { MAX_SLOT_CAPACITY, getDisplayReferenceNumber } from '@/lib/constants';
import { getPHTDayRange, getPHTSlotWindow } from '@/lib/date-utils';
import { getDateSlotAvailability, formatPHTDateKey } from '@/lib/schedule';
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

    // Automatically mark past-due CONFIRMED appointments as EXPIRED
    await prisma.appointment
      .updateMany({
        where: {
          status: 'CONFIRMED',
          expiresAt: { lt: new Date() },
        },
        data: { status: 'EXPIRED' },
      })
      .catch((err) => console.warn('Auto-expire check failed:', err));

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
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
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

    return NextResponse.json({ appointments });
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
    const { startOfDay: startOfToday } = getPHTDayRange();
    if (apptDate < startOfToday) {
      return NextResponse.json(
        { error: 'Cannot book appointments for past dates' },
        { status: 400 }
      );
    }

    // Dynamic Schedule & Capacity Check
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)
      ? appointmentDate
      : formatPHTDateKey(apptDate);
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
    if (slotInfo?.isClosed) {
      return NextResponse.json(
        { error: `The time slot "${timeSlot}" is currently closed/unavailable.` },
        { status: 400 }
      );
    }

    const effectiveCapacity = slotInfo?.maxCapacity ?? MAX_SLOT_CAPACITY;
    const { startOfDay: targetStartOfDay, endOfDay: targetEndOfDay } = getPHTDayRange(apptDate);

    const existingCount = await prisma.appointment.count({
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
      return NextResponse.json(
        {
          error: `The time slot "${timeSlot}" is already fully booked (${effectiveCapacity}/${effectiveCapacity}). Please choose another slot.`,
        },
        { status: 409 }
      );
    }

    // Generate secure CSPRNG token and unique Reference Number
    const qrToken = generateCSPRNGToken();
    const referenceNumber = `UA-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const slotWindow = getPHTSlotWindow(apptDate, timeSlot);
    const appointmentEnd =
      slotWindow?.endTime ||
      new Date(apptDate.getFullYear(), apptDate.getMonth(), apptDate.getDate(), 23, 59, 59, 999);
    const expiresAt = appointmentEnd;

    const appointment = await prisma.appointment.create({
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
        appointmentDate: new Date(appointment.appointmentDate).toLocaleDateString(),
        timeSlot: appointment.timeSlot,
        token: appointment.qrToken,
      },
    }).catch((err) => console.error('Notification error:', err));

    return NextResponse.json({ success: true, appointment }, { status: 201 });
  } catch (error) {
    console.error('Create appointment error:', error);
    return NextResponse.json(
      { error: 'Failed to create appointment' },
      { status: 500 }
    );
  }
}
