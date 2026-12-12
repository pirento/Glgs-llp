// Full search results (Enter in the top search box): every kind, up to 50 of each.
import { useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Loader, Top } from '../components/ui.jsx';
import SearchResult from '../components/SearchResult.jsx';

export default function Search() {
  const [sp] = useSearchParams();
  const q = sp.get('q') || '';
  const { data: d, error } = useLoad(() => api.get('/search', { q, all: 1 }), [q]);
  if (error) return <Err error={error} />;
  if (!d) return <Loader />;
  const n = d.groups.reduce((s, g) => s + g.rows.length, 0);
  return (
    <>
      <Top title={`"${q}" ke results`} />
      {n ? (
        <>
          <p className="muted">{n} mile. Kisi par click karke kholo.</p>
          <div className="grid g2" style={{ alignItems: 'start' }}>
            {d.groups.map(g => (
              <div className="card" key={g.kind}>
                <h2>
                  {g.title}{' '}
                  <small className="muted">
                    ({g.rows.length}
                    {g.rows.length === 50 ? '+' : ''})
                  </small>
                </h2>
                <div className="gs-list">
                  {g.rows.map(r => (
                    <SearchResult key={r.id} kind={g.kind} row={r} q={d.q} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="card">
          <p>"{q}" se kuch nahi mila.</p>
          <p className="muted">
            Bill number (jaise 2026/062), naam ka hissa, mobile ke kuch ank, HUID, girvi number ya bill ka ₹ amount (jaise 71173) likh kar dekho.
          </p>
        </div>
      )}
    </>
  );
}
