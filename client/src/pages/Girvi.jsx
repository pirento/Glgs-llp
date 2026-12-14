// Girvi list with interest due today. New girvi only when the owner allows it (Settings → Girvi, licence).
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, download } from '../services/api.js';
import PartyPick from '../components/PartyPick.jsx';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top, WaButton, BtnLink } from '../components/ui.jsx';
import { RegisterDoc, gaonList } from '../components/Register.jsx';
import { M, W, dmy, fill, formData, MODES, MODE_NAME } from '../utils/format.js';

export const G_STATUS = { chalu: 'Chalu', chhuda: 'Chhuda', neelam: 'Neelam' };
export const girviMsg = (g, S) =>
  fill(S.girvi.reminder, { name: g.name, no: g.old_no, item: g.item, due: M(g.due), interest: M(g.interest), shop: S.shop.name });

export default function Girvi() {
  const { isOwner, canWrite } = useMe();
  const S = useSettings();
  const { params, key, submit } = useQueryForm();
  const status = params.status ?? 'chalu';
  const { data: all, error } = useLoad(() => api.get('/girvi', { q: params.q, status }), [key]);
  const [adding, setAdding] = useState(false);
  const [byGaon, setByGaon] = useState(false);
  const loc = useLocation();
  useEffect(() => setAdding(!!loc.state?.add), [loc.key, loc.state]); // menu "Nayi girvi" opens the form
  if (error) return <Err error={error} />;
  if (!all || !S) return <Loader />;
  const villages = gaonList(all);
  const rows = params.village ? all.filter(g => g.village === params.village) : all;
  const chalu = rows.filter(g => g.status === 'chalu');
  const tot = k => chalu.reduce((s, g) => s + Number(g[k]), 0);
  const sumOf = k => l => M(l.reduce((s, g) => s + Number(g[k]), 0));
  const doPrint = g => {
    flushSync(() => setByGaon(g));
    print();
  };
  return (
    <>
      <Top title="Girvi">
        {canWrite && S.girvi.allow_new && (
          <button className="btn primary" onClick={() => setAdding(a => !a)}>
            + Nayi girvi
          </button>
        )}
        {isOwner && !S.girvi.allow_new && <BtnLink to="/settings#s-girvi-allow_new">+ Nayi girvi chalu karo (Settings)</BtnLink>}
        <button className="btn" onClick={() => doPrint(false)}>
          Print / PDF
        </button>
        <button className="btn" onClick={() => doPrint(true)}>
          Gaon-wise print
        </button>
        <button className="btn" onClick={() => download('/reports/girvi', { format: 'csv' }).catch(x => alert(x.message))}>
          Excel
        </button>
        {isOwner && <BtnLink to="/import">Purani girvi import</BtnLink>}
      </Top>
      {adding && canWrite && S.girvi.allow_new && <NewGirvi S={S} villages={villages} />}
      <RegisterDoc
        s={S}
        title="Girvi Register"
        wide
        byGaon={byGaon}
        rows={rows}
        filter={[status === 'sab' ? 'Sab girvi' : G_STATUS[status], params.village && 'Gaon: ' + params.village, params.q && `"${params.q}"`]
          .filter(Boolean)
          .join(' · ')}
        pairs={[['Chhudane par kul', '₹ ' + M(tot('due'))]]}
        cols={[
          { h: 'Girvi no', v: g => g.old_no },
          { h: 'Naam', v: g => g.name, w: true },
          { h: 'Mobile', v: g => g.mobile },
          { h: 'Gaon', v: g => g.village },
          { h: 'Date', v: g => dmy(g.date) },
          { h: 'Saamaan', v: g => `${g.item} · ${g.metal}`, w: true },
          { h: 'Net g', v: g => W(g.net_mg), n: true, sum: l => W(l.reduce((s, g) => s + g.net_mg, 0)) },
          { h: 'Mool', v: g => M(g.principal), n: true, sum: sumOf('principal') },
          { h: '% / mah', v: g => (g.rate_bp / 100).toFixed(2), n: true },
          { h: 'Mahine', v: g => g.months, n: true },
          { h: 'Byaaj', v: g => M(g.interest), n: true, sum: sumOf('interest') },
          { h: 'Jama', v: g => M(g.paid), n: true, sum: sumOf('paid') },
          {
            h: 'Aaj baaki',
            v: g => (g.status === 'chalu' ? M(g.due) : G_STATUS[g.status]),
            n: true,
            sum: l => M(l.filter(g => g.status === 'chalu').reduce((s, g) => s + g.due, 0)),
          },
        ]}
      />
      <div className="grid g4 ukpi noprint" style={{ marginBottom: 16 }}>
        <div className="kpi dark">
          <span>Chalu girvi (is list mein)</span>
          <b>{chalu.length}</b>
        </div>
        <div className="kpi">
          <span>Kul mool</span>
          <b>₹{M(tot('principal'))}</b>
        </div>
        <div className="kpi">
          <span>Aaj tak byaaj</span>
          <b>₹{M(tot('interest'))}</b>
        </div>
        <div className="kpi">
          <span>Aaj chhudane par kul</span>
          <b>₹{M(tot('due'))}</b>
        </div>
      </div>
      <form className="card row noprint" onSubmit={submit}>
        <div>
          <label htmlFor="gq">Dhoondo (number, naam, mobile, saamaan)</label>
          <input id="gq" name="q" defaultValue={params.q} />
        </div>
        <div>
          <label htmlFor="gs">Haalat</label>
          <select id="gs" name="status" defaultValue={status}>
            <option value="sab">Sab</option>
            {Object.entries(G_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="gv">Gaon</label>
          <select id="gv" name="village" defaultValue={params.village || ''} key={villages.length}>
            <option value="">Sab gaon</option>
            {villages.map(v => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        <button className="btn" style={{ flex: '0 0 auto' }}>
          Dhoondo
        </button>
      </form>
      <div className="card noprint">
        <Table
          cls="xl"
          nm={1}
          cols={['#', 'Naam', 'No', 'Gaon', 'Date', 'Saamaan', 'Net g', 'Mool', 'Byaaj %', 'Mahine', 'Byaaj', 'Jama', 'Aaj baaki', 'Haalat']}
          num={[0, 6, 7, 8, 9, 10, 11, 12]}
          empty="Koi girvi nahi mili. Purana record Import se laao."
        >
          {rows.map((g, i) => (
            <tr key={g.id}>
              <td className="sn">{i + 1}</td>
              <td className="nm">
                <Link to={`/girvi/${g.id}`}>{g.name}</Link>
                <div className="sub">{g.mobile}</div>
              </td>
              <td>
                <Link to={`/girvi/${g.id}`}>{g.old_no}</Link>
              </td>
              <td>{g.village}</td>
              <td>{dmy(g.date)}</td>
              <td>
                {g.item}
                <div className="sub">{g.metal}</div>
              </td>
              <td className="n">{W(g.net_mg)}</td>
              <td className="n">{M(g.principal)}</td>
              <td className="n">{(g.rate_bp / 100).toFixed(2)}</td>
              <td className="n">{g.months}</td>
              <td className="n">{M(g.interest)}</td>
              <td className="n">{M(g.paid)}</td>
              <td className="n">
                <b>{g.status === 'chalu' ? M(g.due) : '—'}</b>
              </td>
              <td>
                <span className={`tag ${g.status === 'chalu' ? 'ok' : ''}`}>{G_STATUS[g.status]}</span>
                {g.old && <span className="tag bad"> Purani</span>} {g.status === 'chalu' && <WaButton mobile={g.mobile} text={girviMsg(g, S)} />}
              </td>
            </tr>
          ))}
        </Table>
        <p className="muted" style={{ margin: '10px 0 0' }}>
          {S.girvi.allow_new
            ? 'Nayi girvi chalu hai (Settings → Girvi).'
            : 'Naya girvi dena band hai (licence chahiye); owner Settings → Girvi se chalu kar sakta hai.'}{' '}
          Byaaj ka tareeka Settings → Girvi mein.
        </p>
      </div>
    </>
  );
}

function NewGirvi({ S, villages }) {
  const nav = useNavigate();
  const [err, setErr] = useState('');
  const f = (name, label, props = {}) => (
    <div>
      <label htmlFor={`ng-${name}`}>{label}</label>
      <input id={`ng-${name}`} name={name} {...props} />
    </div>
  );
  return (
    <form
      className="card"
      onSubmit={async e => {
        e.preventDefault();
        try {
          const r = await api.post('/girvi', formData(e.currentTarget));
          nav('/girvi/' + r.id);
        } catch (x) {
          setErr(x.message);
        }
      }}
    >
      <h2>Nayi girvi</h2>
      <div className="grid g4">
        {f('name', 'Naam', { required: true })}
        {f('mobile', 'Mobile', { required: true, maxLength: 10, inputMode: 'numeric' })}
        {f('village', 'Gaon', { list: 'gvl' })}
        <datalist id="gvl">
          {villages.map(v => (
            <option key={v} value={v} />
          ))}
        </datalist>
        {f('address', 'Pata')}
        <PartyPick />
        {f('item', 'Saamaan', { required: true })}
        {f('metal', 'Metal', { required: true, placeholder: 'Gold 22K' })}
        {f('gross', 'Gross g', { required: true, inputMode: 'decimal' })}
        {f('net', 'Net g', { inputMode: 'decimal' })}
        {f('principal', 'Kitna diya ₹', { required: true, inputMode: 'decimal' })}
        {f('rate', 'Byaaj % mahina', { required: true, inputMode: 'decimal', defaultValue: S.girvi.default_rate ? String(S.girvi.default_rate / 100) : '' })}
        <div>
          <label htmlFor="ng-mode">Kaise diya</label>
          <select id="ng-mode" name="mode">
            {MODES.map(m => (
              <option key={m} value={m}>
                {MODE_NAME[m]}
              </option>
            ))}
          </select>
        </div>
        {f('note', 'Note')}
      </div>
      <p className="err">{err}</p>
      <button className="btn primary">Girvi save karo</button>
    </form>
  );
}
