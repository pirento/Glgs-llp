// One JSON line per log entry (easy to read in hosting logs). Silent in tests.
const quiet = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
const out = (level, msg, extra) => {
  if (quiet && level !== 'error') return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra });
  (level === 'error' ? console.error : console.log)(line);
};
export const logger = {
  info: (m, x) => out('info', m, x),
  warn: (m, x) => out('warn', m, x),
  error: (m, x) => out('error', m, x),
};
