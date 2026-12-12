// Previous / next for paged lists (server sends meta.total).
export default function Pager({ page, total, limit = 50, onPage }) {
  const last = Math.max(1, Math.ceil((total || 0) / limit));
  if (last <= 1) return null;
  return (
    <div className="pager noprint">
      <button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← Pichhla
      </button>
      <span className="muted">
        Page {page} / {last} · {total} kul
      </span>
      <button className="btn small" disabled={page >= last} onClick={() => onPage(page + 1)}>
        Agla →
      </button>
    </div>
  );
}
