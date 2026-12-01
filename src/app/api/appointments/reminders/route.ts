import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { getPHTDayRange } from '@/lib/date-utils';
import { sendQueueNotification } from '@/lib/notifications';
import { getDisplayReferenceNumber } from '@/lib/constants';
import { expireStaleAppointments } from '@/lib/schedule';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return POST(req);
}

export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.get('authorization');
    const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    const session = await getSession();
    const isStaffOrAdmin =
      session && (session.role === 'STAFF' || session.role === 'CASHIER' || session.role === 'ADMIN');

    if (!isCronAuthorized && !isStaffOrAdmin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    // Sweep and expire any leftover active appointments from prior PHT days
    await expireStaleAppointments();

    // Find CONFIRMED appointments for today and tomorrow (PHT) that haven't received a reminder
    const { startOfDay } = getPHTDayRange(new Date());
    const tomorrow = new Date(startOfDay.getTime() + 48 * 60 * 60 * 1000);

    const upcoming = await prisma.appointment.findMany({
      where: {
        status: 'CONFIRMED',
        reminderSent: false,
        appointmentDate: {
          gte: startOfDay,
          lt: tomorrow,
        },
      },
      include: {
        user: true,
      },
    });

    let sentCount = 0;
    for (const appt of upcoming) {
      await sendQueueNotification({
        to: appt.user.email,
        recipientName: `${appt.user.firstName} ${appt.user.lastName}`,
        userId: appt.userId,
        appointmentId: appt.id,
        type: 'APPOINTMENT_REMINDER',
        details: {
          referenceNumber: getDisplayReferenceNumber(appt),
          purpose: appt.purpose,
          appointmentDate: new Date(appt.appointmentDate).toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          timeSlot: appt.timeSlot,
        },
      });

      await prisma.appointment.update({
        where: { id: appt.id },
        data: { reminderSent: true },
      });
      sentCount++;
    }

    return NextResponse.json({
      success: true,
      sentCount,
      message: `Dispatched ${sentCount} upcoming appointment reminder(s).`,
    });
  } catch (error) {
    console.error('Send reminders error:', error);
    return NextResponse.json({ error: 'Failed to dispatch reminders' }, { status: 500 });
  }
}

