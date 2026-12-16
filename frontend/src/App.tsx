import { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SupabaseSetupScreen } from './components/SupabaseSetupScreen';
import { AuthScreen } from './components/AuthScreen';
import { AppLayout, type NavTab } from './components/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { CustomersPage } from './pages/CustomersPage';
import { SettingsPage } from './pages/SettingsPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { InvoiceBuilderPage } from './pages/InvoiceBuilderPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { LedgerPage } from './pages/LedgerPage';

function AppRouter() {
  const { configured, loading, session, activeTenant, activeFinancialYear, error } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [draftInvoiceId, setDraftInvoiceId] = useState<string | null>(null);
  const [initialTemplateId, setInitialTemplateId] = useState<string | null>(null);

  if (!configured) {
    return <SupabaseSetupScreen />;
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <p>Connecting to cloud workspace...</p>
      </div>
    );
  }

  if (!session || !activeTenant) {
    return <AuthScreen />;
  }

  const handleNavigate = (tab: NavTab) => {
    if (tab === 'create-invoice') {
      setDraftInvoiceId(null);
    }
    setActiveTab(tab);
  };

  return (
    <AppLayout activeTab={activeTab} onNavigate={handleNavigate}>
      {error && <div className="alert alert-error">{error}</div>}
      {activeTab === 'dashboard' && (
        <DashboardPage key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`} onNavigate={handleNavigate} />
      )}
      {activeTab === 'create-invoice' && (
        <InvoiceBuilderPage
          key={`${activeTenant.id}-${draftInvoiceId ?? 'new'}-${initialTemplateId ?? 'default'}`}
          draftInvoiceId={draftInvoiceId}
          initialTemplateId={initialTemplateId}
          onIssuedOrSaved={() => {
            setDraftInvoiceId(null);
            setInitialTemplateId(null);
            setActiveTab('invoices');
          }}
        />
      )}
      {activeTab === 'invoices' && (
        <InvoicesPage
          key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`}
          onCreateNew={() => {
            setDraftInvoiceId(null);
            setInitialTemplateId(null);
            setActiveTab('create-invoice');
          }}
          onEditDraft={(id) => {
            setDraftInvoiceId(id);
            setActiveTab('create-invoice');
          }}
        />
      )}
      {activeTab === 'templates' && (
        <TemplatesPage
          key={activeTenant.id}
          onUseTemplate={(tplId) => {
            setDraftInvoiceId(null);
            setInitialTemplateId(tplId);
            setActiveTab('create-invoice');
          }}
        />
      )}
      {activeTab === 'customers' && <CustomersPage key={activeTenant.id} />}
      {activeTab === 'ledger' && (
        <LedgerPage key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`} />
      )}
      {activeTab === 'settings' && <SettingsPage key={activeTenant.id} />}
    </AppLayout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}

export default App;
