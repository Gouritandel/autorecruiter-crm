export function jobCodeForId(id) {
    return `AR-JOB-${id.replace(/-/g, '').slice(0, 16).toUpperCase()}`;
}
