import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
const ACCENT_MAP = {
    navy: 'bg-gradient-to-br from-[#26374b] to-[#607da8] text-white shadow-md shadow-navy-900/20',
    blue: 'bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-md shadow-blue-600/25',
    emerald: 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shadow-emerald-600/25',
    amber: 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-amber-500/25',
    violet: 'bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-md shadow-violet-600/25',
    cyan: 'bg-gradient-to-br from-cyan-500 to-blue-500 text-white shadow-md shadow-cyan-600/25',
};
const BAR_MAP = {
    navy: 'bg-gradient-to-r from-[#26374b] to-[#7d94b4]',
    blue: 'bg-gradient-to-r from-blue-500 to-indigo-500',
    emerald: 'bg-gradient-to-r from-emerald-500 to-teal-500',
    amber: 'bg-gradient-to-r from-amber-400 to-orange-500',
    violet: 'bg-gradient-to-r from-violet-500 to-purple-500',
    cyan: 'bg-gradient-to-r from-cyan-500 to-blue-500',
};
const VALUE_TINT = {
    navy: 'text-[#26374b]',
    blue: 'text-[#26374b]',
    emerald: 'text-emerald-700',
    amber: 'text-amber-600',
    violet: 'text-violet-700',
    cyan: 'text-cyan-700',
};
export function KpiCard({ label, value, subtitle, icon: Icon, accent = 'navy', progress, onClick }) {
    return (_jsxs("div", { onClick: onClick, className: `group rounded-xl border border-slate-200/80 bg-white p-4 shadow-xs transition-all duration-300 hover:-translate-y-1 hover:border-blue-200 hover:shadow-xl hover:shadow-indigo-950/5 ${onClick ? 'cursor-pointer' : ''}`, children: [_jsxs("div", { className: "flex items-start justify-between gap-3", children: [_jsxs("div", { className: "min-w-0", children: [_jsx("p", { className: "text-xs font-semibold tracking-wide text-slate-500 uppercase", children: label }), _jsx("p", { className: `mt-1.5 font-display text-xl font-extrabold tracking-tight ${VALUE_TINT[accent]}`, children: value }), subtitle && _jsx("p", { className: "mt-0.5 truncate text-xs text-slate-500", children: subtitle })] }), _jsx("div", { className: `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 ${ACCENT_MAP[accent]}`, children: _jsx(Icon, { className: "h-4 w-4" }) })] }), typeof progress === 'number' && (_jsx("div", { className: "mt-3", children: _jsx("div", { className: "h-1.5 w-full overflow-hidden rounded-full bg-slate-100", children: _jsx("div", { className: `h-full rounded-full transition-all duration-700 ${BAR_MAP[accent]}`, style: { width: `${Math.min(100, Math.max(0, progress))}%` } }) }) }))] }));
}
