import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { updateAppointmentSchema, formatZodError } from '@/lib/validations';
import { broadcastQueueUpdate } from '@/lib/events';
import { sendQueueNotification } from '@/lib/notifications';
import { generateCSPRNGToken } from '@/lib/security';
import { getPHTDayRange, getPHTSlotWindow } from '@/lib/date-utils';
import { getDateSlotAvailability, formatPHTDateKey } from '@/lib/schedule';
import { MAX_SLOT_CAPACITY, getDisplayReferenceNumber } from '@/lib/constants';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const appointment = await prisma.appointment.findUnique({
      where: { id: params.id },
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

    if (!appointment) {
      return NextResponse.json({ error: 'Appointment not found' }, { status: 404 });
    }

    if (session.role === 'STUDENT' || session.role === 'PARENT') {
      if (appointment.userId !== session.id) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 });
      }
    }

    return NextResponse.json({ appointment });
  } catch (error) {
    console.error('Get appointment error:', error);
    return NextResponse.json({ error: 'Failed to retrieve appointment' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const appointment = await prisma.appointment.findUnique({
      where: { id: params.id },
      include: { user: true },
    });

    if (!appointment) {
      return NextResponse.json({ error: 'Appointment not found' }, { status: 404 });
    }

    const isOwner = appointment.userId === session.id;
    const isStaffOrAdmin =
      session.role === 'STAFF' || session.role === 'CASHIER' || session.role === 'ADMIN';

    if (!isOwner && !isStaffOrAdmin) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Zod validation
    const validation = updateAppointmentSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(formatZodError(validation.error), { status: 400 });
    }

    const {
      action,
      appointmentDate,
      timeSlot,
      remarks,
      paymentStatus,
      staffRemarks,
      counterName,
      status,
    } = validation.data;
    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    const dataToUpdate: any = {};

    if (action === 'CANCEL') {
      if (['COMPLETED', 'SERVING'].includes(appointment.status)) {
        return NextResponse.json(
          { error: 'Cannot cancel an appointment that is already being served or completed' },
          { status: 400 }
        );
      }
      dataToUpdate.status = 'CANCELLED';
      if (remarks) dataToUpdate.remarks = remarks;

      await createAuditLog({
        userId: session.id,
        action: 'APPOINTMENT_CANCELLED',
        details: {
          appointmentId: appointment.id,
          reason: remarks || 'Cancelled by user',
        },
        ipAddress,
      });
    } else if (action === 'RESCHEDULE') {
      if (!appointmentDate || !timeSlot) {
        return NextResponse.json(
          { error: 'New appointment date and time slot are required for rescheduling' },
          { status: 400 }
        );
      }
      if (!['CONFIRMED', 'PENDING'].includes(appointment.status)) {
        return NextResponse.json(
          { error: 'Only upcoming confirmed appointments can be rescheduled' },
          { status: 400 }
        );
      }

      const newApptDate = new Date(appointmentDate);
      const { startOfDay: startOfToday } = getPHTDayRange();
      if (newApptDate < startOfToday) {
        return NextResponse.json(
          { error: 'Cannot reschedule to a past date' },
          { status: 400 }
        );
      }

      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)
        ? appointmentDate
        : formatPHTDateKey(newApptDate);
      const availability = await getDateSlotAvailability(dateKey);
      if (availability.isDateClosed) {
        return NextResponse.json(
          {
            error: availability.closedReason
              ? `The Finance Office is closed on this date (${availability.closedReason}).`
              : 'The Finance Office is closed on the selected date.',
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
          { error: `The time slot "${timeSlot}" is closed/unavailable.` },
          { status: 400 }
        );
      }

      if (slotInfo.isPast) {
        return NextResponse.json(
          { error: `The time slot "${timeSlot}" has already passed for this date.` },
          { status: 400 }
        );
      }

      const slotWindow = getPHTSlotWindow(newApptDate, timeSlot);
      if (slotWindow && new Date() >= slotWindow.startTime) {
        return NextResponse.json(
          { error: `The time slot "${timeSlot}" has already passed for this date.` },
          { status: 400 }
        );
      }

      const effectiveCapacity = slotInfo.maxCapacity ?? MAX_SLOT_CAPACITY;
      const { startOfDay: targetStart, endOfDay: targetEnd } = getPHTDayRange(newApptDate);

      // Invalidate old QR code and generate brand-new CSPRNG token
      const newQrToken = generateCSPRNGToken();
      const newExpiresAt =
        slotWindow?.endTime ||
        new Date(newApptDate.getFullYear(), newApptDate.getMonth(), newApptDate.getDate(), 23, 59, 59, 999);

      dataToUpdate.appointmentDate = newApptDate;
      dataToUpdate.timeSlot = timeSlot;
      dataToUpdate.status = 'CONFIRMED';
      dataToUpdate.qrToken = newQrToken;
      dataToUpdate.isUsed = false;
      dataToUpdate.usedAt = null;
      dataToUpdate.expiresAt = newExpiresAt;
      dataToUpdate.reminderSent = false;
      if (remarks) dataToUpdate.remarks = remarks;

      // Atomic capacity check + update for reschedule
      const updated = await prisma.$transaction(
        async (tx) => {
          const existingCount = await tx.appointment.count({
            where: {
              id: { not: appointment.id },
              appointmentDate: { gte: targetStart, lt: targetEnd },
              timeSlot,
              status: { notIn: ['CANCELLED', 'EXPIRED'] },
            },
          });
          if (existingCount >= effectiveCapacity) {
            throw new Error(`SLOT_FULL:${effectiveCapacity}`);
          }
          return await tx.appointment.update({
            where: { id: params.id },
            data: dataToUpdate,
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
        { isolationLevel: 'Serializable' }
      );

      await createAuditLog({
        userId: session.id,
        action: 'QR_REGENERATED',
        details: {
          appointmentId: appointment.id,
          action: 'RESCHEDULE',
          newDate: appointmentDate,
          newSlot: timeSlot,
          newTokenPrefix: newQrToken.substring(0, 8) + '...',
        },
        ipAddress,
      });

      broadcastQueueUpdate({
        action: 'RESCHEDULE',
        appointmentId: updated.id,
        queueNumber: updated.queueNumber,
      });

      sendQueueNotification({
        to: updated.user.email,
        recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
        userId: updated.userId,
        appointmentId: updated.id,
        type: 'SCHEDULE_UPDATED',
        details: {
          referenceNumber: getDisplayReferenceNumber(updated),
          purpose: updated.purpose,
          appointmentDate: new Date(updated.appointmentDate).toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          timeSlot: updated.timeSlot,
          remarks: updated.remarks,
        },
      }).catch((e) => console.warn('Could not dispatch reschedule notification:', e));

      return NextResponse.json({ success: true, appointment: updated });
    } else if (isStaffOrAdmin) {
      if (status) {
        if (['CANCELLED', 'EXPIRED'].includes(appointment.status) && ['COMPLETED', 'SERVING', 'CHECKED_IN'].includes(status)) {
          return NextResponse.json(
            { error: `Cannot transition an appointment from '${appointment.status}' to '${status}'.` },
            { status: 400 }
          );
        }
        if (status === 'CHECKED_IN' && !appointment.queueNumber) {
          return NextResponse.json(
            {
              error:
                'Cannot set status to CHECKED_IN without a sequential queue number. Use QR validation or Manual Check-In instead.',
            },
            { status: 400 }
          );
        }
        dataToUpdate.status = status;
      }
      if (counterName !== undefined) dataToUpdate.counterName = counterName;
      if (remarks !== undefined) dataToUpdate.remarks = remarks;
      if (paymentStatus !== undefined) dataToUpdate.paymentStatus = paymentStatus;
      if (staffRemarks !== undefined) dataToUpdate.staffRemarks = staffRemarks;

      await createAuditLog({
        userId: session.id,
        action: 'STATUS_UPDATED',
        details: {
          appointmentId: appointment.id,
          updatedFields: dataToUpdate,
        },
        ipAddress,
      });
    }

    const updated = await prisma.appointment.update({
      where: { id: params.id },
      data: dataToUpdate,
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

    // Broadcast queue update for real-time screens
    broadcastQueueUpdate({
      action: action || 'APPOINTMENT_UPDATED',
      appointmentId: updated.id,
      queueNumber: updated.queueNumber,
    });

    // Send notifications on schedule modification or cancellation
    try {
      if (action === 'CANCEL' || updated.status === 'CANCELLED') {
        await sendQueueNotification({
          to: updated.user.email,
          recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
          userId: updated.userId,
          appointmentId: updated.id,
          type: 'APPOINTMENT_CANCELLED',
          details: {
            referenceNumber: getDisplayReferenceNumber(updated),
            purpose: updated.purpose,
            appointmentDate: new Date(updated.appointmentDate).toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            }),
            timeSlot: updated.timeSlot,
            remarks: updated.remarks,
          },
        });
      } else if (action === 'RESCHEDULE' || (dataToUpdate.appointmentDate || dataToUpdate.timeSlot)) {
        await sendQueueNotification({
          to: updated.user.email,
          recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
          userId: updated.userId,
          appointmentId: updated.id,
          type: 'SCHEDULE_UPDATED',
          details: {
            referenceNumber: getDisplayReferenceNumber(updated),
            purpose: updated.purpose,
            appointmentDate: new Date(updated.appointmentDate).toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            }),
            timeSlot: updated.timeSlot,
            remarks: updated.remarks,
          },
        });
      }
    } catch (notifErr) {
      console.warn('Could not dispatch appointment update notification:', notifErr);
    }

    return NextResponse.json({ success: true, appointment: updated });
  } catch (error: any) {
    if (error?.message?.startsWith('SLOT_FULL:')) {
      const cap = error.message.split(':')[1];
      return NextResponse.json(
        { error: `The time slot is full (${cap}/${cap}).` },
        { status: 409 }
      );
    }
    console.error('Update appointment error:', error);
    return NextResponse.json({ error: 'Failed to update appointment' }, { status: 500 });
  }
}
