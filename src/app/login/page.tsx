'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Lock,
  Mail,
  Phone,
  ArrowRight,
  MessageSquare,
  CheckCircle2,
} from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [loginMode, setLoginMode] = useState<'PASSWORD' | 'OTP'>('PASSWORD');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Phone OTP Login states
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const redirectByRole = (role: string) => {
    if (role === 'STAFF' || role === 'CASHIER') {
      router.push('/staff');
    } else if (role === 'ADMIN') {
      router.push('/admin');
    } else if (role === 'KIOSK') {
      router.push('/kiosk');
    } else {
      router.push('/dashboard');
    }
    router.refresh();
  };

  const handleSendLoginOtp = async () => {
    setError(null);
    setDemoOtp(null);
    if (!phone.trim()) {
      setError('Please enter your registered Philippine mobile number (09XXXXXXXXX).');
      return;
    }

    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim(), purpose: 'LOGIN' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send login OTP');
      setOtpSent(true);
      if (data.demoCode) setDemoOtp(data.demoCode);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const payload =
        loginMode === 'OTP'
          ? { mode: 'OTP', phone: phone.trim(), otp: otp.trim() }
          : { identifier: identifier.trim(), password };

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sign in');
      }

      redirectByRole(data.user.role);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-slate-50">
      <div className="max-w-md w-full space-y-6 bg-white p-8 rounded-2xl shadow-card border border-slate-200">
        {/* Header */}
        <div className="text-center">
          <div className="w-20 h-20 rounded-full bg-white mx-auto flex items-center justify-center shadow-lg border-2 border-ua-gold p-1 mb-3">
            <img
              src="/ua-logo.png"
              alt="University of the Assumption Logo"
              className="w-full h-full object-contain"
            />
          </div>
          <h2 className="font-heading text-2xl font-black text-slate-900 tracking-tight">
            Finance Portal
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            University of the Assumption • Finance &amp; Queue System
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="p-1.5 bg-slate-100 rounded-xl grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setLoginMode('PASSWORD');
              setError(null);
            }}
            className={`py-2 px-3 rounded-lg text-xs font-heading font-bold transition cursor-pointer ${
              loginMode === 'PASSWORD'
                ? 'bg-white text-ua-blue shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Password Login
          </button>
          <button
            type="button"
            onClick={() => {
              setLoginMode('OTP');
              setError(null);
            }}
            className={`py-2 px-3 rounded-lg text-xs font-heading font-bold transition cursor-pointer ${
              loginMode === 'OTP'
                ? 'bg-white text-ua-blue shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Phone OTP Login
          </button>
        </div>

        {demoOtp && (
          <div className="p-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl text-xs space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-amber-600" />
              <span>Demo SMS Notification</span>
            </div>
            <p>
              Your 6-digit login OTP code is:{' '}
              <strong className="font-mono text-sm tracking-widest bg-white px-2 py-0.5 rounded border border-amber-200">
                {demoOtp}
              </strong>
            </p>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 text-ua-red rounded-xl text-xs font-semibold">
            {error}
          </div>
        )}

        {loginMode === 'PASSWORD' ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                Email or Mobile Number
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="name@ua.edu.ph or 09171234567"
                  className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue focus:border-ua-blue transition"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs text-ua-blue hover:underline font-semibold"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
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
                  <span>Sign In to Account</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                Registered Mobile Number
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="09171234567"
                    className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue focus:border-ua-blue transition"
                  />
                </div>
                <button
                  type="button"
                  disabled={sendingOtp}
                  onClick={handleSendLoginOtp}
                  className="min-h-[44px] px-4 py-2 bg-ua-gold hover:bg-ua-gold-light text-slate-900 font-heading font-bold text-xs rounded-xl shadow-sm transition cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {sendingOtp ? 'Sending...' : otpSent ? 'Resend OTP' : 'Send Login OTP'}
                </button>
              </div>
            </div>

            {otpSent && (
              <div>
                <label className="block text-xs font-heading font-bold text-slate-700 uppercase tracking-wider mb-1">
                  6-Digit Login OTP
                </label>
                <div className="relative">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 absolute left-3 top-3.5 pointer-events-none" />
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit OTP"
                    className="min-h-[44px] w-full pl-9 pr-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-ua-blue transition"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !otpSent || otp.length !== 6}
              className="min-h-[44px] w-full py-3 px-4 bg-ua-blue hover:bg-ua-blue-light disabled:opacity-50 text-white font-heading font-bold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Verify OTP &amp; Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        <div className="text-center pt-2 text-xs text-slate-600">
          Don't have an account yet?{' '}
          <Link href="/register" className="font-heading font-bold text-ua-blue hover:underline cursor-pointer">
            Register New Account
          </Link>
        </div>
      </div>
    </div>
  );
}
