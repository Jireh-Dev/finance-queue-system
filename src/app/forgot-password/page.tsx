'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Mail,
  Phone,
  Lock,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  MessageSquare,
} from 'lucide-react';

export default function ForgotPasswordPage() {
  const [method, setMethod] = useState<'EMAIL' | 'PHONE'>('EMAIL');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [phoneResetSuccess, setPhoneResetSuccess] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit request');
      }

      setSubmitted(true);
    } catch (err: any) {
      setError(err.message || 'An error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDemoOtp(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim(), purpose: 'RESET_PASSWORD' }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send reset OTP');

      setOtpSent(true);
      if (data.demoCode) setDemoOtp(data.demoCode);
    } catch (err: any) {
      setError(err.message || 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'PHONE_OTP',
          phone: phone.trim(),
          otp: otp.trim(),
          newPassword,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reset password');

      setPhoneResetSuccess(true);
    } catch (err: any) {
      setError(err.message || 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-slate-50">
      <div className="max-w-md w-full space-y-6 bg-white p-8 rounded-2xl shadow-card border border-slate-200">
        {/* Header */}
        <div className="text-center">
          <div className="w-16 h-16 rounded-full bg-blue-50 mx-auto flex items-center justify-center border-2 border-ua-blue/20 text-ua-blue mb-3">
            {method === 'EMAIL' ? <Mail className="w-8 h-8" /> : <Phone className="w-8 h-8" />}
          </div>
          <h2 className="font-heading text-2xl font-black text-slate-900 tracking-tight">
            Forgot Password?
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Reset your password via Email link or Mobile OTP.
          </p>
        </div>

        {!submitted && !phoneResetSuccess && (
          <div className="p-1.5 bg-slate-100 rounded-xl grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMethod('EMAIL');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-heading font-bold transition cursor-pointer ${
                method === 'EMAIL'
                  ? 'bg-white text-ua-blue shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Via Email Link
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('PHONE');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-heading font-bold transition cursor-pointer ${
                method === 'PHONE'
                  ? 'bg-white text-ua-blue shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Via Phone OTP
            </button>
          </div>
        )}

        {demoOtp && !phoneResetSuccess && (
          <div className="p-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl text-xs space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-amber-600" />
              <span>Demo SMS Notification</span>
            </div>
            <p>
              Your 6-digit password reset OTP is:{' '}
              <strong className="font-mono text-sm tracking-widest bg-white px-2 py-0.5 rounded border border-amber-200">
                {demoOtp}
              </strong>
            </p>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 text-ua-red rounded-xl text-xs font-semibold flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {submitted ? (
          <div className="space-y-6">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h3 className="text-sm font-heading font-bold text-emerald-800">
                Check Your Inbox
              </h3>
              <p className="text-xs text-emerald-700 leading-relaxed">
                If an account exists for <strong className="text-slate-800">{email}</strong>, you will receive an email with instructions to reset your password shortly.
              </p>
            </div>

            <Link
              href="/login"
              className="min-h-[44px] w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-heading font-bold text-sm rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Login</span>
            </Link>
          </div>
        ) : phoneResetSuccess ? (
          <div className="space-y-6">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h3 className="text-sm font-heading font-bold text-emerald-800">
                Password Reset Complete
              </h3>
              <p className="text-xs text-emerald-700 leading-relaxed">
                Your password has been updated. You can now sign in with your new password or Phone OTP.
              </p>
            </div>

            <Link
              href="/login"
              className="min-h-[44px] w-full py-2.5 px-4 bg-ua-blue hover:bg-ua-blue-light text-white font-heading font-bold text-sm rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Proceed to Sign In</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : method === 'EMAIL' ? (
          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@ua.edu.ph"
                  className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue focus:border-ua-blue transition"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full py-3 px-4 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 text-white font-heading font-bold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Send Reset Link</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="text-center pt-2">
              <Link
                href="/login"
                className="text-xs font-heading font-semibold text-slate-500 hover:text-ua-blue inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </Link>
            </div>
          </form>
        ) : !otpSent ? (
          <form onSubmit={handleSendResetOtp} className="space-y-4">
            <div>
              <label htmlFor="phone" className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                Registered Mobile Number
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  id="phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="09171234567"
                  className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue transition"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full py-3 px-4 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 text-white font-heading font-bold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Send Reset OTP</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="text-center pt-2">
              <Link
                href="/login"
                className="text-xs font-heading font-semibold text-slate-500 hover:text-ua-blue inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </Link>
            </div>
          </form>
        ) : (
          <form onSubmit={handlePhoneResetSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                6-Digit OTP Code
              </label>
              <input
                type="text"
                required
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 6-digit OTP"
                className="min-h-[44px] w-full px-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue"
              />
            </div>

            <div>
              <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                New Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 8 chars, 1 uppercase, 1 symbol"
                  className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full py-3 px-4 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 text-white font-heading font-bold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Reset Password</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
