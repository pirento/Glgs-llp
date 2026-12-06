// Home page login: Clerk sign-in, then into the app (or explain why not: 2FA missing, not invited).
import { loadClerk, token } from '/clerk.js';
const box = document.getElementById('signin'),
  state = document.getElementById('state');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function show(html) {
  box.hidden = true;
  state.hidden = false;
  state.innerHTML = html;
}

async function check(Clerk, fresh) {
  const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + (await token(fresh)) } });
  if (r.ok) {
    location.href = '/app';
    return;
  }
  const d = await r.json().catch(() => ({}));
  const mfa = d.code === 'mfa_required';
  show(`<h2>${mfa ? '2FA lagana zaroori hai' : 'Andar nahi ja sakte'}</h2>
    <p>${esc(d.error || 'Dikkat aayi')}</p>
    ${mfa ? '<ol><li>Neeche "2FA lagao" dabao → Security → Two-step verification → Authenticator app.</li><li>Google Authenticator / Microsoft Authenticator se QR scan karo aur backup codes sambhal ke rakho.</li><li>Phir "Ho gaya, aage chalo" dabao.</li></ol>' : ''}
    <div class="toolbar">${mfa ? '<button class="btn primary" id="mfa">2FA lagao</button><button class="btn" id="again">Ho gaya, aage chalo</button>' : ''}
    <button class="btn" id="out">Logout</button></div>`);
  document.getElementById('out').onclick = () => Clerk.signOut({ redirectUrl: '/' });
  if (mfa) {
    document.getElementById('mfa').onclick = () => Clerk.openUserProfile();
    document.getElementById('again').onclick = () => check(Clerk, true);
  }
}

try {
  const Clerk = await loadClerk();
  if (Clerk.user) await check(Clerk);
  else {
    box.innerHTML = '';
    Clerk.mountSignIn(box, { forceRedirectUrl: '/', signUpForceRedirectUrl: '/' });
  }
} catch (e) {
  show(`<h2>Login</h2><p class="err">${esc(e.message)}</p>`);
}
