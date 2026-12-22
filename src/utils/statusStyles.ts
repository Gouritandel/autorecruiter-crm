import type { LeadStatus } from '../types/portal';

export const STATUS_BADGE_MAP: Record<LeadStatus, { bg: string; text: string; dot: string; border: string }> = {
  'New Lead': { bg: 'bg-sky-50', text: 'text-sky-700', dot: 'bg-sky-500', border: 'border-sky-200' },
  Contacted: { bg: 'bg-indigo-50', text: 'text-indigo-700', dot: 'bg-indigo-500', border: 'border-indigo-200' },
  'Not Reachable': { bg: 'bg-slate-100', text: 'text-slate-700', dot: 'bg-slate-400', border: 'border-slate-200' },
  Interested: { bg: 'bg-blue-50', text: 'text-blue-700', dot: 'bg-blue-600', border: 'border-blue-200' },
  'Not Interested': { bg: 'bg-zinc-100', text: 'text-zinc-600', dot: 'bg-zinc-400', border: 'border-zinc-200' },
  'Follow-up': { bg: 'bg-amber-50', text: 'text-amber-700', dot: 'bg-amber-500', border: 'border-amber-200' },
  'Interview Scheduled': { bg: 'bg-violet-50', text: 'text-violet-700', dot: 'bg-violet-600', border: 'border-violet-200' },
  'Submitted to Client': { bg: 'bg-orange-50', text: 'text-orange-700', dot: 'bg-orange-500', border: 'border-orange-200' },
  Selected: { bg: 'bg-teal-50', text: 'text-teal-700', dot: 'bg-teal-600', border: 'border-teal-200' },
  'Offer Released': { bg: 'bg-cyan-50', text: 'text-cyan-700', dot: 'bg-cyan-600', border: 'border-cyan-200' },
  Joined: { bg: 'bg-emerald-50', text: 'text-emerald-700', dot: 'bg-emerald-600', border: 'border-emerald-200' },
  Rejected: { bg: 'bg-rose-50', text: 'text-rose-700', dot: 'bg-rose-500', border: 'border-rose-200' },
};

export function getStatusStyle(status: string) {
  return (
    STATUS_BADGE_MAP[status as LeadStatus] || {
      bg: 'bg-slate-100',
      text: 'text-slate-700',
      dot: 'bg-slate-400',
      border: 'border-slate-200',
    }
  );
}

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length < 6) return phone;
  return `${phone.slice(0, Math.max(0, phone.length - 5))}••••${phone.slice(-2)}`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  // SQLite datetime('now') emits UTC as "YYYY-MM-DD HH:MM:SS" without timezone info
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(iso)
    ? `${iso.replace(' ', 'T')}Z`
    : iso;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
