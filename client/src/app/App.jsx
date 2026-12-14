// Routes. On first load the refresh cookie (if any) gives a fresh access token; otherwise the login page.
import { lazy, Suspense, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Navigate, Route, Routes } from 'react-router-dom';
import { refreshSession } from '../services/api.js';
import { signedIn, signedOut } from '../features/auth/authSlice.js';
import AppLayout from '../layouts/AppLayout.jsx';
import { Loader } from '../components/ui.jsx';
import Login from '../pages/Login.jsx';
import Account from '../pages/Account.jsx';

const p = f => lazy(f);
const Dashboard = p(() => import('../pages/Dashboard.jsx'));
const Rates = p(() => import('../pages/Rates.jsx'));
const BillForm = p(() => import('../pages/BillForm.jsx'));
const Drafts = p(() => import('../pages/Drafts.jsx'));
const BillList = p(() => import('../pages/BillList.jsx'));
const BillView = p(() => import('../pages/BillView.jsx'));
const CreditNote = p(() => import('../pages/CreditNote.jsx'));
const PurchaseForm = p(() => import('../pages/PurchaseForm.jsx'));
const PurchaseList = p(() => import('../pages/PurchaseList.jsx'));
const Payments = p(() => import('../pages/Payments.jsx'));
const PurchaseView = p(() => import('../pages/PurchaseView.jsx'));
const Parties = p(() => import('../pages/Parties.jsx'));
const PartyView = p(() => import('../pages/PartyView.jsx'));
const Udhaar = p(() => import('../pages/Udhaar.jsx'));
const Advances = p(() => import('../pages/Advances.jsx'));
const AdvanceForm = p(() => import('../pages/AdvanceForm.jsx'));
const AdvanceView = p(() => import('../pages/AdvanceView.jsx'));
const Girvi = p(() => import('../pages/Girvi.jsx'));
const GirviView = p(() => import('../pages/GirviView.jsx'));
const Stock = p(() => import('../pages/Stock.jsx'));
const Labels = p(() => import('../pages/Labels.jsx'));
const Karigars = p(() => import('../pages/Karigars.jsx'));
const KarigarView = p(() => import('../pages/KarigarView.jsx'));
const Reports = p(() => import('../pages/Reports.jsx'));
const Search = p(() => import('../pages/Search.jsx'));
const Import = p(() => import('../pages/Import.jsx'));
const Settings = p(() => import('../pages/Settings.jsx'));
const Users = p(() => import('../pages/Users.jsx'));
const Audit = p(() => import('../pages/Audit.jsx'));
const Ai = p(() => import('../pages/Ai.jsx'));
const Backup = p(() => import('../pages/Backup.jsx'));

export default function App() {
  const dispatch = useDispatch();
  const { status, need } = useSelector(s => s.auth);
  useEffect(() => {
    refreshSession()
      .then(d => dispatch(signedIn(d)))
      .catch(() => dispatch(signedOut()));
  }, [dispatch]);

  if (status === 'boot') return <Loader />;
  if (status === 'out') return <Login />;
  if (need) return <Account forced={need} />;
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<S c={Dashboard} />} />
        <Route path="rates" element={<S c={Rates} />} />
        <Route path="new/:kind" element={<S c={BillForm} />} />
        <Route path="new/purchase" element={<S c={PurchaseForm} />} />
        <Route path="drafts" element={<S c={Drafts} />} />
        <Route path="bills" element={<S c={BillList} kind="invoice" />} />
        <Route path="quotations" element={<S c={BillList} kind="quotation" />} />
        <Route path="bills/:id" element={<S c={BillView} />} />
        <Route path="bills/:id/edit" element={<S c={BillForm} />} />
        <Route path="credit-notes/:id" element={<S c={CreditNote} />} />
        <Route path="purchases" element={<S c={PurchaseList} />} />
        <Route path="payments" element={<S c={Payments} />} />
        <Route path="purchases/:id" element={<S c={PurchaseView} />} />
        <Route path="purchases/:id/edit" element={<S c={PurchaseForm} />} />
        <Route path="parties" element={<S c={Parties} />} />
        <Route path="parties/:id" element={<S c={PartyView} />} />
        <Route path="udhaar" element={<S c={Udhaar} />} />
        <Route path="udhaar/:id" element={<S c={Udhaar} />} />
        <Route path="advances" element={<S c={Advances} />} />
        <Route path="advances/new" element={<S c={AdvanceForm} />} />
        <Route path="advances/:id" element={<S c={AdvanceView} />} />
        <Route path="advances/:id/edit" element={<S c={AdvanceForm} />} />
        <Route path="girvi" element={<S c={Girvi} />} />
        <Route path="girvi/:id" element={<S c={GirviView} />} />
        <Route path="stock" element={<S c={Stock} />} />
        <Route path="stock/:id" element={<S c={Stock} />} />
        <Route path="labels" element={<S c={Labels} />} />
        <Route path="karigars" element={<S c={Karigars} />} />
        <Route path="karigars/:id" element={<S c={KarigarView} />} />
        <Route path="reports" element={<S c={Reports} />} />
        <Route path="reports/:name" element={<S c={Reports} />} />
        <Route path="search" element={<S c={Search} />} />
        <Route path="import" element={<S c={Import} />} />
        <Route path="settings" element={<S c={Settings} />} />
        <Route path="users" element={<S c={Users} />} />
        <Route path="audit" element={<S c={Audit} />} />
        <Route path="ai" element={<S c={Ai} />} />
        <Route path="backup" element={<S c={Backup} />} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

const S = ({ c: C, ...props }) => (
  <Suspense fallback={<Loader />}>
    <C {...props} />
  </Suspense>
);
