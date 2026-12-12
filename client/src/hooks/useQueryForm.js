import { useSearchParams } from 'react-router-dom';

// Filters live in the address (?q=..&from=..), so Back and a shared link keep them.
// submit(form) puts the non-empty fields in the address and goes to page 1.
export function useQueryForm() {
  const [sp, setSp] = useSearchParams();
  const params = Object.fromEntries(sp);
  const page = Number(sp.get('page') || 1);
  return {
    params,
    page,
    key: sp.toString(),
    submit: e => {
      e.preventDefault();
      const f = Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v !== ''));
      setSp(f);
    },
    setPage: n => setSp({ ...params, page: String(n) }),
    set: obj => setSp(Object.fromEntries(Object.entries({ ...params, ...obj, page: '1' }).filter(([, v]) => v !== '' && v != null))),
  };
}
