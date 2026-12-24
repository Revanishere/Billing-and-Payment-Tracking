import { useCallback, useEffect, useState } from 'react';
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
import { ReportsPage } from './pages/ReportsPage';
import { BackupPage } from './pages/BackupPage';
import { supabase } from './lib/supabase';
import { hasAutoDailyBackupRunToday, isBackupAuthorizedRole, markAutoDailyBackupRunToday } from './lib/backupEngine';
import type { Invoice } from './types/database';

const ACTIVE_TAB_KEY = 'rrm_active_tab';

function getInitialTab(): NavTab {
  try {
    const saved = sessionStorage.getItem(ACTIVE_TAB_KEY) as NavTab | null;
    const valid: NavTab[] = [
      'dashboard',
      'create-invoice',
      'invoices',
      'templates',
      'customers',
      'ledger',
      'reports',
      'backup',
      'settings',
    ];
    if (saved && valid.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'dashboard';
}

function AppRouter() {
  const { configured, loading, session, activeTenant, activeFinancialYear, activeRole, error } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>(getInitialTab);
  const [draftInvoiceId, setDraftInvoiceId] = useState<string | null>(null);
  const [initialTemplateId, setInitialTemplateId] = useState<string | null>(null);
  const [autoPreviewInvoice, setAutoPreviewInvoice] = useState<Invoice | null>(null);
  const [ledgerCustomerId, setLedgerCustomerId] = useState<string | null>(null);
  const [builderNonce, setBuilderNonce] = useState(0);
  const [invoicesRefreshNonce, setInvoicesRefreshNonce] = useState(0);
  const clearInitialPreview = useCallback(() => setAutoPreviewInvoice(null), []);

  // Automatic Daily Cloud Backup check (runs once per day silently for authorized admins)
  useEffect(() => {
    if (!supabase || !session || !activeTenant || !isBackupAuthorizedRole(activeRole)) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    if (hasAutoDailyBackupRunToday(activeTenant.id, todayIso)) return;
    supabase
      .rpc('ensure_daily_cloud_backup', { p_tenant_id: activeTenant.id })
      .then(({ error: rpcErr }) => {
        if (!rpcErr) {
          markAutoDailyBackupRunToday(activeTenant.id, todayIso);
        }
      });
  }, [session, activeTenant, activeRole]);

  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_TAB_KEY, activeTab);
    } catch {
      // ignore storage errors
    }
  }, [activeTab]);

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
    // Preserve in-progress invoice data when switching between sidebar tabs
    setActiveTab(tab);
  };

  const startNewInvoice = (templateId: string | null = null) => {
    try {
      localStorage.removeItem(`rrm_unsaved_invoice_${activeTenant.id}`);
    } catch {
      // ignore
    }
    setDraftInvoiceId(null);
    setInitialTemplateId(templateId);
    setBuilderNonce((n) => n + 1);
    setActiveTab('create-invoice');
  };

  return (
    <AppLayout activeTab={activeTab} onNavigate={handleNavigate}>
      {error && <div className="alert alert-error">{error}</div>}

      {activeTab === 'dashboard' && (
        <DashboardPage key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`} onNavigate={handleNavigate} />
      )}

      {/* Keep InvoiceBuilderPage mounted across tab switches so unsaved form data is never lost */}
      <div style={{ display: activeTab === 'create-invoice' ? 'block' : 'none' }}>
        <InvoiceBuilderPage
          key={`${activeTenant.id}-${draftInvoiceId ?? 'new'}-${initialTemplateId ?? 'default'}-${builderNonce}`}
          draftInvoiceId={draftInvoiceId}
          initialTemplateId={initialTemplateId}
          isActive={activeTab === 'create-invoice'}
          onDraftSynced={() => setInvoicesRefreshNonce((n) => n + 1)}
          onResetNew={() => startNewInvoice(null)}
          onIssuedOrSaved={(issued) => {
            setDraftInvoiceId(null);
            setInitialTemplateId(null);
            setAutoPreviewInvoice(issued);
            setBuilderNonce((n) => n + 1);
            setActiveTab('invoices');
          }}
        />
      </div>

      {activeTab === 'invoices' && (
        <InvoicesPage
          key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`}
          onCreateNew={() => startNewInvoice(null)}
          onEditDraft={(id) => {
            setDraftInvoiceId(id);
            setBuilderNonce((n) => n + 1);
            setActiveTab('create-invoice');
          }}
          initialPreviewInvoice={autoPreviewInvoice}
          onClearInitialPreview={clearInitialPreview}
          refreshTrigger={invoicesRefreshNonce}
        />
      )}

      {activeTab === 'templates' && (
        <TemplatesPage
          key={activeTenant.id}
          onUseTemplate={(tplId) => startNewInvoice(tplId)}
        />
      )}

      {activeTab === 'customers' && <CustomersPage key={activeTenant.id} />}

      {activeTab === 'ledger' && (
        <LedgerPage
          key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`}
          initialCustomerId={ledgerCustomerId}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsPage
          key={`${activeTenant.id}-${activeFinancialYear?.id ?? 'none'}`}
          onOpenCustomerLedger={(custId) => {
            setLedgerCustomerId(custId);
            setActiveTab('ledger');
          }}
        />
      )}

      {activeTab === 'backup' && <BackupPage key={activeTenant.id} />}

      <div style={{ display: activeTab === 'settings' ? 'block' : 'none' }}>
        <SettingsPage key={activeTenant.id} />
      </div>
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
