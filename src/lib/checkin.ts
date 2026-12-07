import prisma, { getSafeErrorDetails } from '@/lib/db';
import { createAuditLog } from '@/lib/audit';
import { broadcastQueueUpdate } from '@/lib/events';
import { getPHTDayRange, getPHTSlotWindow } from '@/lib/date-utils';
import { UserSession } from '@/lib/types';

// Configurable arrival grace period before/after the scheduled time slot window
export const CHECKIN_GRACE_MINUTES = Number(process.env.CHECKIN_GRACE_MINUTES || '15');

export interface QrCheckInResult {
  ok: boolean;
  status: number;
  body: Record<string, any>;
}

export async function processQrCheckIn(params: {
  token: string;
  counterName: string;
  session: UserSession;
  ipAddress: string;
  source?: 'STAFF' | 'KIOSK';
}): Promise<QrCheckInResult> {
  const cleanToken = params.token.trim();
  const { counterName, session, ipAddress, source = 'STAFF' } = params;

  try {
    const appointment = await prisma.appointment.findUnique({
      where: { qrToken: cleanToken },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            studentId: true,
            role: true,
          },
        },
      },
    });

    if (!appointment) {
      await createAuditLog({
        userId: session.id,
        action: 'QR_INVALID',
        details: {
          source,
          reason: 'Token does not exist',
          tokenPrefix: cleanToken.substring(0, 10) + '...',
          staffId: session.id,
          counterName,
        },
        ipAddress,
      });

      return {
        ok: false,
        status: 404,
        body: {
          success: false,
          code: 'TOKEN_NOT_FOUND',
          error: 'Invalid QR Code: Token reference does not match any scheduled appointment.',
        },
      };
    }

    if (appointment.status === 'SERVING') {
      return {
        ok: true,
        status: 200,
        body: {
          success: true,
          code: 'ALREADY_SERVING',
          message: `Visitor is currently being served at ${appointment.counterName || 'Cashier Counter'}.`,
          appointment,
        },
      };
    }

    if (appointment.status === 'CHECKED_IN') {
      return {
        ok: true,
        status: 200,
        body: {
          success: true,
          code: 'ALREADY_CHECKED_IN',
          message: `Visitor is already checked in with Queue Number #${appointment.queueNumber}.`,
          appointment,
        },
      };
    }

    if (appointment.isUsed || appointment.status === 'COMPLETED') {
      await createAuditLog({
        userId: session.id,
        action: 'QR_INVALID',
        details: {
          source,
          reason: 'Token already used',
          appointmentId: appointment.id,
          studentId: appointment.user.studentId,
          usedAt: appointment.usedAt,
          staffId: session.id,
          counterName,
        },
        ipAddress,
      });

      return {
        ok: false,
        status: 409,
        body: {
          success: false,
          code: 'ALREADY_USED',
          error: `This ticket was already used on ${
            appointment.usedAt
              ? new Date(appointment.usedAt).toLocaleString()
              : 'a previous visit'
          }.`,
          appointment,
        },
      };
    }

    if (appointment.status === 'CANCELLED') {
      await createAuditLog({
        userId: session.id,
        action: 'QR_INVALID',
        details: {
          source,
          reason: 'Appointment cancelled',
          appointmentId: appointment.id,
          studentId: appointment.user.studentId,
          staffId: session.id,
          counterName,
        },
        ipAddress,
      });

      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          code: 'APPOINTMENT_CANCELLED',
          error: `This appointment was cancelled (${appointment.remarks || 'No reason provided'}).`,
          appointment,
        },
      };
    }

    if (appointment.status === 'EXPIRED' || appointment.status === 'MISSED') {
      await createAuditLog({
        userId: session.id,
        action: 'QR_INVALID',
        details: {
          source,
          reason: `Appointment ${appointment.status}`,
          appointmentId: appointment.id,
          studentId: appointment.user.studentId,
          staffId: session.id,
          counterName,
        },
        ipAddress,
      });

      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          code: 'APPOINTMENT_EXPIRED',
          error: `This appointment is marked as ${appointment.status}. Please book or reschedule a new slot.`,
          appointment,
        },
      };
    }

    // Strict PHT Time-Bound Validation with configurable grace period
    const now = new Date();
    const graceMs = CHECKIN_GRACE_MINUTES * 60 * 1000;
    const slotWindow = getPHTSlotWindow(appointment.appointmentDate, appointment.timeSlot);

    if (slotWindow) {
      const earliestAllowed = new Date(slotWindow.startTime.getTime() - graceMs);
      const latestAllowed = new Date(slotWindow.endTime.getTime() + graceMs);

      if (now < earliestAllowed) {
        await createAuditLog({
          userId: session.id,
          action: 'QR_INVALID',
          details: {
            source,
            reason: 'Scanned before time window',
            appointmentId: appointment.id,
            studentId: appointment.user.studentId,
            timeSlot: appointment.timeSlot,
            scheduledStart: slotWindow.startTime.toISOString(),
            scanTime: now.toISOString(),
            counterName,
          },
          ipAddress,
        });

        return {
          ok: false,
          status: 400,
          body: {
            success: false,
            code: 'TOO_EARLY',
            error: `Too early. Check-in opens ${CHECKIN_GRACE_MINUTES} minutes before your ${slotWindow.startStr} slot.`,
            appointment,
          },
        };
      }

      if (now > latestAllowed) {
        await createAuditLog({
          userId: session.id,
          action: 'QR_INVALID',
          details: {
            source,
            reason: 'Scanned after time window',
            appointmentId: appointment.id,
            studentId: appointment.user.studentId,
            timeSlot: appointment.timeSlot,
            scheduledEnd: slotWindow.endTime.toISOString(),
            scanTime: now.toISOString(),
            counterName,
          },
          ipAddress,
        });

        return {
          ok: false,
          status: 400,
          body: {
            success: false,
            code: 'APPOINTMENT_EXPIRED',
            error: `Appointment expired. Your scheduled window was ${slotWindow.startStr} - ${slotWindow.endStr}.`,
            appointment,
          },
        };
      }
    } else if (appointment.expiresAt && now > appointment.expiresAt) {
      await createAuditLog({
        userId: session.id,
        action: 'QR_INVALID',
        details: {
          source,
          reason: 'Token expired',
          appointmentId: appointment.id,
          studentId: appointment.user.studentId,
          expiresAt: appointment.expiresAt,
          staffId: session.id,
          counterName,
        },
        ipAddress,
      });

      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          code: 'TOKEN_EXPIRED',
          error: `This token expired on ${new Date(appointment.expiresAt).toLocaleDateString()}. Please re-schedule.`,
          appointment,
        },
      };
    }

    // Atomic Check-In using PHT day range (PgBouncer-safe optimistic update loop)
    const { startOfDay, endOfDay } = getPHTDayRange(now);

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
          isUsed: false,
        },
        data: {
          status: 'CHECKED_IN',
          isUsed: true,
          usedAt: checkInNow,
          queueNumber: nextNum,
          checkInTime: checkInNow,
          counterName: counterName || appointment.counterName || null,
        },
      });

      if (claimed.count === 1) {
        nextQueueNumber = nextNum;
        updated = await prisma.appointment.findUnique({
          where: { id: appointment.id },
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                studentId: true,
                role: true,
              },
            },
          },
        });
        break;
      }

      const fresh = await prisma.appointment.findUnique({
        where: { id: appointment.id },
        select: { status: true, isUsed: true },
      });

      if (!fresh || fresh.isUsed || fresh.status !== 'CONFIRMED') {
        throw new Error(`APPOINTMENT_STATE_INVALID:${fresh?.status || 'UNKNOWN'}`);
      }
    }

    if (!updated) {
      throw new Error('CHECKIN_CONFLICT');
    }

    await createAuditLog({
      userId: session.id,
      action: 'QR_SCANNED_SUCCESS',
      details: {
        source,
        appointmentId: updated.id,
        studentId: updated.user.studentId,
        studentName: `${updated.user.firstName} ${updated.user.lastName}`,
        queueNumber: nextQueueNumber,
        purpose: updated.purpose,
        counterName,
        staffId: session.id,
        timestamp: new Date().toISOString(),
      },
      ipAddress,
    });

    broadcastQueueUpdate({
      action: 'QUEUE_CHECKED_IN',
      appointmentId: updated.id,
      queueNumber: nextQueueNumber,
    });

    return {
      ok: true,
      status: 200,
      body: {
        success: true,
        code: 'CHECKED_IN_SUCCESS',
        message: `Check-in confirmed! Assigned Queue #${nextQueueNumber}.`,
        queueNumber: nextQueueNumber,
        appointment: updated,
      },
    };
  } catch (error: any) {
    if (error?.message?.startsWith('APPOINTMENT_STATE_INVALID:')) {
      const state = error.message.split(':')[1];
      return {
        ok: false,
        status: 409,
        body: {
          success: false,
          code: 'INVALID_STATE',
          error: `Appointment is already in '${state}' status and cannot be validated again.`,
        },
      };
    }

    if (error?.message === 'CHECKIN_CONFLICT') {
      return {
        ok: false,
        status: 409,
        body: {
          success: false,
          code: 'CHECKIN_CONFLICT',
          error: 'Check-in encountered a concurrent update. Please scan the QR code again.',
        },
      };
    }

    const safeErr = getSafeErrorDetails(error);
    console.error('[QR Check-In Error]:', safeErr);
    return {
      ok: false,
      status: 500,
      body: {
        success: false,
        code: safeErr.code,
        error: 'An unexpected error occurred while validating the QR ticket.',
        details: safeErr.details,
      },
    };
  }
}

