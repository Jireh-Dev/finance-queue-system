import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { broadcastQueueUpdate } from '@/lib/events';
import { getPHTDayRange } from '@/lib/date-utils';
import { SAFE_USER_SELECT } from '@/lib/constants';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || (session.role !== 'STAFF' && session.role !== 'CASHIER' && session.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q')?.trim() || '';

    if (!query || query.length < 2) {
      return NextResponse.json({ results: [] });
    }

    const { startOfDay, endOfDay } = getPHTDayRange();

    // Search appointments for today or active appointments matching Student ID or Full Name
    const appointments = await prisma.appointment.findMany({
      where: {
        appointmentDate: {
          gte: startOfDay,
          lt: endOfDay,
        },
        OR: [
          { referenceNumber: { contains: query, mode: 'insensitive' } },
          { user: { studentId: { contains: query, mode: 'insensitive' } } },
          { user: { firstName: { contains: query, mode: 'insensitive' } } },
          { user: { lastName: { contains: query, mode: 'insensitive' } } },
          { user: { email: { contains: query, mode: 'insensitive' } } },
          { qrToken: { startsWith: query } },
        ],
      },
      include: {
        user: {
          select: SAFE_USER_SELECT,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    return NextResponse.json({ results: appointments });
  } catch (error) {
    console.error('[Manual Search Error]:', error);
    return NextResponse.json({ error: 'Failed to search student appointments' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || (session.role !== 'STAFF' && session.role !== 'CASHIER' && session.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body || !body.appointmentId) {
      return NextResponse.json({ error: 'Appointment ID is required' }, { status: 400 });
    }

    const { appointmentId, reason, counterName } = body;
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { user: { select: SAFE_USER_SELECT } },
    });

    if (!appointment) {
      return NextResponse.json({ error: 'Appointment not found' }, { status: 404 });
    }

    if (appointment.status !== 'CONFIRMED') {
      return NextResponse.json(
        { error: `Cannot manually check in appointment in '${appointment.status}' state.` },
        { status: 400 }
      );
    }

    const { startOfDay, endOfDay } = getPHTDayRange();

    let updated: any = null;
    let nextQueueNumber = 101;

    for (let attempt = 0; attempt < 5; attempt++) {
      const highestToday = await prisma.appointment.findFirst({
        where: {
          OR: [
            { appointmentDate: { gte: startOfDay, lt: endOfDay } },
            { checkInTime: { gte: startOfDay, lt: endOfDay } },
          ],
          queueNumber: { not: null },
        },
        orderBy: { queueNumber: 'desc' },
        select: { queueNumber: true },
      });

      const nextNum = (highestToday?.queueNumber ?? 100) + 1;
      const checkInNow = new Date();

      const claimed = await prisma.appointment.updateMany({
        where: {
          id: appointment.id,
          status: 'CONFIRMED',
        },
        data: {
          status: 'CHECKED_IN',
          isUsed: true,
          usedAt: checkInNow,
          queueNumber: nextNum,
          checkInTime: checkInNow,
          counterName: counterName || 'Window 1 - Cashier',
          remarks: reason
            ? `${appointment.remarks ? appointment.remarks + ' | ' : ''}Manual check-in override: ${reason}`
            : appointment.remarks,
        },
      });

      if (claimed.count === 1) {
        nextQueueNumber = nextNum;
        updated = await prisma.appointment.findUnique({
          where: { id: appointment.id },
          include: { user: { select: SAFE_USER_SELECT } },
        });
        break;
      }

      const fresh = await prisma.appointment.findUnique({
        where: { id: appointment.id },
        select: { status: true },
      });
      if (!fresh || fresh.status !== 'CONFIRMED') {
        return NextResponse.json(
          { error: `Appointment is already in '${fresh?.status || 'UNKNOWN'}' state.` },
          { status: 409 }
        );
      }
    }

    if (!updated) {
      return NextResponse.json(
        { error: 'Manual check-in conflicted with another update. Please try again.' },
        { status: 409 }
      );
    }

    await createAuditLog({
      userId: session.id,
      action: 'MANUAL_CHECKIN_OVERRIDE',
      details: {
        appointmentId: updated.id,
        studentId: updated.user.studentId,
        studentName: `${updated.user.firstName} ${updated.user.lastName}`,
        queueNumber: nextQueueNumber,
        staffId: session.id,
        reason: reason || 'Phone unreadable / dead battery',
        counterName,
        timestamp: new Date().toISOString(),
      },
      ipAddress: ip,
    });

    broadcastQueueUpdate({
      action: 'QUEUE_CHECKED_IN',
      appointmentId: updated.id,
      queueNumber: nextQueueNumber,
    });

    return NextResponse.json({
      success: true,
      message: `Manual check-in confirmed! Assigned Queue #${nextQueueNumber}.`,
      appointment: updated,
    });
  } catch (error) {
    console.error('[Manual Override Error]:', error);
    return NextResponse.json({ error: 'Failed to process manual check-in' }, { status: 500 });
  }
}

