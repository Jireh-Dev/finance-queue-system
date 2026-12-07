'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Calendar, Clock, Plus, Lock, Unlock, Save, RefreshCw } from 'lucide-react';
import { getTodayPHTDateString } from '@/lib/date-utils';

export default function ScheduleManagementTab() {
  const [selectedDate, setSelectedDate] = useState(() => getTodayPHTDateString());
  const [timeSlots, setTimeSlots] = useState<any[]>([]);
  const [availability, setAvailability] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [closureReason, setClosureReason] = useState('');
  const [newSlotLabel, setNewSlotLabel] = useState('');
  const [newSlotCapacity, setNewSlotCapacity] = useState(10);
  const [saving, setSaving] = useState(false);

  const fetchSchedule = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/schedule?date=${selectedDate}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setTimeSlots(data.timeSlots || []);
        setAvailability(data.availability || null);
        setClosureReason(data.availability?.closedReason || '');
      }
    } catch (err) {
      console.error('Schedule load error:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule]);

  const handleToggleDateClosed = async () => {
    setSaving(true);
    const currentlyClosed = Boolean(availability?.isDateClosed);
    try {
      await fetch('/api/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: selectedDate,
          timeSlot: 'ALL',
          isClosed: !currentlyClosed,
          reason: !currentlyClosed ? closureReason || 'Holiday / Office Closed' : null,
        }),
      });
      await fetchSchedule();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSlotClosed = async (slot: string, currentlyClosed: boolean) => {
    setSaving(true);
    try {
      await fetch('/api/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: selectedDate,
          timeSlot: slot,
          isClosed: !currentlyClosed,
          reason: !currentlyClosed ? 'Slot marked unavailable by staff' : null,
        }),
      });
      await fetchSchedule();
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSlotCapacity = async (slotConfigId: string, maxCapacity: number) => {
    setSaving(true);
    try {
      await fetch('/api/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slotConfigId,
          maxCapacity,
        }),
      });
      await fetchSchedule();
    } finally {
      setSaving(false);
    }
  };

  const handleAddTimeSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSlotLabel.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slot: newSlotLabel.trim(),
          maxCapacity: Number(newSlotCapacity) || 10,
          isActive: true,
        }),
      });
      if (res.ok) {
        setNewSlotLabel('');
        setNewSlotCapacity(10);
        await fetchSchedule();
      }
    } finally {
      setSaving(false);
    }
  };

  const isDateClosed = Boolean(availability?.isDateClosed);

  return (
    <div className="space-y-6">
      {/* Date Selector & Whole-Day Closure Card */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-card space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-heading font-bold text-base text-slate-900 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-ua-blue" />
              <span>Schedule &amp; Capacity Management</span>
            </h2>
            <p className="text-xs text-slate-500">
              View bookings by date, adjust maximum slot capacities, or mark dates and slots unavailable.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="min-h-[40px] px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-ua-blue"
            />
            <button
              type="button"
              onClick={fetchSchedule}
              className="min-h-[40px] p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl cursor-pointer"
              title="Refresh Schedule"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Whole-Day Closure Control */}
        <div
          className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isDateClosed
              ? 'bg-rose-50 border-rose-200'
              : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="space-y-1 flex-1">
            <div className="text-xs font-heading font-bold text-slate-900">
              Date Status for {selectedDate}:{' '}
              <span className={isDateClosed ? 'text-rose-700' : 'text-emerald-700'}>
                {isDateClosed ? 'CLOSED / UNAVAILABLE' : 'OPEN FOR BOOKINGS'}
              </span>
            </div>
            <input
              type="text"
              value={closureReason}
              onChange={(e) => setClosureReason(e.target.value)}
              placeholder="Optional closure reason (e.g. Institutional Holiday, System Maintenance)..."
              className="w-full max-w-md px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleToggleDateClosed}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-heading font-bold text-white shadow-sm transition flex items-center gap-1.5 cursor-pointer ${
              isDateClosed
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-ua-red hover:bg-red-700'
            }`}
          >
            {isDateClosed ? (
              <>
                <Unlock className="w-4 h-4" />
                <span>Reopen Date</span>
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                <span>Mark Date Closed</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Time Slots & Capacity Table */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-card space-y-4">
        <h3 className="font-heading font-bold text-sm text-slate-900 flex items-center gap-2">
          <Clock className="w-4 h-4 text-ua-blue" />
          <span>Time Slots for {selectedDate}</span>
        </h3>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-400">Loading time slots...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider font-heading font-bold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Time Slot</th>
                  <th className="px-4 py-3">Booked</th>
                  <th className="px-4 py-3">Max Capacity</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Date Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {timeSlots.map((cfg) => {
                  const slotAvail = availability?.slots?.find((s: any) => s.slot === cfg.slot);
                  const booked = slotAvail?.bookedCount ?? 0;
                  const slotClosed = Boolean(slotAvail?.isClosed);

                  return (
                    <tr key={cfg.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-heading font-bold text-slate-900">
                        {cfg.slot}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-700">
                        {booked} / {slotAvail?.maxCapacity ?? cfg.maxCapacity}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={200}
                            defaultValue={cfg.maxCapacity}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (val > 0 && val !== cfg.maxCapacity) {
                                handleUpdateSlotCapacity(cfg.id, val);
                              }
                            }}
                            className="w-16 px-2 py-1 text-xs border border-slate-300 rounded-lg font-bold"
                          />
                          <span className="text-[10px] text-slate-400">per slot</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            slotClosed
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {slotClosed ? 'Unavailable / Closed' : 'Open'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isDateClosed || saving}
                          onClick={() => handleToggleSlotClosed(cfg.slot, slotClosed)}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-heading font-bold transition cursor-pointer disabled:opacity-40 ${
                            slotClosed
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                          }`}
                        >
                          {slotClosed ? 'Reopen Slot' : 'Close Slot'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Add New Time Slot */}
        <form
          onSubmit={handleAddTimeSlot}
          className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
        >
          <div className="flex-1">
            <label className="block text-[11px] font-heading font-bold text-slate-600 uppercase mb-1">
              Add New Time Slot
            </label>
            <input
              type="text"
              required
              value={newSlotLabel}
              onChange={(e) => setNewSlotLabel(e.target.value)}
              placeholder="e.g. 12:00 PM - 12:30 PM"
              className="min-h-[40px] w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>
          <div className="w-full sm:w-32">
            <label className="block text-[11px] font-heading font-bold text-slate-600 uppercase mb-1">
              Max Capacity
            </label>
            <input
              type="number"
              min={1}
              max={200}
              value={newSlotCapacity}
              onChange={(e) => setNewSlotCapacity(Number(e.target.value))}
              className="min-h-[40px] w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-4 py-2 bg-ua-blue hover:bg-ua-blue-light text-white font-heading font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Time Slot</span>
          </button>
        </form>
      </div>
    </div>
  );
}

