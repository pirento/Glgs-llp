// Shop dates are India time (IST) 'YYYY-MM-DD' strings, so they sort and compare as text.
export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
export const dayStartIST = d => new Date(new Date(d + 'T00:00:00Z').getTime() - 5.5 * 3600e3);
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
export const monthStart = d => d.slice(0, 8) + '01';
