import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { getSession } from '@/lib/auth';
import { ensureDefaultTimeSlots, getDateSlotAvailability } from '@/lib/schedule';
import { createAuditLog } from '@/lib/audit';

export const dynamic = 'force-dynamic';

function isStaffRole(role?: string) {
  return role === 'STAFF' || role === 'CASHIER' || role === 'ADMIN';
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await ensureDefaultTimeSlots();
    const { searchParams } = new URL(req.url);
    const dateStr = searchParams.get('date');

    const timeSlots = await prisma.timeSlotConfig.findMany({
      orderBy: [{ sortOrder: 'asc' }, { slot: 'asc' }],
    });

    if (dateStr) {
      const availability = await getDateSlotAvailability(dateStr);
      const overrides = await prisma.scheduleOverride.findMany({
        where: { date: availability.dateKey },
      });
      return NextResponse.json({
        timeSlots,
        overrides,
        availability,
      });
    }

    const upcomingOverrides = await prisma.scheduleOverride.findMany({
      orderBy: [{ date: 'asc' }, { timeSlot: 'asc' }],
    });

    return NextResponse.json({ timeSlots, overrides: upcomingOverrides });
  } catch (error) {
    console.error('Schedule GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch schedule configuration' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !isStaffRole(session.role)) {
      return NextResponse.json({ error: 'Unauthorized: Staff or Admin required' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body || !body.slot || typeof body.slot !== 'string') {
      return NextResponse.json({ error: 'Time slot label is required' }, { status: 400 });
    }

    const slot = body.slot.trim();
    const maxCapacity = Math.max(1, Math.min(200, Number(body.maxCapacity) || 10));
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const count = await prisma.timeSlotConfig.count();

    const created = await prisma.timeSlotConfig.upsert({
      where: { slot },
      update: { maxCapacity, isActive },
      create: {
        slot,
        maxCapacity,
        isActive,
        sortOrder: count,
      },
    });

    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    await createAuditLog({
      userId: session.id,
      action: 'SCHEDULE_UPDATED',
      details: { action: 'UPSERT_SLOT', slot, maxCapacity, isActive },
      ipAddress,
    });

    return NextResponse.json({ success: true, timeSlot: created }, { status: 201 });
  } catch (error) {
    console.error('Schedule POST error:', error);
    return NextResponse.json({ error: 'Failed to save time slot' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !isStaffRole(session.role)) {
      return NextResponse.json({ error: 'Unauthorized: Staff or Admin required' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    // Mode 1: Update global TimeSlotConfig (capacity or active state)
    if (body.slotConfigId) {
      const updateData: any = {};
      if (body.maxCapacity !== undefined) {
        updateData.maxCapacity = Math.max(1, Math.min(200, Number(body.maxCapacity) || 10));
      }
      if (body.isActive !== undefined) {
        updateData.isActive = Boolean(body.isActive);
      }
      if (body.slot && typeof body.slot === 'string') {
        updateData.slot = body.slot.trim();
      }

      const updated = await prisma.timeSlotConfig.update({
        where: { id: body.slotConfigId },
        data: updateData,
      });

      await createAuditLog({
        userId: session.id,
        action: 'SCHEDULE_UPDATED',
        details: { action: 'UPDATE_SLOT_CONFIG', slot: updated.slot, ...updateData },
        ipAddress,
      });

      return NextResponse.json({ success: true, timeSlot: updated });
    }

    // Mode 2: Date / Slot Override (mark date or specific slot as closed/unavailable or custom capacity)
    if (body.date && typeof body.date === 'string') {
      const date = body.date.trim();
      const timeSlot = body.timeSlot ? String(body.timeSlot).trim() : 'ALL';
      const isClosed = body.isClosed !== undefined ? Boolean(body.isClosed) : true;
      const maxCapacity =
        body.maxCapacity !== undefined && body.maxCapacity !== null
          ? Math.max(0, Math.min(200, Number(body.maxCapacity)))
          : null;
      const reason = body.reason ? String(body.reason).trim() : null;

      const override = await prisma.scheduleOverride.upsert({
        where: {
          date_timeSlot: { date, timeSlot },
        },
        update: {
          isClosed,
          maxCapacity,
          reason,
        },
        create: {
          date,
          timeSlot,
          isClosed,
          maxCapacity,
          reason,
        },
      });

      await createAuditLog({
        userId: session.id,
        action: 'SCHEDULE_UPDATED',
        details: { action: 'SCHEDULE_OVERRIDE', date, timeSlot, isClosed, maxCapacity, reason },
        ipAddress,
      });

      return NextResponse.json({ success: true, override });
    }

    return NextResponse.json({ error: 'Missing slotConfigId or date' }, { status: 400 });
  } catch (error) {
    console.error('Schedule PATCH error:', error);
    return NextResponse.json({ error: 'Failed to update schedule' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !isStaffRole(session.role)) {
      return NextResponse.json({ error: 'Unauthorized: Staff or Admin required' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const overrideId = searchParams.get('overrideId');
    const slotConfigId = searchParams.get('slotConfigId');

    if (overrideId) {
      await prisma.scheduleOverride.delete({ where: { id: overrideId } });
      return NextResponse.json({ success: true });
    }

    if (slotConfigId) {
      await prisma.timeSlotConfig.delete({ where: { id: slotConfigId } });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'overrideId or slotConfigId is required' }, { status: 400 });
  } catch (error) {
    console.error('Schedule DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete schedule entry' }, { status: 500 });
  }
}

