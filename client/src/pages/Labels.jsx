// Tag labels (about 50 x 25 mm) with a HUID QR, for A4 sticker sheets or a label printer.
import { useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Loader, Top, BtnLink } from '../components/ui.jsx';
import { W } from '../utils/format.js';

export default function Labels() {
  const [sp] = useSearchParams();
  const ids = sp.get('ids') || '';
  const { data, error } = useLoad(() => (ids ? api.get('/stock/labels', { ids }) : null), [ids]);
  if (!ids)
    return (
      <p className="muted">
        Stock page par saamaan chuno, phir "Label" dabao. <BtnLink to="/stock">← Stock</BtnLink>
      </p>
    );
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  return (
    <>
      <Top title="Stock label">
        <button className="btn dark" onClick={() => print()}>
          Print
        </button>
        <BtnLink to="/stock">← Stock</BtnLink>
      </Top>
      <p className="muted noprint">
        QR mein HUID hai: USB / Bluetooth scanner se bill ke HUID dabbe mein scan karo to HUID seedha likh jayega. Bina HUID wale saamaan par QR nahi chhapta.
      </p>
      <div className="labels">
        {data.rows.map(x => (
          <div className="label" key={x.id}>
            {x.qr && <img src={x.qr} alt={`QR ${x.huid}`} />}
            <div>
              <b>{x.item}</b>
              <span>
                {x.metal === 'gold' ? 'Gold' : 'Chandi'} {x.purity}
                {x.pcs > 1 && ` · ${x.pcs} pcs`}
              </span>
              <span>
                G {W(x.gross_mg)} · N {W(x.net_mg)} g
              </span>
              <span>{x.huid ? `HUID ${x.huid}` : `#${x.id.slice(-6)}`}</span>
              <small>{data.shop}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
