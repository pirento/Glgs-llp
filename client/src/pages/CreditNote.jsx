// One credit note (sales return), printable on its own.
import { useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Loader, Top, BtnLink } from '../components/ui.jsx';
import { CreditNoteDoc } from '../components/InvoiceDoc.jsx';

export default function CreditNote() {
  const { id } = useParams();
  const { data, error } = useLoad(() => api.get('/credit-notes/' + id), [id]);
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  return (
    <>
      <Top title={'Credit note ' + data.creditNote.number}>
        <button className="btn dark" onClick={() => print()}>
          Print / PDF
        </button>
        <BtnLink to={`/bills/${data.creditNote.invoice_id}`}>Bill dekho</BtnLink>
      </Top>
      <CreditNoteDoc b={data.bill} cn={data.creditNote} s={data.settings} />
    </>
  );
}
