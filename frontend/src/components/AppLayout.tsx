import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  Calendar,
  FileText,
  FilePlus2,
  Palette,
  BookOpen,
  BarChart3,
  Building2,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from './BrandLogo';

export type NavTab =
  | 'dashboard'
  | 'create-invoice'
  | 'invoices'
  | 'templates'
  | 'customers'
  | 'ledger'
  | 'reports'
  | 'backup'
  | 'settings';

interface AppLayoutProps {
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  children: React.ReactNode;
}

export function AppLayout({ activeTab, onNavigate, children }: AppLayoutProps) {
  const {
    activeTenant,
    activeRole,
    memberships,
    financialYears,
    activeFinancialYear,
    switchTenant,
    switchFinancialYear,
    signOut,
    user,
  } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
    { id: 'create-invoice', label: 'Create New Invoice', icon: <FilePlus2 size={18} /> },
    { id: 'invoices', label: 'All Invoices', icon: <FileText size={18} /> },
    { id: 'templates', label: 'Template Designer', icon: <Palette size={18} /> },
    { id: 'customers', label: 'Customers & Schools', icon: <Users size={18} /> },
    { id: 'ledger', label: 'Customer Ledger', icon: <BookOpen size={18} /> },
    { id: 'settings', label: 'Business & Tax Settings', icon: <Settings size={18} /> },
  ];

  const handleNav = (id: NavTab) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <div className="app-shell">
      {mobileOpen && <div className="sidebar-backdrop no-print" onClick={() => setMobileOpen(false)} />}

      <aside className={`sidebar no-print ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <BrandLogo logoUrl={activeTenant?.logo_url} businessName={activeTenant?.name} size={40} />
            <div className="sidebar-brand-text">
              <strong title={activeTenant?.name}>{activeTenant?.name ?? 'Workspace'}</strong>
              <span>{activeTenant?.tagline || 'School Billing SaaS'}</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn mobile-only"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        {memberships.length > 1 && (
          <div className="sidebar-section">
            <label className="sidebar-label">
              <Building2 size={13} /> Active Organization
            </label>
            <select
              className="select-compact"
              value={activeTenant?.id ?? ''}
              onChange={(e) => switchTenant(e.target.value)}
            >
              {memberships.map((m) => (
                <option key={m.tenant_id} value={m.tenant_id}>
                  {m.tenant.name} ({m.role})
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="sidebar-nav">
          <div className="nav-group-label">Billing &amp; Accounting</div>
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => handleNav(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}

          <div className="nav-group-label" style={{ marginTop: '1rem' }}>
            Reports &amp; Backup
          </div>
          <button
            type="button"
            className={`nav-item ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => handleNav('reports')}
          >
            <BarChart3 size={18} />
            <span>Financial Reports</span>
          </button>
          {(activeRole === 'owner' || activeRole === 'admin') && (
            <button
              type="button"
              className={`nav-item ${activeTab === 'backup' ? 'active' : ''}`}
              onClick={() => handleNav('backup')}
            >
              <ShieldCheck size={18} />
              <span>Backup &amp; Restore</span>
            </button>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="user-pill">
            <div className="user-avatar">{(user?.email?.[0] ?? 'U').toUpperCase()}</div>
            <div className="user-meta">
              <strong>{user?.email}</strong>
              <span className="role-tag">{activeRole ?? 'member'}</span>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={signOut}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar no-print">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div>
              <h2 className="topbar-title">
                {activeTab === 'dashboard' && 'Financial Overview'}
                {activeTab === 'create-invoice' && 'Create New Invoice'}
                {activeTab === 'invoices' && 'All Invoices & Billing Register'}
                {activeTab === 'templates' && 'Dynamic Invoice Template Designer'}
                {activeTab === 'customers' && 'Customer & School Directory'}
                {activeTab === 'ledger' && 'Customer Ledger & Statements'}
                {activeTab === 'reports' && 'Financial Reports & Analytics'}
                {activeTab === 'backup' && 'Organization Backup & Verified Restore'}
                {activeTab === 'settings' && 'Business Profile, Tax & Financial Years'}
              </h2>
            </div>
          </div>

          <div className="topbar-right">
            <div className="fy-switcher">
              <Calendar size={15} />
              <label htmlFor="fy-select" className="sr-only">
                Financial Year
              </label>
              <select
                id="fy-select"
                value={activeFinancialYear?.id ?? ''}
                onChange={(e) => switchFinancialYear(e.target.value)}
              >
                {financialYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.label} {fy.is_closed ? '(Closed)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
