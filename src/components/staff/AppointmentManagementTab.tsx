'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  Eye,
  BellRing,
  CheckCircle2,
  Calendar,
  Clock,
  User,
  Hash,
} from 'lucide-react';
import StatusBadge from '@/components/StatusBadge';
import { getDisplayReferenceNumber, PAYMENT_STATUSES, SERVICE_COUNTERS } from '@/lib/constants';

export default function AppointmentManagementTab() {
  const [appointments, setAppointments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');

  const [selectedAppt, setSelectedAppt] = useState<any>(null);
  const [editStatus, setEditStatus] = useState('');
  const [editPaymentStatus, setEditPaymentStatus] = useState('');
  const [editCounter, setEditCounter] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  const [sendingReminders, setSendingReminders] = useState(false);
  const [reminderMsg, setReminderMsg] = useState<string | null>(null);

  const fetchAppointments = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (dateFilter) params.set('date', dateFilter);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());

      const res = await fetch(`/api/appointments?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setAppointments(data.appointments || []);
      }
    } catch (err) {
      console.error('Failed to fetch appointments:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, dateFilter, searchQuery]);

  useEffect(() => {
    fetchAppointments();
  }, [fetchAppointments]);

  const openDetailModal = (appt: any) => {
    setSelectedAppt(appt);
    setEditStatus(appt.status || 'CONFIRMED');
    setEditPaymentStatus(appt.paymentStatus || '');
    setEditCounter(appt.counterName || '');
    setEditRemarks(appt.staffRemarks || appt.remarks || '');
  };

  const handleSaveUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAppt) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/appointments/${selectedAppt.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: editStatus,
          paymentStatus: editPaymentStatus || null,
          counterName: editCounter || null,
          staffRemarks: editRemarks || null,
          remarks: editRemarks || null,
        }),
      });
      if (res.ok) {
        setSelectedAppt(null);
        await fetchAppointments();
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to update appointment');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const handleSendReminders = async () => {
    setSendingReminders(true);
    setReminderMsg(null);
    try {
      const res = await fetch('/api/appointments/reminders', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setReminderMsg(data.message || `Sent ${data.sentCount} reminder(s).`);
      } else {
        setReminderMsg(data.error || 'Failed to send reminders');
      }
    } catch {
      setReminderMsg('Network error sending reminders');
    } finally {
      setSendingReminders(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-card space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <h2 className="font-heading font-bold text-base text-slate-900">
            All Appointment Records
          </h2>
          <p className="text-xs text-slate-500">
            Search by reference number, student name, or student ID and manage appointment statuses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sendingReminders}
            onClick={handleSendReminders}
            className="min-h-[40px] px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-heading font-bold transition flex items-center gap-1.5 cursor-pointer"
          >
            <BellRing className="w-4 h-4" />
            <span>{sendingReminders ? 'Sending...' : 'Send Upcoming Reminders'}</span>
          </button>
          <button
            type="button"
            onClick={fetchAppointments}
            className="min-h-[40px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-heading font-bold transition flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {reminderMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{reminderMsg}</span>
        </div>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Ref #, Student Name, or Student ID..."
            className="min-h-[40px] w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-ua-blue focus:outline-none"
          />
        </div>

        <div className="sm:col-span-4">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[40px] w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white font-semibold focus:ring-2 focus:ring-ua-blue"
          >
            <option value="ALL">All Statuses</option>
            <option value="CONFIRMED">Confirmed (Upcoming)</option>
            <option value="CHECKED_IN">In Queue (Waiting)</option>
            <option value="SERVING">Now Serving</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="MISSED">Missed</option>
            <option value="EXPIRED">Expired</option>
          </select>
        </div>

        <div className="sm:col-span-3 flex gap-2">
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="min-h-[40px] flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-ua-blue"
          />
          {dateFilter && (
            <button
              type="button"
              onClick={() => setDateFilter('')}
              className="px-2.5 text-xs font-bold text-slate-500 hover:text-slate-800 border border-slate-300 rounded-xl cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Appointments Table */}
      {loading ? (
        <div className="py-12 text-center text-xs text-slate-400">Loading appointments...</div>
      ) : appointments.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-400 italic">
          No appointments found matching your filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider font-heading font-bold border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Ref #</th>
                <th className="px-4 py-3">Visitor / Student</th>
                <th className="px-4 py-3">Purpose(s)</th>
                <th className="px-4 py-3">Schedule</th>
                <th className="px-4 py-3">Queue</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {appointments.map((appt) => (
                <tr key={appt.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono font-bold text-ua-blue whitespace-nowrap">
                    {getDisplayReferenceNumber(appt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">
                      {appt.user?.firstName} {appt.user?.lastName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {appt.user?.studentId || appt.user?.role}
                    </div>
                  </td>
                  <td className="px-4 py-3 max-w-[220px]">
                    <div className="font-medium text-slate-800 line-clamp-2">{appt.purpose}</div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="font-semibold">
                      {new Date(appt.appointmentDate).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </div>
                    <div className="text-[11px] text-slate-500">{appt.timeSlot}</div>
                  </td>
                  <td className="px-4 py-3 font-heading font-bold">
                    {appt.queueNumber ? `#${appt.queueNumber}` : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={appt.status} size="sm" />
                  </td>
                  <td className="px-4 py-3">
                    {appt.paymentStatus ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {appt.paymentStatus}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openDetailModal(appt)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-50 hover:bg-ua-blue text-ua-blue hover:text-white rounded-lg text-[11px] font-heading font-bold transition cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inspect & Manual Update Modal */}
      {selectedAppt && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4 border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  Appointment Details
                </h3>
                <p className="text-[11px] font-mono text-ua-blue font-bold">
                  {getDisplayReferenceNumber(selectedAppt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAppt(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 flex items-center gap-1"><User className="w-3.5 h-3.5" /> Visitor:</span>
                <span className="font-bold text-slate-900">
                  {selectedAppt.user?.firstName} {selectedAppt.user?.lastName} ({selectedAppt.user?.email})
                </span>
              </div>
              {selectedAppt.user?.studentId && (
                <div className="flex justify-between">
                  <span className="text-slate-500 flex items-center gap-1"><Hash className="w-3.5 h-3.5" /> Student ID:</span>
                  <span className="font-semibold">{selectedAppt.user.studentId}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500 flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> Date:</span>
                <span className="font-semibold">
                  {new Date(selectedAppt.appointmentDate).toLocaleDateString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Time Slot:</span>
                <span className="font-semibold">{selectedAppt.timeSlot}</span>
              </div>
              <div className="pt-1 border-t border-slate-200">
                <span className="text-slate-500 block mb-0.5">Stated Purpose(s):</span>
                <span className="font-semibold text-slate-900">{selectedAppt.purpose}</span>
              </div>
            </div>

            <form onSubmit={handleSaveUpdate} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-heading font-bold text-slate-700 uppercase mb-1">
                    Appointment Status
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white font-semibold"
                  >
                    <option value="CONFIRMED">CONFIRMED</option>
                    <option value="CHECKED_IN">CHECKED_IN</option>
                    <option value="SERVING">SERVING</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="CANCELLED">CANCELLED</option>
                    <option value="MISSED">MISSED</option>
                    <option value="EXPIRED">EXPIRED</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-heading font-bold text-slate-700 uppercase mb-1">
                    Payment Status
                  </label>
                  <select
                    value={editPaymentStatus}
                    onChange={(e) => setEditPaymentStatus(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white font-semibold"
                  >
                    <option value="">— Not Recorded —</option>
                    {PAYMENT_STATUSES.map((ps) => (
                      <option key={ps.value} value={ps.value}>
                        {ps.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-heading font-bold text-slate-700 uppercase mb-1">
                  Assigned Window / Counter
                </label>
                <select
                  value={editCounter}
                  onChange={(e) => setEditCounter(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value="">— Unassigned —</option>
                  {SERVICE_COUNTERS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-heading font-bold text-slate-700 uppercase mb-1">
                  Staff Remarks / Notes
                </label>
                <textarea
                  rows={2}
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  placeholder="OR number, payment details, or status update notes..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedAppt(null)}
                  className="min-h-[40px] flex-1 py-2 px-3 bg-slate-100 text-slate-700 font-heading font-bold text-xs rounded-xl cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] flex-1 py-2 px-3 bg-ua-blue hover:bg-ua-blue-light text-white font-heading font-bold text-xs rounded-xl shadow cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

