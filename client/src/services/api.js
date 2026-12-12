// One axios instance for the whole app.
//  - Adds the short access token; on 401 gets a new one once with the refresh cookie and repeats the call.
//  - Every save (POST) carries an Idempotency-Key, so a double tap or a retry after a lost reply never saves twice.
//  - Unwraps { success, data } and turns failures into an Error with the server's Hinglish message.
import axios from 'axios';
import { store } from '../app/store.js';
import { tokenRefreshed, signedOut, needs } from '../features/auth/authSlice.js';

export const http = axios.create({ baseURL: '/api/v1', withCredentials: true });

const newKey = () => crypto.randomUUID();
http.interceptors.request.use(cfg => {
  const t = store.getState().auth.token;
  if (t) cfg.headers.Authorization = 'Bearer ' + t;
  if (cfg.method === 'post' && !cfg.headers['Idempotency-Key']) cfg.headers['Idempotency-Key'] = newKey();
  return cfg;
});

let refreshing = null; // one refresh at a time; parallel 401s wait for it
export function refreshSession() {
  refreshing ||= axios
    .post('/api/v1/auth/refresh', null, { withCredentials: true })
    .then(r => {
      store.dispatch(tokenRefreshed(r.data.data));
      return r.data.data;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

http.interceptors.response.use(
  r => r,
  async err => {
    const cfg = err.config || {};
    const r = err.response;
    const isAuth = String(cfg.url || '').startsWith('/auth/');
    if (r?.status === 401 && !cfg._retried && !isAuth) {
      cfg._retried = true;
      try {
        await refreshSession();
        return http(cfg);
      } catch {
        store.dispatch(signedOut());
      }
    }
    const code = r?.data?.error?.code;
    if (code === 'mfa_required') store.dispatch(needs('mfa'));
    if (code === 'password_change_required') store.dispatch(needs('password'));
    const msg = r ? r.data?.error?.message || 'Dikkat aayi' : 'Internet nahi chal raha. Net aane par dobara try karo (kuch save nahi hua).';
    const e = new Error(msg);
    e.code = code;
    e.status = r?.status;
    e.details = r?.data?.error?.details;
    throw e;
  },
);

const data = r => r.data.data;
export const api = {
  get: (url, params) => http.get(url, { params }).then(data),
  getFull: (url, params) => http.get(url, { params }).then(r => r.data),
  post: (url, body) => http.post(url, body ?? {}).then(data),
  put: (url, body) => http.put(url, body).then(data),
  patch: (url, body) => http.patch(url, body).then(data),
  del: (url, confirm) => http.delete(url, { data: confirm ? { confirm } : undefined }).then(data),
};

// CSV / backup downloads: through axios so the token stays in a header, never in the URL.
export async function download(url, params) {
  const r = await http.get(url, { params, responseType: 'blob' });
  const name = (r.headers['content-disposition'] || '').match(/filename="?([^";]+)"?/)?.[1] || 'download';
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(r.data), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
