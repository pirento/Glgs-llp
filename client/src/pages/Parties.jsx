// Grahak / party list like an Excel sheet (numbered, search + filters: gaon, udhaar baaki, chalu girvi, type, archived; paged),
// "+ Naya grahak" / "+ Nayi party" buttons, and a printed register of the whole filtered list.
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '../services/api.js';
import PartyPick from '../components/PartyPick.jsx';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { RegisterDoc } from '../components/Register.jsx';
import { M, formData } from '../utils/format.js';
import { PARTY_KIND } from '../components/Profile.jsx';

export const balText = b => (b > 0 ? `₹${M(b)} lena` : b < 0 ? `₹${M(-b)} dena` : '—');
const HAS = { udhaar: 'Jin par udhaar baaki', girvi: 'Jinki girvi chal rahi' };

export default function Parties() {
  const { canWrite } = useMe();
  const S = useSettings();
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => api.getFull('/parties', { ...params, page }), [key]);
  const [adding, setAdding] = useState(''); // '' | kind to add
  const [all, setAll] = useState(null); // whole filtered list, for print
  const [byGaon, setByGaon] = useState(false);
  const villages = data?.meta?.villages || [];
  const limit = data?.meta?.limit || 50;
  const doPrint = async g => {
    try {
      const out = [];
      for (let p = 1; p <= 50; p++) {
        const r = await api.getFull('/parties', { ...params, page: p, limit: 200 });
        out.push(...r.data);
        if (out.length >= r.meta.total || !r.data.length) break;
      }
      flushSync(() => {
        setAll(out);
        setByGaon(g);
      });
      print();
    } catch (x) {
      alert(x.message);
    }
  };
  const sum = l => l.reduce((s, p) => s + p.balance, 0);
  return (
    <>
      <Top title="Grahak / party">
        {canWrite && (
          <>
            <button className="btn primary" onClick={() => setAdding(a => (a === 'customer' ? '' : 'customer'))}>
              + Naya grahak
            </button>
            <button className="btn" onClick={() => setAdding(a => (a === 'party' ? '' : 'party'))}>
              + Nayi party / karigar
            </button>
          </>
        )}
        <button className="btn" onClick={() => doPrint(false)}>
          Print / PDF
        </button>
        <button className="btn" onClick={() => doPrint(true)}>
          Gaon-wise print
        </button>
      </Top>
      {adding && <NewParty key={adding} kind={adding} villages={villages} onClose={() => setAdding('')} />}
      {S && all && (
        <RegisterDoc
          s={S}
          title="Grahak / Party Register"
          byGaon={byGaon}
          rows={all}
          filter={[
            params.q && `"${params.q}"`,
            params.village && 'Gaon: ' + params.village,
            HAS[params.has],
            PARTY_KIND[params.kind],
            params.archived && 'Archive ki hui',
          ]
            .filter(Boolean)
            .join(' · ')}
          cols={[
            { h: 'Naam', v: p => p.name, w: true },
            { h: 'Mobile', v: p => p.mobile },
            { h: 'Gaon', v: p => p.village },
            { h: 'Type', v: p => PARTY_KIND[p.kind || 'customer'] },
            { h: 'Pata', v: p => p.address, w: true },
            { h: 'Balance', v: p => balText(p.balance), n: true, sum: l => balText(sum(l)) },
          ]}
        />
      )}
      <div className="card noprint">
        <form className="row" onSubmit={submit}>
          <div>
            <label htmlFor="pq">Naam, mobile ya pata</label>
            <input id="pq" name="q" type="search" defaultValue={params.q} />
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="pv">Gaon</label>
            <select id="pv" name="village" defaultValue={params.village || ''} key={villages.length}>
              <option value="">Sab gaon</option>
              {villages.map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="ph">Kaun</label>
            <select id="ph" name="has" defaultValue={params.has || ''}>
              <option value="">Sabhi</option>
              {Object.entries(HAS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="pk">Type</label>
            <select id="pk" name="kind" defaultValue={params.kind || ''}>
              <option value="">Sab type</option>
              {Object.entries(PARTY_KIND).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="parch">Dikhao</label>
            <select id="parch" name="archived" defaultValue={params.archived || ''}>
              <option value="">Chalu party</option>
              <option value="true">Archive ki hui</option>
            </select>
          </div>
          <button className="btn dark" style={{ flex: '0 0 auto' }}>
            Dhoondo
          </button>
        </form>
        <div style={{ marginTop: 10 }}>
          <Err error={error} />
          {!data ? (
            <Loader />
          ) : (
            <>
              <Table cls="xl" nm={1} cols={['#', 'Naam', 'Mobile', 'Gaon', 'Balance', 'Type', 'Pata']} num={[0, 4]} empty="Koi grahak nahi mila">
                {data.data.map((p, i) => (
                  <tr key={p.id}>
                    <td className="sn">{(page - 1) * limit + i + 1}</td>
                    <td className="nm">
                      <Link to={`/parties/${p.id}`}>{p.name}</Link>
                      {p.archived && <span className="tag"> archive</span>}
                    </td>
                    <td>{p.mobile}</td>
                    <td>{p.village}</td>
                    <td className={`n ${p.balance > 0 ? 'bad' : ''}`}>{balText(p.balance)}</td>
                    <td>{PARTY_KIND[p.kind || 'customer']}</td>
                    <td className="wrap">{p.address}</td>
                  </tr>
                ))}
              </Table>
              <Pager page={page} total={data.meta?.total} limit={limit} onPage={setPage} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function NewParty({ kind, villages, onClose }) {
  const nav = useNavigate();
  const [msg, setMsg] = useState('');
  return (
    <form
      className="card noprint"
      style={{ marginBottom: 16 }}
      onSubmit={async e => {
        e.preventDefault();
        try {
          const r = await api.post('/parties', formData(e.currentTarget));
          nav('/parties/' + r.id);
        } catch (x) {
          setMsg(x.message);
        }
      }}
    >
      <h2>{kind === 'customer' ? 'Naya grahak' : 'Nayi party / karigar'}</h2>
      <div className="grid g3">
        <div>
          <label htmlFor="na">Naam</label>
          <input id="na" name="name" required autoFocus />
        </div>
        <div>
          <label htmlFor="nm">Mobile</label>
          <input id="nm" name="mobile" required maxLength={10} inputMode="numeric" />
        </div>
        <div>
          <label htmlFor="nv">Gaon</label>
          <input id="nv" name="village" list="villages" />
          <datalist id="villages">
            {villages.map(v => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </div>
        <div>
          <label htmlFor="nd">Pata</label>
          <input id="nd" name="address" />
        </div>
        <PartyPick action="Khata kholo" onPick={p => nav('/parties/' + p.id)} />
        <div>
          <label htmlFor="nk">Type</label>
          <select id="nk" name="kind" defaultValue={kind}>
            {Object.entries(PARTY_KIND).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ng">GSTIN</label>
          <input id="ng" name="gstin" maxLength={15} />
        </div>
      </div>
      <p className="err">{msg}</p>
      <div className="toolbar">
        <button className="btn primary">Save karo</button>
        <button type="button" className="btn" onClick={onClose}>
          Band karo
        </button>
      </div>
    </form>
  );
}
