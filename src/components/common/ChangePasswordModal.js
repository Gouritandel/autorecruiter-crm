import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { Lock, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { portalApi } from '../../services/dataProvider';
export function ChangePasswordModal({ open, onClose }) {
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [success, setSuccess] = useState(false);
    if (!open)
        return null;
    const handleSubmit = async (e) => {
        e.preventDefault();
        setError(null);
        if (newPassword.length < 8) {
            setError('New password must be at least 8 characters long.');
            return;
        }
        if (newPassword !== confirmPassword) {
            setError('New password and confirmation do not match.');
            return;
        }
        setSaving(true);
        try {
            await portalApi.changePassword(currentPassword, newPassword);
            setSuccess(true);
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
            setTimeout(() => {
                setSuccess(false);
                onClose();
            }, 1200);
        }
        catch (err) {
            setError(err.message);
        }
        finally {
            setSaving(false);
        }
    };
    return (_jsx("div", { className: "fixed inset-0 z-50 flex items-start justify-center bg-[#17283d]/60 p-4 backdrop-blur-xs", onClick: onClose, children: _jsxs("div", { className: "w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between border-b border-slate-100 pb-4", children: [_jsxs("div", { className: "flex items-center gap-2.5", children: [_jsx("div", { className: "flex h-9 w-9 items-center justify-center rounded-lg bg-[#26374b] text-white", children: _jsx(Lock, { className: "h-4 w-4" }) }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "Security & Password" }), _jsx("p", { className: "text-xs text-slate-500", children: "Update your portal access credentials" })] })] }), _jsx("button", { onClick: onClose, className: "rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700", children: _jsx(X, { className: "h-4 w-4" }) })] }), _jsxs("form", { onSubmit: handleSubmit, className: "mt-5 space-y-4", children: [error && (_jsxs("div", { className: "flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700", children: [_jsx(AlertCircle, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: error })] })), success && (_jsxs("div", { className: "flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700", children: [_jsx(CheckCircle2, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: "Password updated securely." })] })), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Current Password" }), _jsx("input", { type: "password", required: true, value: currentPassword, onChange: (e) => setCurrentPassword(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "New Password (min 8 chars)" }), _jsx("input", { type: "password", required: true, minLength: 8, value: newPassword, onChange: (e) => setNewPassword(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Confirm New Password" }), _jsx("input", { type: "password", required: true, minLength: 8, value: confirmPassword, onChange: (e) => setConfirmPassword(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none" })] }), _jsxs("div", { className: "flex justify-end gap-2 pt-2", children: [_jsx("button", { type: "button", onClick: onClose, className: "rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50", children: "Cancel" }), _jsx("button", { type: "submit", disabled: saving, className: "rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3d5d85] disabled:opacity-60", children: saving ? 'Updating...' : 'Update Password' })] })] })] }) }));
}
