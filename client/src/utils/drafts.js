// Bills started but not saved: kept in this browser (per user) so leaving the page loses nothing.
// shortcut: one browser only (not shared between shop PC and phone); move to the server if staff need that.
const key = uid => `glgs-drafts-${uid}`;
const read = uid => {
  try {
    return JSON.parse(localStorage.getItem(key(uid))) || [];
  } catch {
    return [];
  }
};
const write = (uid, list) => {
  localStorage.setItem(key(uid), JSON.stringify(list));
  window.dispatchEvent(new Event('drafts-changed'));
};

export const listDrafts = uid => read(uid).sort((a, b) => b.at.localeCompare(a.at));
export const getDraft = (uid, id) => read(uid).find(d => d.id === id);
export const putDraft = (uid, d) => write(uid, [...read(uid).filter(x => x.id !== d.id), { ...d, at: new Date().toISOString() }]);
export const dropDraft = (uid, id) =>
  write(
    uid,
    read(uid).filter(x => x.id !== id),
  );

// Worth keeping only when something was typed: a customer, an item line or a purana gold line.
export const hasWork = st =>
  !!(st.customer.name || st.customer.mobile || st.lines.some(l => l.gross || l.desc || l.huid) || st.oldLines.some(o => o.gross || o.desc));
