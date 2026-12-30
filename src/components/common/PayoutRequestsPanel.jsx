import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Download, Wallet, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';

const formatAmount = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;
const formatPaise = (amount) => `₹${(Number(amount || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

export function PayoutRequestsPanel() {
    const { user } = useAuth();
    const [requests, setRequests] = useState([]);
    const [availableAmount, setAvailableAmount] = useState(0);
    const [amount, setAmount] = useState('');
    const [breakdown, setBreakdown] = useState(null);
    const [details, setDetails] = useState(null);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [deductionSettings, setDeductionSettings] = useState({ tds_percent: '2', platform_fee_percent: '0.02' });
    const [detailsForm, setDetailsForm] = useState({
        payout_method: 'bank',
        pan_name: '',
        pan_number: '',
        bank_name: '',
        bank_account_name: '',
        bank_account_number: '',
        bank_ifsc: '',
        bank_branch: '',
        upi_id: '',
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const canRequest = user?.role === 'recruiter';
    const canReview = ['admin', 'team_lead'].includes(user?.role);
    const canApprove = user?.role === 'admin';

    const refresh = useCallback(async () => {
        const nextRequests = await portalApi.getPayoutRequests();
        setRequests(nextRequests);
        if (canRequest) {
            const [earnings, payoutDetails] = await Promise.all([
                portalApi.getEarnings(),
                portalApi.getPayoutDetails(),
            ]);
            setAvailableAmount(Number(earnings?.summary?.availableForWithdrawal || 0));
            setDetails(payoutDetails);
        }
        setError('');
    }, [canRequest]);

    useEffect(() => {
        refresh().catch((cause) => setError(cause.message || 'Unable to load withdrawal data.'));
        const interval = window.setInterval(refresh, 15000);
        return () => window.clearInterval(interval);
    }, [refresh]);

    useEffect(() => {
        if (user?.role !== 'admin') return;
        portalApi.getSettings()
            .then((settings) => setDeductionSettings({
                tds_percent: String(settings.tds_percent ?? '2'),
                platform_fee_percent: String(settings.platform_fee_percent ?? '0.02'),
            }))
            .catch((cause) => setError(cause.message || 'Unable to load deduction settings.'));
    }, [user?.role]);

    useEffect(() => {
        const rupees = Number(amount);
        if (!Number.isSafeInteger(rupees) || rupees <= 0) {
            setBreakdown(null);
            return;
        }
        portalApi.previewPayout(rupees).then(setBreakdown).catch(() => setBreakdown(null));
    }, [amount]);

    const submitDetails = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try {
            await portalApi.updatePayoutDetails(detailsForm);
            await refresh();
            setDetailsOpen(false);
        } catch (cause) {
            setError(cause.message || 'Unable to save payout details.');
        } finally {
            setBusy(false);
        }
    };

    const openPayoutDetails = () => {
        setDetailsForm({
            payout_method: details?.payout_method || 'bank',
            pan_name: details?.pan_name || '',
            pan_number: details?.pan_number || '',
            bank_name: details?.bank_name || '',
            bank_account_name: details?.bank_account_name || '',
            bank_account_number: details?.bank_account_number || '',
            bank_ifsc: details?.bank_ifsc || '',
            bank_branch: details?.bank_branch || '',
            upi_id: details?.upi_id || '',
        });
        setDetailsOpen(true);
    };

    const requestWithdrawal = async (event) => {
        event.preventDefault();
        if (!details?.payout_verified) {
            openPayoutDetails();
            setError('Submit and verify payout details before requesting a withdrawal.');
            return;
        }
        if (!window.confirm(`Confirm withdrawal of ${formatAmount(amount)}? TDS and platform fees will be deducted automatically.`)) return;
        setBusy(true);
        setError('');
        try {
            await portalApi.createPayoutRequest({ amount: Number(amount) });
            setAmount('');
            setBreakdown(null);
            await refresh();
        } catch (cause) {
            setError(cause.message || 'Unable to submit withdrawal request.');
        } finally {
            setBusy(false);
        }
    };

    const reviewRequest = async (request, status) => {
        if (!window.confirm(`${status === 'approved' ? 'Approve' : 'Reject'} withdrawal request ${request.id}?`)) return;
        setBusy(true);
        setError('');
        try {
            await portalApi.updatePayoutRequest(request.id, { status });
            await refresh();
        } catch (cause) {
            setError(cause.message || 'Unable to update payout request.');
        } finally {
            setBusy(false);
        }
    };

    const saveDeductionSettings = async (event) => {
        event.preventDefault();
        const tds = Number(deductionSettings.tds_percent);
        const fee = Number(deductionSettings.platform_fee_percent);
        if (!Number.isFinite(tds) || tds < 0 || tds > 100 || !Number.isFinite(fee) || fee < 0 || fee > 100) {
            setError('Enter valid percentage values from 0 to 100.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            await portalApi.updateSettings({
                tds_percent: String(tds),
                platform_fee_percent: String(fee),
            });
        } catch (cause) {
            setError(cause.message || 'Unable to save deduction settings.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#26374b]">
                        <Wallet className="h-4 w-4 text-blue-600" />
                        {canReview ? 'Incentive Withdrawal & Payouts' : 'Request a Withdrawal'}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                        {canRequest ? `Available to withdraw: ${formatAmount(availableAmount)}` : 'Approve or reject verified withdrawal requests.'}
                    </p>
                </div>
                {canRequest && (
                    <button type="button" onClick={openPayoutDetails} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">
                        {details?.payout_verified ? 'Verified Payout Details' : 'Add Payout Details'}
                    </button>
                )}
            </div>

            {user?.role === 'admin' && (
                <form onSubmit={saveDeductionSettings} className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <label className="text-[11px] font-semibold text-slate-600">TDS (%)
                        <input type="number" min="0" max="100" step="0.01" value={deductionSettings.tds_percent}
                            onChange={(event) => setDeductionSettings({ ...deductionSettings, tds_percent: event.target.value })}
                            className="mt-1 block w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs" />
                    </label>
                    <label className="text-[11px] font-semibold text-slate-600">Platform Fee (%)
                        <input type="number" min="0" max="100" step="0.001" value={deductionSettings.platform_fee_percent}
                            onChange={(event) => setDeductionSettings({ ...deductionSettings, platform_fee_percent: event.target.value })}
                            className="mt-1 block w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs" />
                    </label>
                    <button type="submit" disabled={busy} className="rounded-lg bg-[#26374b] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                        Save deduction rates
                    </button>
                </form>
            )}

            {canRequest && (
                <form onSubmit={requestWithdrawal} className="mt-4">
                    <div className="flex flex-wrap items-end gap-2">
                        <label className="text-xs font-semibold text-slate-600">
                            Amount (₹)
                            <input type="number" min="1" step="1" max={availableAmount} required value={amount}
                                onChange={(event) => setAmount(event.target.value)} disabled={busy || availableAmount <= 0}
                                className="mt-1 block w-48 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                        </label>
                        <button type="submit" disabled={busy || availableAmount <= 0} className="rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                            {busy ? 'Submitting…' : 'Request Withdrawal'}
                        </button>
                    </div>
                    {breakdown && (
                        <div className="mt-3 grid max-w-xl grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
                            <p>Gross<strong className="mt-1 block">{formatPaise(breakdown.grossAmountPaise)}</strong></p>
                            <p>TDS<strong className="mt-1 block text-amber-700">{formatPaise(breakdown.tdsAmountPaise)}</strong></p>
                            <p>Platform Fee ({Number(breakdown.platformFeePercent ?? 0.02)}%)<strong className="mt-1 block text-amber-700">{formatPaise(breakdown.platformFeePaise)}</strong></p>
                            <p>Net Payable<strong className="mt-1 block text-emerald-700">{formatPaise(breakdown.netAmountPaise)}</strong></p>
                        </div>
                    )}
                </form>
            )}
            {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}

            {detailsOpen && canRequest && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setDetailsOpen(false)}>
                    <form onSubmit={submitDetails} onClick={(event) => event.stopPropagation()} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
                        <h3 className="font-display text-sm font-bold text-[#26374b]">Withdrawal / Payout Details</h3>
                        <p className="mt-1 text-[11px] text-slate-500">Recruiter/Candidate ID: {details?.id || user?.id} · Name: {details?.full_name || user?.full_name}</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            <label className="text-[11px] font-semibold text-slate-600">PAN Holder Name
                                <input required value={detailsForm.pan_name || ''} onChange={(event) => setDetailsForm({ ...detailsForm, pan_name: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 text-xs" placeholder="Name as on PAN" />
                            </label>
                            <label className="text-[11px] font-semibold text-slate-600">PAN Number
                                <input required maxLength={10} value={detailsForm.pan_number || ''} onChange={(event) => setDetailsForm({ ...detailsForm, pan_number: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} className="mt-1 w-full rounded-lg border px-3 py-2 text-xs uppercase" placeholder="ABCDE1234F" />
                            </label>
                        </div>
                        <select value={detailsForm.payout_method || 'bank'} onChange={(event) => setDetailsForm({ ...detailsForm, payout_method: event.target.value })} className="mt-3 w-full rounded-lg border px-3 py-2 text-xs">
                            <option value="bank">Bank Account</option><option value="upi">UPI</option>
                        </select>
                        {detailsForm.payout_method === 'upi' ? (
                            <input required value={detailsForm.upi_id || ''} onChange={(event) => setDetailsForm({ ...detailsForm, upi_id: event.target.value })} placeholder="UPI ID" className="mt-3 w-full rounded-lg border px-3 py-2 text-xs" />
                        ) : (
                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                <input required value={detailsForm.bank_name || ''} onChange={(event) => setDetailsForm({ ...detailsForm, bank_name: event.target.value })} placeholder="Bank name" className="rounded-lg border px-3 py-2 text-xs" />
                                <input required value={detailsForm.bank_branch || ''} onChange={(event) => setDetailsForm({ ...detailsForm, bank_branch: event.target.value })} placeholder="Branch name" className="rounded-lg border px-3 py-2 text-xs" />
                                <input required value={detailsForm.bank_account_name || ''} onChange={(event) => setDetailsForm({ ...detailsForm, bank_account_name: event.target.value })} placeholder="Account holder name" className="rounded-lg border px-3 py-2 text-xs" />
                                <input required value={detailsForm.bank_account_number || ''} onChange={(event) => setDetailsForm({ ...detailsForm, bank_account_number: event.target.value.replace(/[^0-9]/g, '') })} placeholder="Account number" className="rounded-lg border px-3 py-2 text-xs" />
                                <input required value={detailsForm.bank_ifsc || ''} onChange={(event) => setDetailsForm({ ...detailsForm, bank_ifsc: event.target.value.toUpperCase() })} placeholder="IFSC" className="sm:col-span-2 rounded-lg border px-3 py-2 text-xs" />
                            </div>
                        )}
                        <p className="mt-3 text-[11px] text-slate-500">Submitted details remain unverified until an Admin verifies them with the Razorpay fund account.</p>
                        <div className="mt-4 flex justify-end gap-2">
                            <button type="button" onClick={() => setDetailsOpen(false)} className="rounded-lg border px-3 py-2 text-xs font-semibold">Cancel</button>
                            <button type="submit" disabled={busy} className="rounded-lg bg-[#26374b] px-3 py-2 text-xs font-semibold text-white">{busy ? 'Saving…' : 'Save for Verification'}</button>
                        </div>
                    </form>
                </div>
            )}

            <div className="mt-4 space-y-2">
                {requests.map((request) => (
                    <article key={request.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <p className="text-xs font-bold text-slate-700">
                                    {canReview ? `${request.recruiter_name} · ` : ''}{formatAmount(request.amount)}
                                    <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">{request.status}</span>
                                </p>
                                <p className="mt-1 text-[11px] text-slate-500">
                                    Requested {new Date(request.requested_at).toLocaleDateString()} · Net {formatPaise(request.net_amount_paise)}
                                </p>
                                {canReview && (
                                    <div className="mt-2 rounded-md border border-slate-200 bg-white p-2 text-[11px] text-slate-600">
                                        <p><strong>Recruiter/Candidate ID:</strong> {request.recruiter_id}</p>
                                        <p><strong>PAN:</strong> {request.requester_pan_name || '—'} · {request.requester_pan_number || '—'}</p>
                                        {request.requester_upi_id ? (
                                            <p><strong>UPI:</strong> {request.requester_upi_id}</p>
                                        ) : (
                                            <>
                                                <p><strong>Bank:</strong> {request.requester_bank_name || '—'} · {request.requester_bank_branch || '—'}</p>
                                                <p><strong>Account Holder:</strong> {request.requester_bank_account_name || '—'}</p>
                                                <p><strong>Account / IFSC:</strong> {request.requester_bank_account_number || '—'} / {request.requester_bank_ifsc || '—'}</p>
                                            </>
                                        )}
                                        {request.items?.some((item) => item.candidate_name) && (
                                            <p><strong>Candidate:</strong> {request.items.filter((item) => item.candidate_name).map((item) => `${item.candidate_name} (${item.candidate_id})`).join(', ')}</p>
                                        )}
                                    </div>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {request.status === 'paid' && <button type="button" onClick={() => portalApi.downloadPayoutDocument(request.id, 'receipt')} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold"><Download className="h-3 w-3" /> Receipt</button>}
                                {['approved', 'processing', 'paid'].includes(request.status) && <button type="button" onClick={() => portalApi.downloadPayoutDocument(request.id, 'invoice')} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold"><Download className="h-3 w-3" /> Invoice</button>}
                                <button type="button" onClick={() => portalApi.downloadPayoutDocument(request.id, 'statement')} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold"><Download className="h-3 w-3" /> Statement</button>
                                {canApprove && ['pending', 'approved'].includes(request.status) && (
                                    <>
                                        {request.status === 'pending' && <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'approved')} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white"><CheckCircle2 className="h-3 w-3" /> Approve</button>}
                                        <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'rejected')} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white"><XCircle className="h-3 w-3" /> Reject</button>
                                    </>
                                )}
                            </div>
                        </div>
                        {['pending', 'approved', 'processing'].includes(request.status) && <p className="mt-2 flex items-center gap-1 text-[10px] text-amber-700"><Clock className="h-3 w-3" /> {request.status === 'processing' ? 'Razorpay payout is processing.' : 'Amount reserved while review is in progress.'}</p>}
                    </article>
                ))}
                {requests.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">No withdrawal requests yet.</p>}
            </div>
        </section>
    );
}
