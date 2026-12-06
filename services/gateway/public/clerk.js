// Loads Clerk (login + 2FA) for both the home page and the app.
export const APPEARANCE = {
  variables: { colorPrimary: '#C2462B', colorText: '#12394A', colorBackground: '#ffffff', fontFamily: 'Inter, system-ui, sans-serif', borderRadius: '10px' },
  elements: {
    cardBox: { boxShadow: 'none', border: 'none', width: '100%' },
    card: { boxShadow: 'none', border: 'none', padding: '8px' },
    footer: { background: 'none' },
  },
};

export async function loadClerk() {
  const cfg = await fetch('/api/config').then(r => r.json());
  if (!cfg.publishableKey) throw new Error('Login abhi set nahi hai: server ki .env mein CLERK_PUBLISHABLE_KEY daalo.');
  // Clerk 6: the core (clerk-js) and the sign-in / profile screens (ui) are two files.
  const load = (src, key) =>
    new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = `https://${cfg.clerkHost}/npm/${src}`;
      s.crossOrigin = 'anonymous';
      s.async = true;
      if (key) s.dataset.clerkPublishableKey = cfg.publishableKey;
      s.onload = ok;
      s.onerror = () => no(new Error('Login service load nahi hua. Internet check karke page dobara kholo.'));
      document.head.append(s);
    });
  if (!window.Clerk) await Promise.all([load('@clerk/ui@1/dist/ui.browser.js'), load('@clerk/clerk-js@6/dist/clerk.browser.js', true)]);
  await window.Clerk.load({ appearance: APPEARANCE, ui: { ClerkUI: window.__internal_ClerkUICtor } });
  return window.Clerk;
}

export async function token(fresh = false) {
  return window.Clerk?.session ? window.Clerk.session.getToken(fresh ? { skipCache: true } : undefined) : null;
}
