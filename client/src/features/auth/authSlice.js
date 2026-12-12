import { createSlice } from '@reduxjs/toolkit';

// status: boot (checking the refresh cookie) | in | out.
// need: what the server wants before normal pages work: 'mfa' (set up / use the authenticator) or 'password' (new password).
const slice = createSlice({
  name: 'auth',
  initialState: { status: 'boot', token: null, user: null, need: null },
  reducers: {
    signedIn(s, { payload }) {
      s.status = 'in';
      s.token = payload.access_token;
      s.user = payload.user;
      s.need = payload.user.must_change_password ? 'password' : null;
    },
    tokenRefreshed(s, { payload }) {
      s.token = payload.access_token;
      s.user = payload.user;
    },
    needs(s, { payload }) {
      s.need = payload;
    },
    signedOut(s) {
      s.status = 'out';
      s.token = null;
      s.user = null;
      s.need = null;
    },
  },
});
export const { signedIn, tokenRefreshed, needs, signedOut } = slice.actions;
export default slice.reducer;
