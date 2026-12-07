'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Calendar,
  Clock,
  FileText,
  CheckCircle2,
  AlertCircle,
  QrCode,
  ArrowRight,
  Sparkles,
  ChevronLeft,
  Shield,
} from 'lucide-react';
import { FINANCE_PURPOSES, TIME_SLOTS, getDisplayReferenceNumber } from '@/lib/constants';
import { getTodayPHTDateString, isPHTSlotPast } from '@/lib/date-utils';
import QRModal from '@/components/QRModal';

export default function BookAppointmentPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [loadingUser, setLoadingUser] = useState(true);

  // Form states
  const [selectedPurposes, setSelectedPurposes] = useState<string[]>([]);
  const [customPurpose, setCustomPurpose] = useState('');
  const [appointmentDate, setAppointmentDate] = useState(() => getTodayPHTDateString());
  const [timeSlot, setTimeSlot] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Slot Capacity Tracking
  const [slotList, setSlotList] = useState<Array<{ slot: string; bookedCount: number; maxCapacity: number; availableSlots: number; isFull: boolean; isClosed?: boolean; isPast?: boolean; available?: boolean; reason?: string | null }>>([]);
  const [isDateClosed, setIsDateClosed] = useState(false);
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [showReviewModal, setShowReviewModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdAppointment, setCreatedAppointment] = useState<any>(null);
  const [showQRModal, setShowQRModal] = useState(false);

  const fetchSlots = useCallback(
    async (showLoading = true) => {
      if (!appointmentDate) return;
      if (showLoading) setLoadingSlots(true);

      try {
        const res = await fetch(`/api/appointments/slots?date=${encodeURIComponent(appointmentDate)}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.slots) {
            setSlotList(data.slots);
            setIsDateClosed(Boolean(data.isDateClosed));
            setClosedReason(data.closedReason || null);
          }
        }
      } catch (err) {
        console.error('Error fetching slot capacities:', err);
      } finally {
        if (showLoading) setLoadingSlots(false);
      }
    },
    [appointmentDate]
  );

  // Fetch slot availability when appointmentDate changes
  useEffect(() => {
    setNowMs(Date.now());
    fetchSlots(true);
  }, [fetchSlots]);

  // Periodically re-evaluate current PHT time & availability every 30s while /book is open
  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
      fetchSlots(false);
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchSlots]);

  const effectiveSlots = useMemo(() => {
    const now = new Date(nowMs);
    const sourceSlots =
      slotList.length > 0
        ? slotList
        : TIME_SLOTS.map((slot) => ({
            slot,
            bookedCount: 0,
            maxCapacity: 10,
            availableSlots: 10,
            isFull: false,
            isClosed: false,
            isPast: false,
            available: true,
          }));

    return sourceSlots.map((info) => {
      const isPast = Boolean(info.isPast) || isPHTSlotPast(appointmentDate, info.slot, now);
      const isClosed = Boolean(info.isClosed);
      const isFull = info.bookedCount >= info.maxCapacity || Boolean(info.isFull);
      const available = !isFull && !isClosed && !isPast;
      return {
        ...info,
        isPast,
        isClosed,
        isFull,
        available,
        availableSlots: !available ? 0 : Math.max(0, info.maxCapacity - info.bookedCount),
      };
    });
  }, [slotList, appointmentDate, nowMs]);

  const allSlotsUnavailable =
    !isDateClosed &&
    effectiveSlots.length > 0 &&
    effectiveSlots.every((s) => !s.available);

  const allSlotsPassed =
    !isDateClosed &&
    effectiveSlots.length > 0 &&
    effectiveSlots.every((s) => s.isPast);

  // Auto-select first available slot (or clear selection if all slots are unavailable/passed)
  useEffect(() => {
    if (isDateClosed) {
      if (timeSlot) setTimeSlot('');
      return;
    }

    const current = effectiveSlots.find((s) => s.slot === timeSlot);
    if (!current || !current.available) {
      const firstAvailable = effectiveSlots.find((s) => s.available);
      const nextSlot = firstAvailable ? firstAvailable.slot : '';
      if (nextSlot !== timeSlot) {
        setTimeSlot(nextSlot);
      }
    }
  }, [effectiveSlots, isDateClosed, timeSlot]);

  const todayPHT = getTodayPHTDateString(new Date(nowMs));

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => {
        if (!res.ok) {
          router.push('/login?redirect=/book');
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && data.user) {
          setUser(data.user);
        }
      })
      .catch(() => router.push('/login?redirect=/book'))
      .finally(() => setLoadingUser(false));
  }, [router]);

  const togglePurpose = (item: string) => {
    setSelectedPurposes((prev) =>
      prev.includes(item) ? prev.filter((p) => p !== item) : [...prev, item]
    );
  };

  const handleOpenReview = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (selectedPurposes.length === 0) {
      setError('Please select at least one transaction purpose.');
      return;
    }

    const isOthersSelected = selectedPurposes.includes('Others');
    if (isOthersSelected && !customPurpose.trim()) {
      setError('Please specify your transaction purpose for "Others".');
      return;
    }

    if (isDateClosed) {
      setError(
        closedReason
          ? `The Finance Office is closed on this date (${closedReason}). Please choose another date.`
          : 'The Finance Office is closed on the selected date. Please choose another date.'
      );
      return;
    }

    if (allSlotsPassed) {
      setError('All time slots for today have already passed. Please choose a future date.');
      return;
    }

    const selectedInfo = effectiveSlots.find((s) => s.slot === timeSlot);
    if (!timeSlot || !selectedInfo || !selectedInfo.available) {
      setError('Please select an available time slot.');
      return;
    }

    setShowReviewModal(true);
  };

  const handleConfirmSubmit = async () => {
    setError(null);
    const isOthersSelected = selectedPurposes.includes('Others');
    setSubmitting(true);

    try {
      const res = await fetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purposes: selectedPurposes,
          customPurpose: isOthersSelected ? customPurpose.trim() : undefined,
          appointmentDate,
          timeSlot,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const message = data.details ? `${data.error} (${data.details})` : data.error;
        throw new Error(message || 'Failed to schedule appointment');
      }

      setShowReviewModal(false);
      setCreatedAppointment(data.appointment);
    } catch (err: any) {
      setShowReviewModal(false);
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingUser) {
    return (
      <div className="flex-1 flex items-center justify-center py-24">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-ua-blue border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500 font-heading font-semibold">Verifying your account session...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        {/* Back Link */}
        <div className="mb-6">
          <Link
            href="/dashboard"
            className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-heading font-bold text-slate-600 hover:text-ua-blue transition cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
        </div>

        {/* Success Modal / Display */}
        {createdAppointment ? (
          <div className="bg-white rounded-2xl shadow-card-hover border border-slate-200 p-8 text-center max-w-xl mx-auto space-y-6 animate-slide-up">
            <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-600 mx-auto flex items-center justify-center shadow-sm">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <div>
              <span className="text-xs font-heading font-bold px-3 py-1 rounded-full bg-blue-50 text-ua-blue uppercase tracking-wider border border-blue-200">
                CSPRNG QR Code Generated
              </span>
              <h2 className="font-heading text-2xl font-black text-slate-900 mt-2">
                Appointment Confirmed!
              </h2>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                Your appointment has been registered with the University of the Assumption Finance Office.
              </p>
            </div>

            {/* Appointment Summary Box */}
            <div className="bg-slate-50 rounded-xl p-5 text-left border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Reference No.:</span>
                <span className="font-mono font-bold text-ua-blue">
                  {getDisplayReferenceNumber(createdAppointment)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Student Name:</span>
                <span className="font-heading font-bold text-slate-900">
                  {user?.firstName} {user?.lastName}
                </span>
              </div>
              {user?.studentId && (
                <div className="flex justify-between">
                  <span className="text-slate-500 font-medium">Student ID:</span>
                  <span className="font-semibold text-slate-800">{user.studentId}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Date:</span>
                <span className="font-heading font-bold text-ua-blue">
                  {new Date(createdAppointment.appointmentDate).toLocaleDateString('en-US', {
                    timeZone: 'Asia/Manila',
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Time Slot:</span>
                <span className="font-heading font-bold text-slate-900">
                  {createdAppointment.timeSlot}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Purpose:</span>
                <span className="font-medium text-slate-800 text-right max-w-[200px]">
                  {createdAppointment.purpose}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={() => setShowQRModal(true)}
                className="min-h-[44px] flex-1 py-3 px-4 bg-ua-blue hover:bg-ua-blue-light text-white font-heading font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                <span>View & Print QR Ticket</span>
              </button>

              <Link
                href="/dashboard"
                className="min-h-[44px] flex-1 py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-heading font-bold text-xs rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Go to Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {showQRModal && (
              <QRModal
                appointmentId={createdAppointment.id}
                onClose={() => setShowQRModal(false)}
              />
            )}
          </div>
        ) : (
          /* Booking Form */
          <div className="bg-white rounded-2xl shadow-card border border-slate-200 overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-ua-blue to-ua-blue-dark text-white p-6 sm:p-8 border-b-2 border-ua-gold flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-900/60 border border-blue-400/40 text-xs font-heading font-semibold text-ua-gold-light mb-2">
                  <Sparkles className="w-3.5 h-3.5 text-ua-gold" />
                  <span>Official UA Finance Portal</span>
                </div>
                <h1 className="font-heading text-2xl sm:text-3xl font-black tracking-tight">
                  Schedule Finance Appointment
                </h1>
                <p className="text-xs text-blue-100 mt-1">
                  Select your transaction purpose, date, and preferred queue slot
                </p>
              </div>

              {user && (
                <div className="bg-blue-950/70 p-3.5 rounded-xl border border-blue-400/30 text-right text-xs">
                  <div className="text-blue-300">Booking for:</div>
                  <div className="font-heading font-bold text-white text-sm">
                    {user.firstName} {user.lastName}
                  </div>
                  <div className="text-ua-gold text-[11px] font-medium">
                    {user.studentId || user.role}
                  </div>
                </div>
              )}
            </div>

            {error && (
              <div className="m-6 p-4 bg-red-50 border border-red-200 text-ua-red rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleOpenReview} className="p-6 sm:p-8 space-y-8">
              {/* Step 1: Purpose Selection */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-heading font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <FileText className="w-4 h-4 text-ua-blue" />
                    <span>1. Select Transaction Purpose(s)</span>
                  </label>
                  <span className="text-[11px] text-slate-500 font-medium">
                    Select one or more
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[...FINANCE_PURPOSES, 'Others'].map((item) => {
                    const isSelected = selectedPurposes.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => togglePurpose(item)}
                        className={`min-h-[44px] p-3 text-left rounded-xl border text-xs font-medium transition-all flex items-start justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50/80 border-ua-blue text-ua-blue font-bold shadow-sm ring-2 ring-ua-blue'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span>{item}</span>
                        {isSelected && (
                          <CheckCircle2 className="w-4 h-4 text-ua-blue shrink-0 mt-0.5" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {selectedPurposes.includes('Others') && (
                  <div className="pt-1">
                    <input
                      type="text"
                      required
                      value={customPurpose}
                      onChange={(e) => setCustomPurpose(e.target.value)}
                      placeholder="Please specify your transaction purpose..."
                      maxLength={200}
                      className="min-h-[44px] w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue"
                    />
                  </div>
                )}
              </div>

              {/* Step 2: Date Selection */}
              <div className="space-y-3">
                <label className="block text-xs font-heading font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-ua-blue" />
                  <span>2. Choose Appointment Date</span>
                </label>
                <div className="max-w-xs">
                  <input
                    type="date"
                    required
                    min={todayPHT}
                    value={appointmentDate}
                    onChange={(e) => setAppointmentDate(e.target.value)}
                    className="min-h-[44px] w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue font-medium"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Finance office operates Monday to Saturday, 7:30 AM – 4:00 PM (12:00 PM – 1:00 PM lunch break).
                  </p>
                </div>
              </div>

              {/* Step 3: Time Slot Selection with Real-time Capacity Badges */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-heading font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Clock className="w-4 h-4 text-ua-blue" />
                    <span>3. Select Preferred Time Slot</span>
                  </label>
                  {loadingSlots && (
                    <span className="text-[11px] text-slate-400 animate-pulse font-medium">
                      Checking availability...
                    </span>
                  )}
                </div>

                {isDateClosed ? (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>
                      The Finance Office is closed on this date
                      {closedReason ? ` (${closedReason})` : ''}. Please select another date.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {allSlotsUnavailable && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          {allSlotsPassed
                            ? 'All appointment time slots for today have already passed (Asia/Manila time). Please choose a future date.'
                            : 'All appointment time slots for this date are currently full or closed. Please choose another date.'}
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {effectiveSlots.map((info) => {
                        const slot = info.slot;
                        const isUnavailable = !info.available;
                        const available = info.availableSlots ?? 0;
                        const max = info.maxCapacity ?? 10;

                        return (
                          <button
                            key={slot}
                            type="button"
                            disabled={isUnavailable}
                            aria-disabled={isUnavailable}
                            onClick={() => {
                              if (!isUnavailable) setTimeSlot(slot);
                            }}
                            className={`min-h-[56px] py-2.5 px-3 rounded-xl border text-xs font-heading font-bold text-center transition flex flex-col items-center justify-center gap-1 ${
                              isUnavailable
                                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-50'
                                : timeSlot === slot
                                ? 'bg-ua-blue text-white border-ua-blue shadow-md ring-2 ring-ua-blue/30 cursor-pointer'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300 cursor-pointer'
                            }`}
                          >
                            <span className="text-[12px]">{slot}</span>
                            {/* Availability Pill */}
                            <span
                              className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                                info.isPast
                                  ? 'bg-slate-200 text-slate-500 font-bold'
                                  : info.isClosed
                                  ? 'bg-slate-200 text-slate-600 font-bold'
                                  : info.isFull
                                  ? 'bg-rose-100 text-rose-700 font-bold'
                                  : timeSlot === slot
                                  ? 'bg-blue-900/60 text-ua-gold-light'
                                  : available <= 3
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {info.isPast
                                ? 'Time Passed'
                                : info.isClosed
                                ? 'Closed'
                                : info.isFull
                                ? 'Full (0 left)'
                                : `${available}/${max} slots left`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Submit CTA */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>A secure 256-bit CSPRNG QR ticket will be generated upon confirmation.</span>
                </div>
                <button
                  type="submit"
                  disabled={submitting || isDateClosed || !timeSlot || allSlotsUnavailable}
                  className="min-h-[44px] w-full sm:w-auto px-8 py-3.5 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 disabled:cursor-not-allowed text-white font-heading font-bold text-sm rounded-xl shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <QrCode className="w-4 h-4" />
                      <span>Review &amp; Confirm Booking</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Review Appointment Summary Modal */}
        {showReviewModal && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 animate-slide-up">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <h3 className="font-heading font-bold text-base text-slate-900">
                  Review Appointment Summary
                </h3>
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Visitor:</span>
                  <span className="font-bold text-slate-900 text-right">
                    {user?.firstName} {user?.lastName}
                  </span>
                </div>
                {user?.studentId && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Student ID:</span>
                    <span className="font-semibold text-slate-800">{user.studentId}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Date:</span>
                  <span className="font-bold text-ua-blue">
                    {new Date(`${appointmentDate}T00:00:00+08:00`).toLocaleDateString('en-US', {
                      timeZone: 'Asia/Manila',
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Time Slot:</span>
                  <span className="font-bold text-slate-900">{timeSlot}</span>
                </div>
                <div className="flex justify-between items-start gap-2 pt-1 border-t border-slate-200">
                  <span className="text-slate-500 shrink-0">Purpose(s):</span>
                  <span className="font-semibold text-slate-800 text-right break-words">
                    {selectedPurposes
                      .map((p) => (p === 'Others' ? customPurpose.trim() : p))
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </div>
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  className="min-h-[44px] flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-heading font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  Edit Details
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmSubmit}
                  className="min-h-[44px] flex-1 py-2.5 px-3 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 text-white font-heading font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Confirm Booking</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
