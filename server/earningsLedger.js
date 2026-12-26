export async function removeUnpaidConversionIncentives(db, leadId, actorId = null) {
    const unpaidRows = await db.prepare(`
        SELECT id
        FROM recruiter_earnings
        WHERE lead_id = ? AND status IN ('pending', 'eligible')
        FOR UPDATE
    `).all(String(leadId));
    if (unpaidRows.length === 0)
        return 0;
    const earningIds = unpaidRows.map((row) => String(row.id));
    const placeholders = earningIds.map(() => '?').join(',');
    const affectedRequests = await db.prepare(`
        SELECT DISTINCT r.id
        FROM payout_requests r
        JOIN payout_request_items i ON i.payout_request_id = r.id
        WHERE i.source_type = 'conversion'
          AND i.source_id IN (${placeholders})
          AND r.status IN ('pending', 'approved')
    `).all(...earningIds);
    for (const request of affectedRequests) {
        const reason = `Automatically rejected because candidate incentive ${String(leadId)} was removed after candidate rejection.`;
        await db.prepare(`
            UPDATE payout_requests
            SET status = 'rejected',
                reviewed_by = COALESCE(?, reviewed_by),
                reviewed_at = CURRENT_TIMESTAMP(3),
                notes = CASE WHEN notes = '' THEN ? ELSE CONCAT(notes, '\\n', ?) END,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ? AND status IN ('pending', 'approved')
        `).run(actorId, reason, reason, String(request.id));
    }
    const result = await db.prepare(`
        DELETE FROM recruiter_earnings
        WHERE lead_id = ? AND status IN ('pending', 'eligible')
    `).run(String(leadId));
    return Number(result.changes || 0);
}
