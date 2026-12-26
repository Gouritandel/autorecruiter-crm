import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { Lock, Mail, Eye, EyeOff, AlertCircle, User, Phone, ArrowRight, } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
export function LoginPage() {
    const { login, setupInitialAdmin, needsInitialSetup, sessionNotice, clearSessionNotice } = useAuth();
    const [fullName, setFullName] = useState('');
    const [phone, setPhone] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPw, setShowPw] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState(null);
    const handleSubmit = async (e) => {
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
            }
            else {
                await login(email.trim(), password);
            }
        }
        catch (err) {
            setError(err.message);
        }
        finally {
            setSubmitting(false);
        }
    };
    return (_jsxs("main", { className: "relative grid min-h-screen place-items-center overflow-hidden bg-[#f2f7fd] px-4 py-10 sm:px-6", children: [_jsx("div", { "aria-hidden": "true", className: "pointer-events-none absolute -left-28 -top-32 h-96 w-96 rounded-full bg-blue-200/55 blur-3xl" }), _jsx("div", { "aria-hidden": "true", className: "pointer-events-none absolute -bottom-36 -right-28 h-[28rem] w-[28rem] rounded-full bg-indigo-100/70 blur-3xl" }), _jsxs("div", { className: "relative w-full max-w-[440px] animate-fade-up", children: [_jsxs("header", { className: "mb-6 flex items-center justify-center gap-3 sm:justify-start", children: [_jsx("div", { className: "flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-700 to-indigo-500 font-display text-lg font-extrabold text-white shadow-lg shadow-blue-900/20 ring-1 ring-white/80 transition-transform duration-300 hover:-rotate-3 hover:scale-105", children: "AR" }), _jsxs("div", { children: [_jsx("p", { className: "font-display text-lg font-bold tracking-tight text-slate-900", children: "Autorecruiter" }), _jsx("p", { className: "text-xs text-slate-500", children: "Recruitment workspace" })] })] }), _jsxs("section", { className: "rounded-3xl border border-white/90 bg-white/95 p-6 shadow-[0_24px_70px_-35px_rgba(45,76,122,0.2)] ring-1 ring-blue-100/80 backdrop-blur-sm sm:p-9", children: [_jsxs("div", { className: "mb-7", children: [_jsx("p", { className: "text-xs font-semibold uppercase tracking-[0.16em] text-blue-700", children: needsInitialSetup ? 'First-time setup' : 'Sign in' }), _jsx("h1", { className: "mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl", children: needsInitialSetup ? 'Create your admin account' : 'Welcome back' }), _jsx("p", { className: "mt-2 text-sm leading-5 text-slate-500", children: needsInitialSetup
                                            ? 'Create the first administrator account to get started.'
                                            : 'Enter your work email and password to continue.' })] }), sessionNotice && (_jsxs("div", { role: "status", className: "mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900", children: [_jsx(AlertCircle, { className: "mt-0.5 h-4 w-4 shrink-0" }), _jsx("span", { children: sessionNotice })] })), !needsInitialSetup && (_jsx("p", { className: "mb-5 rounded-xl bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-900", children: "Need access? Ask your administrator to create an account." })), error && (_jsxs("div", { role: "alert", className: "mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800", children: [_jsx(AlertCircle, { className: "mt-0.5 h-4 w-4 shrink-0" }), _jsx("span", { children: error })] })), _jsxs("form", { onSubmit: handleSubmit, className: "space-y-5", children: [needsInitialSetup && (_jsxs(_Fragment, { children: [_jsxs("div", { children: [_jsx("label", { htmlFor: "admin-name", className: "mb-1.5 block text-sm font-medium text-slate-700", children: "Administrator name" }), _jsxs("div", { className: "relative", children: [_jsx(User, { className: "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" }), _jsx("input", { id: "admin-name", type: "text", autoComplete: "name", required: true, placeholder: "Your full name", value: fullName, onChange: (e) => setFullName(e.target.value), className: "w-full rounded-xl border border-blue-100 bg-white py-3 pl-10 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100" })] })] }), _jsxs("div", { children: [_jsxs("label", { htmlFor: "admin-phone", className: "mb-1.5 block text-sm font-medium text-slate-700", children: ["Phone ", _jsx("span", { className: "font-normal text-slate-400", children: "optional" })] }), _jsxs("div", { className: "relative", children: [_jsx(Phone, { className: "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" }), _jsx("input", { id: "admin-phone", type: "tel", autoComplete: "tel", placeholder: "+91", value: phone, onChange: (e) => setPhone(e.target.value), className: "w-full rounded-xl border border-blue-100 bg-white py-3 pl-10 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100" })] })] })] })), _jsxs("div", { children: [_jsx("label", { htmlFor: "work-email", className: "mb-1.5 block text-sm font-medium text-slate-700", children: "Work email" }), _jsxs("div", { className: "relative", children: [_jsx(Mail, { className: "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" }), _jsx("input", { id: "work-email", type: "email", autoComplete: "email", required: true, placeholder: "you@company.com", value: email, onChange: (e) => setEmail(e.target.value), className: "w-full rounded-xl border border-blue-100 bg-white py-3 pl-10 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100" })] })] }), _jsxs("div", { children: [_jsxs("div", { className: "mb-1.5 flex items-center justify-between", children: [_jsx("label", { htmlFor: "account-password", className: "block text-sm font-medium text-slate-700", children: "Password" }), needsInitialSetup && _jsx("span", { className: "text-xs text-slate-400", children: "8 characters minimum" })] }), _jsxs("div", { className: "relative", children: [_jsx(Lock, { className: "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" }), _jsx("input", { id: "account-password", type: showPw ? 'text' : 'password', autoComplete: needsInitialSetup ? 'new-password' : 'current-password', required: true, minLength: needsInitialSetup ? 8 : undefined, placeholder: "Enter your password", value: password, onChange: (e) => setPassword(e.target.value), className: "w-full rounded-xl border border-blue-100 bg-white py-3 pl-10 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100" }), _jsx("button", { type: "button", onClick: () => setShowPw((s) => !s), className: "absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-200", "aria-label": showPw ? 'Hide password' : 'Show password', "aria-pressed": showPw, children: showPw ? _jsx(EyeOff, { className: "h-4 w-4" }) : _jsx(Eye, { className: "h-4 w-4" }) })] })] }), _jsxs("button", { type: "submit", disabled: submitting, "aria-busy": submitting, className: "group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-700 to-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-800/20 transition-all duration-300 hover:-translate-y-0.5 hover:from-blue-800 hover:to-indigo-700 hover:shadow-xl hover:shadow-blue-800/20 focus:outline-none focus:ring-4 focus:ring-blue-200 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60", children: [submitting
                                                ? needsInitialSetup
                                                    ? 'Creating admin account...'
                                                    : 'Signing you in...'
                                                : needsInitialSetup
                                                    ? 'Create admin account'
                                                    : 'Sign in', !submitting && _jsx(ArrowRight, { className: "h-4 w-4 transition-transform group-hover:translate-x-0.5" })] })] })] }), _jsx("p", { className: "mt-5 text-center text-xs text-slate-500", children: "Secure access for your recruitment team" })] })] }));
}
