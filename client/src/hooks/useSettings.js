import { useEffect, useState } from 'react';
import { api } from '../services/api.js';

// Shop settings (name, UPI, WhatsApp texts…): loaded once, shared by every page. refreshSettings() after a save.
let cache = null;
export const refreshSettings = () => (cache = api.get('/settings'));
export function useSettings() {
  const [s, setS] = useState(null);
  useEffect(() => {
    let live = true;
    (cache ||= refreshSettings()).then(v => live && setS(v)).catch(() => (cache = null));
    return () => (live = false);
  }, []);
  return s;
}
// Tell the menu that the udhaar "aaj ka kaam" count may have changed.
export const udhaarChanged = () => window.dispatchEvent(new Event('udhaar-changed'));
