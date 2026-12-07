// Helper utilities for Philippine Standard Time (PHT / UTC+8) calculations
export const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Returns the start and end of a calendar day in PHT (UTC+8) represented as UTC Date objects.
 * This guarantees that queue queries and daily resets between 00:00 and 08:00 AM PHT
 * accurately reflect the current Philippine calendar day, rather than the previous day.
 */
export function getPHTDayRange(dateInput?: Date | string | number): { startOfDay: Date; endOfDay: Date } {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().split('-').map(Number);
    const startOfDay = new Date(Date.UTC(y, m - 1, d) - PHT_OFFSET_MS);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    return { startOfDay, endOfDay };
  }

  const baseDate = dateInput ? new Date(dateInput) : new Date();
  // Shift to PHT representation
  const phtDate = new Date(baseDate.getTime() + PHT_OFFSET_MS);
  const phtYear = phtDate.getUTCFullYear();
  const phtMonth = phtDate.getUTCMonth();
  const phtDay = phtDate.getUTCDate();

  // Convert PHT midnight back to UTC Date
  const startOfDay = new Date(Date.UTC(phtYear, phtMonth, phtDay) - PHT_OFFSET_MS);
  const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

  return { startOfDay, endOfDay };
}

export interface PHTTimeSlotWindow {
  startTime: Date;
  endTime: Date;
  startStr: string;
  endStr: string;
}

/**
 * Parses an appointment's date and time slot string (e.g. "09:30 AM - 10:00 AM")
 * into exact start and end timestamps in UTC corresponding to Philippine Standard Time (PHT / UTC+8).
 */
export function getPHTSlotWindow(appointmentDate: Date | string | number, timeSlot: string): PHTTimeSlotWindow | null {
  const { startOfDay } = getPHTDayRange(appointmentDate);
  const parts = timeSlot.split('-').map((s) => s.trim());
  if (parts.length < 2) return null;

  const [startStr, endStr] = parts;

  function parseTimePart(tStr: string) {
    const match = tStr.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return null;
    const [_, hoursStr, minsStr, period] = match;
    let hours = parseInt(hoursStr, 10);
    const mins = parseInt(minsStr, 10);
    if (period.toUpperCase() === 'PM' && hours < 12) hours += 12;
    if (period.toUpperCase() === 'AM' && hours === 12) hours = 0;
    return { hours, mins };
  }

  const startP = parseTimePart(startStr);
  const endP = parseTimePart(endStr);
  if (!startP || !endP) return null;

  const startTime = new Date(startOfDay.getTime() + (startP.hours * 3600 + startP.mins * 60) * 1000);
  const endTime = new Date(startOfDay.getTime() + (endP.hours * 3600 + endP.mins * 60) * 1000);

  return { startTime, endTime, startStr, endStr };
}

/**
 * Formats a Date, timestamp, or YYYY-MM-DD string as YYYY-MM-DD in Asia/Manila (PHT, UTC+8).
 */
export function getPHTDateKey(dateInput: Date | string | number = new Date()): string {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) {
    return getTodayPHTDateString();
  }
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback below if Intl timeZone is unavailable
  }
  const pht = new Date(d.getTime() + PHT_OFFSET_MS);
  const year = pht.getUTCFullYear();
  const month = String(pht.getUTCMonth() + 1).padStart(2, '0');
  const day = String(pht.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns today's calendar date as YYYY-MM-DD in Asia/Manila (PHT, UTC+8),
 * avoiding the midnight–8:00 AM PHT off-by-one-day bug when using UTC toISOString().
 */
export function getTodayPHTDateString(now: Date = new Date()): string {
  return getPHTDateKey(now);
}

/**
 * Returns true if the given appointment date and slot's start time have already passed in Asia/Manila (PHT).
 */
export function isPHTSlotPast(
  dateInput: Date | string | number,
  timeSlot: string,
  now: Date = new Date()
): boolean {
  const dateKey = getPHTDateKey(dateInput);
  const todayPHT = getTodayPHTDateString(now);

  if (dateKey < todayPHT) return true;
  if (dateKey > todayPHT) return false;

  const slotWindow = getPHTSlotWindow(dateKey, timeSlot);
  if (!slotWindow) return false;

  return now.getTime() >= slotWindow.startTime.getTime();
}


