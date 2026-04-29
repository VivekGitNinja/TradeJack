import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import './Layout.css';

export default function Layout() {
  const { user, logout, updateCurrencyCode, supportedCurrencyCodes } = useAuth();
  const [currencyBusy, setCurrencyBusy] = useState(false);

  async function handleCurrencyChange(e) {
    const nextCode = e.target.value;
    if (!nextCode || nextCode === user?.currencyCode) return;
    setCurrencyBusy(true);
    try {
      await updateCurrencyCode(nextCode);
    } finally {
      setCurrencyBusy(false);
    }
  }

  return (
    <div className="layout">
      <header className="header">
        <div className="header-inner">
          <NavLink to="/" className="brand">
            TradeJack AI
          </NavLink>
          <nav className="nav">
            <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
              Dashboard
            </NavLink>
            <NavLink to="/goals" className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
              Goals
            </NavLink>
            <NavLink to="/transactions/new" className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
              Add Transaction
            </NavLink>
          </nav>
          <div className="header-user">
            <label className="muted" htmlFor="currencyCodeSelect" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <span>Currency</span>
              <select id="currencyCodeSelect" value={user?.currencyCode || 'USD'} disabled={currencyBusy} onChange={handleCurrencyChange}>
                {(supportedCurrencyCodes || []).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            <span className="user-email">{user?.email}</span>
            <button type="button" className="btn btn-ghost" onClick={logout}>
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
