import { NextRequest, NextResponse } from 'next/server';
import { MAX_SLOT_CAPACITY } from '@/lib/constants';
import { getSafeErrorDetails } from '@/lib/db';
import { getTodayPHTDateString } from '@/lib/date-utils';
import { getDateSlotAvailability } from '@/lib/schedule';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const dateStr = searchParams.get('date');

    if (!dateStr) {
      return NextResponse.json({ error: 'Date query parameter is required' }, { status: 400 });
    }

    const selectedDate = new Date(dateStr);
    if (isNaN(selectedDate.getTime())) {
      return NextResponse.json({ error: 'Invalid date format' }, { status: 400 });
    }

    const availability = await getDateSlotAvailability(dateStr);

    return NextResponse.json({
      date: dateStr,
      todayPHT: getTodayPHTDateString(),
      maxCapacity: MAX_SLOT_CAPACITY,
      isDateClosed: availability.isDateClosed,
      closedReason: availability.closedReason,
      slots: availability.slots,
    });
  } catch (error: unknown) {
    const safeErr = getSafeErrorDetails(error);
    console.error('[Slot Capacity Error]:', safeErr);
    return NextResponse.json(
      {
        error: 'Failed to retrieve slot availability',
        code: safeErr.code,
        details: safeErr.details,
      },
      { status: 500 }
    );
  }
}
