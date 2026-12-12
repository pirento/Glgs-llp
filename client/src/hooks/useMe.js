import { useSelector } from 'react-redux';

// Logged-in user + role checks: owner everything, staff no owner pages, CA read-only.
export function useMe() {
  const user = useSelector(s => s.auth.user);
  return { user, isOwner: user?.role === 'owner', canWrite: user?.role !== 'ca' };
}
