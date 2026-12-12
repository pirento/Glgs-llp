import { useParams } from 'react-router-dom';
import Profile from '../components/Profile.jsx';
import { BtnLink } from '../components/ui.jsx';

// Party page = the grahak profile on its own.
export default function PartyView() {
  const { id } = useParams();
  return (
    <>
      <div className="top noprint">
        <BtnLink to="/parties" small>
          ← Sab grahak
        </BtnLink>
      </div>
      <Profile id={id} />
    </>
  );
}
