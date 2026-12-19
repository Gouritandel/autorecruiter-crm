import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Mail,
  Eye,
  EyeOff,
  Users,
  Languages,
  BarChart3,
  AlertCircle,
  Database,
  User,
  Phone,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function LoginPage() {
  const { login, setupInitialAdmin, needsInitialSetup, mode, sessionNotice, clearSessionNotice } = useAuth();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    clearSessionNotice();
    setSubmitting(true);
    try {
      if (needsInitialSetup) {
        await setupInitialAdmin({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
          phone: phone.trim(),
        });
      } else {
        await login(email.trim(), password);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-12">
      {/* Left Enterprise Navy Showcase */}
      <div className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#081426] via-[#0a192f] to-[#1e1b4b] p-8 text-white lg:col-span-5 lg:p-12">
        <div className="pointer-events-none absolute -top-32 -right-32 h-96 w-96 rounded-full bg-blue-600/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-violet-600/25 blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-indigo-600 to-violet-600 font-display text-lg font-extrabold text-white shadow-lg shadow-indigo-950/50 ring-1 ring-white/20">
              RQ
            </div>
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight">REQRA</h1>
              <p className="text-xs font-medium tracking-wide text-blue-300">
                Redefining Recruitment. Reimagining Hiring.
              </p>
            </div>
          </div>

          <div className="mt-12">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Enterprise RBAC & PII Protection
            </span>
            <h2 className="mt-4 font-display text-3xl leading-tight font-bold">
              Manage freelance recruiters, leads & conversions at scale.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Purpose-built for multi-team hiring operations with automated language-compatible lead
              allocation, duplicate phone prevention, and real-time conversion analytics.
            </p>
          </div>

          <div className="mt-10 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur-xs transition-all duration-300 hover:-translate-y-0.5 hover:border-blue-400/40 hover:bg-white/10">
              <Languages className="mt-0.5 h-5 w-5 shrink-0 text-blue-400" />
              <div>
                <p className="text-sm font-semibold">Language-Matched Auto Distribution</p>
                <p className="text-xs text-slate-300">
                  Equally distributes compatible leads across active bilingual recruiters in seconds.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur-xs transition-all duration-300 hover:-translate-y-0.5 hover:border-emerald-400/40 hover:bg-white/10">
              <Users className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div>
                <p className="text-sm font-semibold">Strict Role & Team Isolation</p>
                <p className="text-xs text-slate-300">
                  Recruiters view only assigned leads with export & bulk-copy restrictions enforced.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur-xs transition-all duration-300 hover:-translate-y-0.5 hover:border-cyan-400/40 hover:bg-white/10">
              <BarChart3 className="mt-0.5 h-5 w-5 shrink-0 text-cyan-400" />
              <div>
                <p className="text-sm font-semibold">Audit-Logged Pipeline Tracking</p>
                <p className="text-xs text-slate-300">
                  Every call, status change, and target adjustment is timestamped and traceable.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="relative mt-10 flex items-center justify-between border-t border-white/10 pt-4 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">Powered by Neuro Transformers</span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <Database className="h-3.5 w-3.5 text-blue-400" />
            {mode === 'supabase' ? 'Connected: Supabase Auth & Postgres' : 'Connected: Persistent SQLite DB'}
          </span>
        </div>
      </div>

      {/* Right Clean White Login / Initial Setup Panel */}
      <div className="flex items-center justify-center bg-gradient-to-br from-slate-50 via-white to-brand-50/50 p-6 sm:p-12 lg:col-span-7">
        <div className="w-full max-w-md animate-fade-up">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-8 shadow-xl shadow-indigo-950/5">
            <div className="mb-6">
              <h2 className="font-display text-2xl font-bold text-[#0a192f]">
                {needsInitialSetup ? 'Initialize Administrator Account' : 'Portal Sign In'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {needsInitialSetup
                  ? 'No accounts exist in the database yet. Create your primary Administrator account to get started.'
                  : 'Authenticate with your REQRA credentials to access your role dashboard.'}
              </p>
            </div>

            {sessionNotice && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{sessionNotice}</span>
              </div>
            )}

            {!needsInitialSetup && (
              <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-[11px] text-blue-900">
                <p className="font-bold">Demo accounts (password: Demo@12345)</p>
                <p className="mt-1">Admin: admin@neurotransformers.demo • Team Lead: apala@neurotransformers.demo • Freelancer: priya@neurotransformers.demo</p>
              </div>
            )}

            {error && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {needsInitialSetup && (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Administrator Name</label>
                    <div className="relative">
                      <User className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        required
                        placeholder="Full Name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 py-2.5 pr-3 pl-9 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Phone (Optional)</label>
                    <div className="relative">
                      <Phone className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        placeholder="+91 ..."
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 py-2.5 pr-3 pl-9 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">Work Email</label>
                <div className="relative">
                  <Mail className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    placeholder="name@neurotransformers.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 py-2.5 pr-3 pl-9 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {needsInitialSetup ? 'Password (min 8 characters)' : 'Password'}
                </label>
                <div className="relative">
                  <Lock className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    minLength={needsInitialSetup ? 8 : undefined}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 py-2.5 pr-10 pl-9 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Toggle password visibility"
                  >
                    {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition-all duration-300 hover:shadow-lg hover:shadow-indigo-600/35 hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
              >
                {submitting
                  ? needsInitialSetup
                    ? 'Creating Administrator...'
                    : 'Authenticating...'
                  : needsInitialSetup
                    ? 'Create Admin Account & Launch Portal'
                    : 'Sign In Securely'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
