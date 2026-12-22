import type { LucideIcon } from 'lucide-react';

interface KpiCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  accent?: 'navy' | 'blue' | 'emerald' | 'amber' | 'violet' | 'cyan';
  progress?: number;
  onClick?: () => void;
}

const ACCENT_MAP = {
  navy: 'bg-gradient-to-br from-[#0a192f] to-[#1b365d] text-white shadow-md shadow-navy-900/20',
  blue: 'bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-md shadow-blue-600/25',
  emerald: 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shadow-emerald-600/25',
  amber: 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-amber-500/25',
  violet: 'bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-md shadow-violet-600/25',
  cyan: 'bg-gradient-to-br from-cyan-500 to-blue-500 text-white shadow-md shadow-cyan-600/25',
};

const BAR_MAP = {
  navy: 'bg-gradient-to-r from-[#0a192f] to-[#234982]',
  blue: 'bg-gradient-to-r from-blue-500 to-indigo-500',
  emerald: 'bg-gradient-to-r from-emerald-500 to-teal-500',
  amber: 'bg-gradient-to-r from-amber-400 to-orange-500',
  violet: 'bg-gradient-to-r from-violet-500 to-purple-500',
  cyan: 'bg-gradient-to-r from-cyan-500 to-blue-500',
};

const VALUE_TINT: Record<string, string> = {
  navy: 'text-[#0a192f]',
  blue: 'text-[#0a192f]',
  emerald: 'text-emerald-700',
  amber: 'text-amber-600',
  violet: 'text-violet-700',
  cyan: 'text-cyan-700',
};

export function KpiCard({ label, value, subtitle, icon: Icon, accent = 'navy', progress, onClick }: KpiCardProps) {
  return (
    <div
      onClick={onClick}
      className={`group rounded-xl border border-slate-200/80 bg-white p-4 shadow-xs transition-all duration-300 hover:-translate-y-1 hover:border-blue-200 hover:shadow-xl hover:shadow-indigo-950/5 ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</p>
          <p className={`mt-1.5 font-display text-xl font-extrabold tracking-tight ${VALUE_TINT[accent]}`}>{value}</p>
          {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 ${ACCENT_MAP[accent]}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      {typeof progress === 'number' && (
        <div className="mt-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all duration-700 ${BAR_MAP[accent]}`}
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
