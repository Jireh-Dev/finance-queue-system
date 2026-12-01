'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Receipt, RefreshCw } from 'lucide-react';
import { getDisplayReferenceNumber, PAYMENT_STATUSES } from '@/lib/constants';

export default function PaymentRecordsTab() {
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [paymentFilter, setPaymentFilter] = useState('ALL');

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/appointments?status=COMPLETED', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setRecords(data.appointments || []);
      }
    } catch (err) {
      console.error('Failed to fetch payment records:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRecords();
  }, [fetchRecords]);

  const filtered =
    paymentFilter === 'ALL'
      ? records
      : records.filter((r) => (r.paymentStatus || 'UNRECORDED') === paymentFilter);

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-card space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <h2 className="font-heading font-bold text-base text-slate-900 flex items-center gap-2">
            <Receipt className="w-5 h-5 text-ua-blue" />
            <span>Payment Visit Records</span>
          </h2>
          <p className="text-xs text-slate-500">
            Completed finance transactions with stated purpose(s), payment status, and cashier remarks.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="min-h-[40px] px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white"
          >
            <option value="ALL">All Payment Statuses</option>
            {PAYMENT_STATUSES.map((ps) => (
              <option key={ps.value} value={ps.value}>
                {ps.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={fetchRecords}
            className="min-h-[40px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-heading font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-400">Loading payment records...</div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-400 italic">
          No completed payment visit records found.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider font-heading font-bold border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Ref #</th>
                <th className="px-4 py-3">Student / Visitor</th>
                <th className="px-4 py-3">Purpose(s) of Visit</th>
                <th className="px-4 py-3">Payment Status</th>
                <th className="px-4 py-3">Staff Remarks</th>
                <th className="px-4 py-3">Window</th>
                <th className="px-4 py-3">Completed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filtered.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono font-bold text-ua-blue whitespace-nowrap">
                    {getDisplayReferenceNumber(rec)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">
                      {rec.user?.firstName} {rec.user?.lastName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {rec.user?.studentId || rec.user?.role}
                    </div>
                  </td>
                  <td className="px-4 py-3 max-w-[240px] font-medium text-slate-800">
                    {rec.purpose}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        rec.paymentStatus === 'PAID'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : rec.paymentStatus === 'PARTIAL'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : rec.paymentStatus === 'FOR_FOLLOW_UP'
                          ? 'bg-blue-50 text-ua-blue border-blue-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {rec.paymentStatus || 'COMPLETED'}
                    </span>
                  </td>
                  <td className="px-4 py-3 max-w-[220px] text-slate-600 italic">
                    {rec.staffRemarks || rec.remarks || '—'}
                  </td>
                  <td className="px-4 py-3 text-[11px] font-semibold">
                    {rec.counterName || '—'}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                    {rec.completedTime
                      ? new Date(rec.completedTime).toLocaleString()
                      : new Date(rec.updatedAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

