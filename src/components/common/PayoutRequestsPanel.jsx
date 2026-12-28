import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Wallet, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';

const formatAmount = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

export function PayoutRequestsPanel() {
    const { user } = useAuth();
    const [requests, setRequests] = useState([]);
    const [availableAmount, setAvailableAmount] = useState(0);
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const canRequest = user?.role === 'recruiter';
    const canReview = ['admin', 'team_lead'].includes(user?.role);

    const refresh = useCallback(async () => {
        const [nextRequests, earnings] = await Promise.all([
            portalApi.getPayoutRequests(),
            canRequest ? portalApi.getEarnings() : Promise.resolve(null),
        ]);
        setRequests(nextRequests);
        setAvailableAmount(Number(earnings?.summary?.availableForWithdrawal || 0));
        setError('');
    }, [canRequest]);

    useEffect(() => {
        const load = () => refresh().catch((cause) => setError(cause.message || 'Unable to load payout requests.'));
        load();
        const interval = window.setInterval(load, 15000);
        return () => window.clearInterval(interval);
    }, [refresh]);

    const requestWithdrawal = async (event) => {
        event.preventDefault();
        setError('');
        setBusy(true);
        try {
            await portalApi.createPayoutRequest({ amount: Number(amount) });
            setAmount('');
            await refresh();
        }
        catch (cause) {
            setError(cause.message || 'Unable to submit withdrawal request.');
        }
        finally {
            setBusy(false);
        }
    };

    const reviewRequest = async (request, status) => {
        if (status === 'paid' && !window.confirm(`Confirm that ${formatAmount(request.amount)} has been manually transferred?`))
            return;
        setError('');
        setBusy(true);
        try {
            await portalApi.updatePayoutRequest(request.id, { status });
            await refresh();
        }
        catch (cause) {
            setError(cause.message || 'Unable to update payout request.');
        }
        finally {
            setBusy(false);
        }
    };

    return (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#26374b]">
                        <Wallet className="h-4 w-4 text-blue-600" />
                        {canReview ? 'Withdrawal Requests' : 'Request a Withdrawal'}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                        {canRequest
                            ? `Available to withdraw: ${formatAmount(availableAmount)}. Request any amount from your vested balance.`
                            : 'Review requests and record payment after manually transferring funds.'}
                    </p>
                </div>
            </div>

            {canRequest && (
                <form onSubmit={requestWithdrawal} className="mt-4 flex flex-wrap items-end gap-2">
                    <label className="text-xs font-semibold text-slate-600">
                        Amount (₹)
                        <input
                            type="number"
                            min="1"
                            step="1"
                            max={availableAmount}
                            required
                            value={amount}
                            onChange={(event) => setAmount(event.target.value)}
                            disabled={busy || availableAmount <= 0}
                            className="mt-1 block w-48 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                            placeholder="Enter amount"
                        />
                    </label>
                    <button
                        type="submit"
                        disabled={busy || availableAmount <= 0}
                        className="rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {busy ? 'Submitting…' : 'Request Withdrawal'}
                    </button>
                </form>
            )}
            {canRequest && availableAmount <= 0 && (
                <p className="mt-2 text-xs text-amber-700">
                    You can enter an amount once your eligible balance is above ₹0. Conversion incentives become withdrawable after the candidate joins and completes the vesting period.
                </p>
            )}

            {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}

            <div className="mt-4 space-y-2">
                {requests.map((request) => (
                    <article key={request.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <p className="text-xs font-bold text-slate-700">
                                    {canReview ? `${request.recruiter_name} · ` : ''}{formatAmount(request.amount)}
                                    <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                                        {request.status}
                                    </span>
                                </p>
                                <p className="mt-1 text-[11px] text-slate-500">
                                    Requested {new Date(request.requested_at).toLocaleDateString()} · allocated across {request.items.length} earning{request.items.length === 1 ? '' : 's'}
                                </p>
                                {request.notes && <p className="mt-1 text-[11px] text-slate-600">{request.notes}</p>}
                            </div>
                            {canReview && request.status !== 'rejected' && request.status !== 'paid' && (
                                <div className="flex flex-wrap gap-2">
                                    {request.status === 'pending' && (
                                        <>
                                            <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'approved')} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
                                                <CheckCircle2 className="h-3 w-3" /> Approve
                                            </button>
                                            <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'rejected')} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
                                                <XCircle className="h-3 w-3" /> Reject
                                            </button>
                                        </>
                                    )}
                                    {request.status === 'approved' && (
                                        <>
                                            <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'paid')} className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
                                                <Wallet className="h-3 w-3" /> Record Paid
                                            </button>
                                            <button type="button" disabled={busy} onClick={() => reviewRequest(request, 'rejected')} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
                                                <XCircle className="h-3 w-3" /> Reject
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                        {['pending', 'approved'].includes(request.status) && <p className="mt-2 flex items-center gap-1 text-[10px] text-amber-700"><Clock className="h-3 w-3" /> {request.status === 'approved' ? 'Approved; reserved until payment is recorded.' : 'This amount is reserved while the request is reviewed.'}</p>}
                    </article>
                ))}
                {requests.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">No withdrawal requests yet.</p>}
            </div>
        </section>
    );
}
