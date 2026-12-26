export const VALID_LEAD_STATUSES = [
    'New Lead',
    'Contacted',
    'Not Reachable',
    'Interested',
    'Not Interested',
    'Follow-up',
    'Interview Scheduled',
    'Submitted to Client',
    'Selected',
    'Offer Released',
    'Joined',
    'Rejected',
];
export function normalizeLeadPhone(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91'))
        return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0'))
        return digits.slice(1);
    return digits.slice(-10);
}
export function isValidLeadTransition(fromStatus, toStatus, role) {
    if (fromStatus === toStatus)
        return true;
    if (role === 'admin')
        return true;
    if (fromStatus === 'Joined' || fromStatus === 'Rejected')
        return false;
    const allowed = {
        'New Lead': ['Contacted', 'Not Reachable', 'Interested', 'Not Interested', 'Follow-up', 'Interview Scheduled', 'Rejected'],
        'Contacted': ['Not Reachable', 'Interested', 'Not Interested', 'Follow-up', 'Interview Scheduled', 'Rejected'],
        'Not Reachable': ['Contacted', 'Interested', 'Not Interested', 'Follow-up', 'Interview Scheduled', 'Rejected'],
        'Interested': ['Follow-up', 'Interview Scheduled', 'Submitted to Client', 'Selected', 'Offer Released', 'Joined', 'Rejected'],
        'Not Interested': ['Follow-up', 'Rejected'],
        'Follow-up': ['Contacted', 'Not Reachable', 'Interested', 'Not Interested', 'Interview Scheduled', 'Rejected'],
        'Interview Scheduled': ['Follow-up', 'Submitted to Client', 'Selected', 'Offer Released', 'Joined', 'Rejected'],
        'Submitted to Client': ['Interview Scheduled', 'Selected', 'Offer Released', 'Joined', 'Rejected'],
        'Selected': ['Offer Released', 'Joined', 'Rejected'],
        'Offer Released': ['Joined', 'Rejected'],
    };
    return (allowed[fromStatus] || []).includes(toStatus);
}
