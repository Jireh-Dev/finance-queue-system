import prisma from '@/lib/db';
import { TIME_SLOTS, MAX_SLOT_CAPACITY } from '@/lib/constants';
import { getPHTDayRange, getPHTSlotWindow, getTodayPHTDateString } from '@/lib/date-utils';

export interface EffectiveSlotInfo {
  slot: string;
  bookedCount: number;
  maxCapacity: number;
  availableSlots: number;
  isFull: boolean;
  isClosed: boolean;
  isPast: boolean;
  available: boolean;
  reason?: string | null;
}

const LEGACY_REMOVED_SLOTS = ['04:00 PM - 04:30 PM', '04:30 PM - 05:00 PM'];

export async function ensureDefaultTimeSlots() {
  const count = await prisma.timeSlotConfig.count();
  if (count === 0) {
    await prisma.timeSlotConfig.createMany({
      data: TIME_SLOTS.map((slot, index) => ({
        slot,
        maxCapacity: MAX_SLOT_CAPACITY,
        isActive: true,
        sortOrder: index,
      })),
      skipDuplicates: true,
    });
    return;
  }

  // One-time safe migration from legacy 8:00 AM - 5:00 PM schedule to 7:30 AM - 4:00 PM
  const [hasNewStartSlot, hasLegacyEndSlot] = await Promise.all([
    prisma.timeSlotConfig.findUnique({ where: { slot: TIME_SLOTS[0] } }),
    prisma.timeSlotConfig.findFirst({
      where: { slot: { in: LEGACY_REMOVED_SLOTS } },
    }),
  ]);

  if (!hasNewStartSlot && hasLegacyEndSlot) {
    await prisma.$transaction(async (tx) => {
      await tx.timeSlotConfig.deleteMany({
        where: { slot: { in: LEGACY_REMOVED_SLOTS } },
      });
      await tx.timeSlotConfig.createMany({
        data: TIME_SLOTS.map((slot, index) => ({
          slot,
          maxCapacity: MAX_SLOT_CAPACITY,
          isActive: true,
          sortOrder: index,
        })),
        skipDuplicates: true,
      });
      await Promise.all(
        TIME_SLOTS.map((slot, index) =>
          tx.timeSlotConfig.updateMany({
            where: { slot },
            data: { sortOrder: index },
          })
        )
      );
    });
  }
}

export function formatPHTDateKey(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const pht = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const year = pht.getUTCFullYear();
  const month = String(pht.getUTCMonth() + 1).padStart(2, '0');
  const day = String(pht.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function getDateSlotAvailability(dateStr: string): Promise<{
  dateKey: string;
  isDateClosed: boolean;
  closedReason: string | null;
  slots: EffectiveSlotInfo[];
}> {
  await ensureDefaultTimeSlots();

  const selectedDate = new Date(dateStr);
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : formatPHTDateKey(selectedDate);
  const { startOfDay, endOfDay } = getPHTDayRange(selectedDate);

  const [slotConfigs, overrides, activeAppointments] = await Promise.all([
    prisma.timeSlotConfig.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { slot: 'asc' }],
    }),
    prisma.scheduleOverride.findMany({
      where: { date: dateKey },
    }),
    prisma.appointment.findMany({
      where: {
        appointmentDate: {
          gte: startOfDay,
          lt: endOfDay,
        },
        status: {
          notIn: ['CANCELLED', 'EXPIRED'],
        },
      },
      select: { timeSlot: true },
    }),
  ]);

  const dayOverride = overrides.find((o) => o.timeSlot === 'ALL');
  const isDateClosed = Boolean(dayOverride?.isClosed);
  const closedReason = dayOverride?.reason || null;

  const slotCounts: Record<string, number> = {};
  activeAppointments.forEach((appt) => {
    slotCounts[appt.timeSlot] = (slotCounts[appt.timeSlot] || 0) + 1;
  });

  const overrideMap = new Map(
    overrides.filter((o) => o.timeSlot !== 'ALL').map((o) => [o.timeSlot, o])
  );

  const todayPHT = getTodayPHTDateString();
  const isTodayPHT = dateKey === todayPHT;
  const isPastDate = dateKey < todayPHT;
  const now = new Date();

  const slots: EffectiveSlotInfo[] = slotConfigs.map((cfg) => {
    const slotOverride = overrideMap.get(cfg.slot);
    const isClosed = isDateClosed || Boolean(slotOverride?.isClosed);
    const slotWindow = getPHTSlotWindow(selectedDate, cfg.slot);
    const isPast = isPastDate || (isTodayPHT && Boolean(slotWindow && now >= slotWindow.startTime));
    const maxCapacity = slotOverride?.maxCapacity ?? cfg.maxCapacity;
    const bookedCount = slotCounts[cfg.slot] || 0;
    const availableSlots = isClosed || isPast ? 0 : Math.max(0, maxCapacity - bookedCount);
    const isFull = isClosed || isPast || bookedCount >= maxCapacity;
    const available = !isClosed && !isPast && bookedCount < maxCapacity;

    return {
      slot: cfg.slot,
      bookedCount,
      maxCapacity,
      availableSlots,
      isFull,
      isClosed,
      isPast,
      available,
      reason: isDateClosed ? closedReason : slotOverride?.reason || null,
    };
  });

  return {
    dateKey,
    isDateClosed,
    closedReason,
    slots,
  };
}

/**
 * Automatically marks any appointment whose scheduled PHT date is strictly before today
 * (appointmentDate < startOfTodayPHT) as EXPIRED if it is still in an active state
 * (PENDING, CONFIRMED, CHECKED_IN, or SERVING), clearing counterName and servedTime.
 * Also expires un-checked-in PENDING/CONFIRMED appointments whose expiresAt has passed.
 */
export async function expireStaleAppointments() {
  const { startOfDay } = getPHTDayRange();
  const now = new Date();

  try {
    await prisma.appointment.updateMany({
      where: {
        appointmentDate: { lt: startOfDay },
        status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'SERVING'] },
      },
      data: {
        status: 'EXPIRED',
        counterName: null,
        servedTime: null,
      },
    });

    await prisma.appointment.updateMany({
      where: {
        status: { in: ['PENDING', 'CONFIRMED'] },
        expiresAt: { lt: now },
      },
      data: {
        status: 'EXPIRED',
      },
    });
  } catch (err) {
    console.warn('Auto-expire stale appointments failed:', err);
  }
}

