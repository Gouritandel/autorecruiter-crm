import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { getStatusStyle } from '../../utils/statusStyles';
export function StatusBadge({ status }) {
    const s = getStatusStyle(status);
    return (_jsxs("span", { className: `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${s.bg} ${s.text} ${s.border}`, children: [_jsx("span", { className: `h-1.5 w-1.5 rounded-full ${s.dot}` }), status] }));
}
