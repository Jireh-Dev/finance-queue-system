import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { createAuditLog } from '@/lib/audit';
import { queueAdvanceSchema, formatZodError } from '@/lib/validations';
import { broadcastQueueUpdate } from '@/lib/events';
import { sendQueueNotification } from '@/lib/notifications';
import { getPHTDayRange } from '@/lib/date-utils';
import { SAFE_USER_SELECT } from '@/lib/constants';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || (session.role !== 'STAFF' && session.role !== 'CASHIER' && session.role !== 'ADMIN')) {
      return NextResponse.json(
        { error: 'Unauthorized: Staff or Admin role required' },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Zod Schema Validation
    const validation = queueAdvanceSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(formatZodError(validation.error), { status: 400 });
    }

    const { action, appointmentId, counterName, remarks, paymentStatus, staffRemarks } = validation.data;
    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    if (action === 'CALL_NEXT') {
      const assignedCounter = counterName || 'Window 1 - Cashier';
      const { startOfDay, endOfDay } = getPHTDayRange();

      // Optimistic concurrency loop scoped to today's PHT date range:
      // prevents two cashiers clicking simultaneously from claiming the same visitor
      let updated: any = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const nextVisitor = await prisma.appointment.findFirst({
          where: {
            status: 'CHECKED_IN',
            appointmentDate: { gte: startOfDay, lt: endOfDay },
          },
          orderBy: [{ queueNumber: 'asc' }, { checkInTime: 'asc' }],
          select: { id: true },
        });

        if (!nextVisitor) {
          break;
        }

        const claimed = await prisma.appointment.updateMany({
          where: {
            id: nextVisitor.id,
            status: 'CHECKED_IN',
          },
          data: {
            status: 'SERVING',
            servedTime: new Date(),
            counterName: assignedCounter,
          },
        });

        if (claimed.count === 1) {
          updated = await prisma.appointment.findUnique({
            where: { id: nextVisitor.id },
            include: { user: { select: SAFE_USER_SELECT } },
          });
          break;
        }
      }

      if (!updated) {
        return NextResponse.json(
          { error: 'No visitors currently waiting in the check-in queue.' },
          { status: 404 }
        );
      }

      await createAuditLog({
        userId: session.id,
        action: 'STATUS_UPDATED',
        details: {
          appointmentId: updated.id,
          queueNumber: updated.queueNumber,
          studentName: `${updated.user.firstName} ${updated.user.lastName}`,
          fromStatus: 'CHECKED_IN',
          toStatus: 'SERVING',
          counter: assignedCounter,
        },
        ipAddress,
      });

      // Broadcast Realtime SSE Event
      broadcastQueueUpdate({
        action: 'QUEUE_CALLED',
        appointmentId: updated.id,
        queueNumber: updated.queueNumber,
      });

      // Send Queue Called Email Alert
      sendQueueNotification({
        to: updated.user.email,
        recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
        userId: updated.userId,
        appointmentId: updated.id,
        type: 'QUEUE_CALLED',
        details: {
          queueNumber: updated.queueNumber,
          counterName: assignedCounter,
          purpose: updated.purpose,
        },
      }).catch((e) => console.error('Notification error:', e));

      return NextResponse.json({
        success: true,
        message: `Now serving Queue #${updated.queueNumber} (${updated.user.firstName} ${updated.user.lastName})`,
        appointment: updated,
      });
    }

    if (!appointmentId) {
      return NextResponse.json(
        { error: 'Appointment ID is required for this action' },
        { status: 400 }
      );
    }

    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { user: { select: SAFE_USER_SELECT } },
    });

    if (!appointment) {
      return NextResponse.json(
        { error: 'Appointment not found' },
        { status: 404 }
      );
    }

    // Strict State Machine Validation
    const allowedTransitions: Record<string, string[]> = {
      START_SERVING: ['CHECKED_IN'],
      COMPLETE: ['SERVING'],
      MARK_MISSED: ['CHECKED_IN', 'SERVING'],
      REVERT_TO_WAITING: ['SERVING'],
    };

    if (!allowedTransitions[action]?.includes(appointment.status)) {
      return NextResponse.json(
        {
          error: `Invalid state transition: cannot perform ${action} on an appointment in '${appointment.status}' status.`,
        },
        { status: 400 }
      );
    }

    let updatedStatus = appointment.status;
    const updateData: any = {};

    if (action === 'START_SERVING') {
      updatedStatus = 'SERVING';
      updateData.status = 'SERVING';
      updateData.servedTime = new Date();
      if (counterName) updateData.counterName = counterName;
    } else if (action === 'COMPLETE') {
      updatedStatus = 'COMPLETED';
      updateData.status = 'COMPLETED';
      updateData.completedTime = new Date();
      if (paymentStatus) updateData.paymentStatus = paymentStatus;
      if (staffRemarks !== undefined) updateData.staffRemarks = staffRemarks;
      if (remarks || staffRemarks) updateData.remarks = remarks || staffRemarks;
    } else if (action === 'MARK_MISSED') {
      updatedStatus = 'MISSED';
      updateData.status = 'MISSED';
      if (remarks) updateData.remarks = remarks;
    } else if (action === 'REVERT_TO_WAITING') {
      updatedStatus = 'CHECKED_IN';
      updateData.status = 'CHECKED_IN';
      updateData.servedTime = null;
    }

    const updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: updateData,
      include: { user: { select: SAFE_USER_SELECT } },
    });

    await createAuditLog({
      userId: session.id,
      action: 'STATUS_UPDATED',
      details: {
        appointmentId: updated.id,
        queueNumber: updated.queueNumber,
        action,
        fromStatus: appointment.status,
        toStatus: updatedStatus,
        counter: counterName || appointment.counterName,
        remarks: remarks || null,
      },
      ipAddress,
    });

    // Broadcast Realtime SSE Event
    broadcastQueueUpdate({
      action: `QUEUE_${updatedStatus}`,
      appointmentId: updated.id,
      queueNumber: updated.queueNumber,
    });

    // Send Completion or Called notification
    if (updatedStatus === 'SERVING') {
      sendQueueNotification({
        to: updated.user.email,
        recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
        userId: updated.userId,
        appointmentId: updated.id,
        type: 'QUEUE_CALLED',
        details: {
          queueNumber: updated.queueNumber,
          counterName: updated.counterName,
          purpose: updated.purpose,
        },
      }).catch((e) => console.error('Notification error:', e));
    } else if (updatedStatus === 'COMPLETED') {
      sendQueueNotification({
        to: updated.user.email,
        recipientName: `${updated.user.firstName} ${updated.user.lastName}`,
        userId: updated.userId,
        appointmentId: updated.id,
        type: 'APPOINTMENT_COMPLETED',
        details: {
          queueNumber: updated.queueNumber,
          counterName: updated.counterName,
          remarks: updated.remarks,
        },
      }).catch((e) => console.error('Notification error:', e));
    }

    return NextResponse.json({
      success: true,
      message: `Queue status updated to ${updatedStatus}`,
      appointment: updated,
    });
  } catch (error) {
    console.error('Queue advance error:', error);
    return NextResponse.json(
      { error: 'Failed to update queue state' },
      { status: 500 }
    );
  }
}
