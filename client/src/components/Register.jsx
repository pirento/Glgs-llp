// Printed register (udhaar / girvi / grahak list): letterhead, filter line, numbered sheet like Excel, totals, signature.
// cols: [{ h: heading, v: row => cell, n: numeric?, w: may wrap?, sum: rows => total cell }]. byGaon: one block per gaon with its own total.
// wide: A4 landscape (many columns).
import DocHeader, { SignBox } from './DocHeader.jsx';
import { dmy, today } from '../utils/format.js';

export function RegisterDoc({ s, title, filter, rows, cols, pairs = [], byGaon, wide }) {
  const by = new Map();
  for (const r of rows) {
    const k = byGaon ? r.village || '' : '';
    if (by.has(k)) by.get(k).push(r);
    else by.set(k, [r]);
  }
  const groups = [...by].sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b)));
  const Total = ({ label, list }) => (
    <tr className="total">
      <td colSpan={2}>{label}</td>
      {cols.slice(1).map(c => (
        <td key={c.h} className={c.n ? 'n' : ''}>
          {c.sum ? c.sum(list) : ''}
        </td>
      ))}
    </tr>
  );
  let sn = 0;
  return (
    <div className={`doc inv reg print-only ${wide ? 'wide' : ''}`}>
      <DocHeader s={s} title={title} pairs={[['Date', dmy(today())], ['Kul line', rows.length], ...pairs]} />
      {filter && <div className="box reg-filter">{filter}</div>}
      <table className="xl regt">
        <thead>
          <tr>
            <th className="sn">#</th>
            {cols.map(c => (
              <th key={c.h} className={c.n ? 'n' : ''}>
                {c.h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map(([g, list]) => [
            byGaon && (
              <tr key={'g' + g} className="grp">
                <td colSpan={cols.length + 1}>
                  Gaon: {g || 'gaon nahi likha'} · {list.length}
                </td>
              </tr>
            ),
            ...list.map(r => (
              <tr key={r.id}>
                <td className="sn">{++sn}</td>
                {cols.map(c => (
                  <td key={c.h} className={c.n ? 'n' : c.w ? 'w' : ''}>
                    {c.v(r)}
                  </td>
                ))}
              </tr>
            )),
            byGaon && groups.length > 1 && <Total key={'t' + g} label={`${g || 'Bina gaon'}: kul`} list={list} />,
          ])}
          {!rows.length && (
            <tr>
              <td colSpan={cols.length + 1}>Koi line nahi</td>
            </tr>
          )}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <Total label={`Kul (${rows.length})`} list={rows} />
          </tfoot>
        )}
      </table>
      <div className="reg-foot">
        <small>
          Chhapa: {dmy(today())} {new Date().toTimeString().slice(0, 5)}
        </small>
        <SignBox s={s} />
      </div>
    </div>
  );
}

// Unique gaon names of a list, A-Z (for the Gaon filter).
export const gaonList = rows => [...new Set(rows.map(r => r.village).filter(Boolean))].sort((a, b) => a.localeCompare(b));
