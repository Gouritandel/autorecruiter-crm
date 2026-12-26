export function calendarDaysBetween(startValue, now = new Date()) {
    if (!startValue)
        return 0;
    const startDate = String(startValue).slice(0, 10);
    const todayDate = now.toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate))
        return 0;
    const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
    const today = new Date(`${todayDate}T00:00:00.000Z`).getTime();
    if (Number.isNaN(start) || Number.isNaN(today))
        return 0;
    return Math.max(0, Math.floor((today - start) / 86400000));
}

export function splitAmountIntoHalves(amount) {
    const total = Math.max(0, Math.round(Number(amount) || 0));
    return [Math.floor(total / 2), Math.ceil(total / 2)];
}

export function loginStreakWindows(loginDates, requiredDays) {
    const target = Math.max(1, Math.floor(Number(requiredDays) || 1));
    const dates = [...new Set(loginDates.map((value) => String(value).slice(0, 10)))].sort();
    const windows = [];
    let streak = [];
    const addWindow = () => {
        if (streak.length >= target)
            windows.push({ startDate: streak[0], endDate: streak[streak.length - 1] });
    };
    for (const date of dates) {
        const previousDate = streak[streak.length - 1];
        const nextDate = previousDate
            ? new Date(`${previousDate}T00:00:00.000Z`)
            : null;
        if (nextDate)
            nextDate.setUTCDate(nextDate.getUTCDate() + 1);
        if (nextDate && nextDate.toISOString().slice(0, 10) !== date) {
            addWindow();
            streak = [];
        }
        streak.push(date);
    }
    addWindow();
    return windows;
}
