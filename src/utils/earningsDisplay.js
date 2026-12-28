const installmentNote = /\s*[—-]\s*installment\s+\d+\/\d+;\s*eligible\s+\d+\s+days after the candidate joins/gi;

function combinedStatus(items) {
    const statuses = items.map((item) => String(item.status || 'pending'));
    if (statuses.every((status) => status === 'paid'))
        return 'paid';
    if (statuses.includes('paid'))
        return 'partially paid';
    if (statuses.every((status) => status === statuses[0]))
        return statuses[0];
    if (statuses.includes('pending'))
        return 'partially eligible';
    if (statuses.includes('approved'))
        return 'approved';
    return 'eligible';
}

export function combineConversionEarnings(items) {
    const combined = [];
    const grouped = new Map();

    for (const item of items) {
        if (!item.lead_id || item.incentive_type === 'login_bonus') {
            combined.push(item);
            continue;
        }

        const key = `${item.lead_id}:${item.incentive_type}`;
        const existing = grouped.get(key);
        if (!existing) {
            const note = String(item.notes || '').replace(installmentNote, '').trim();
            const group = {
                ...item,
                notes: note,
                _installments: [item],
            };
            grouped.set(key, group);
            combined.push(group);
            continue;
        }

        existing._installments.push(item);
        existing.amount += Number(item.amount || 0);
        existing.available_amount += Number(item.available_amount || 0);
        existing.reserved_amount += Number(item.reserved_amount || 0);
        existing.withdrawn_amount += Number(item.withdrawn_amount || 0);
        existing.status = combinedStatus(existing._installments);
        existing.created_at = String(item.created_at || '') > String(existing.created_at || '')
            ? item.created_at
            : existing.created_at;
        const note = String(item.notes || '').replace(installmentNote, '').trim();
        if (note && !existing.notes.split(' · ').includes(note))
            existing.notes = existing.notes ? `${existing.notes} · ${note}` : note;
    }

    return combined.map(({ _installments, ...item }) => item);
}
