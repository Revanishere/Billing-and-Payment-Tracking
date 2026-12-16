import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { getIndianFinancialYearBounds } from '../lib/formatters';
import type { FinancialYear, Tenant, TenantMembership, TenantRole } from '../types/database';

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  memberships: TenantMembership[];
  activeTenant: Tenant | null;
  activeRole: TenantRole | null;
  financialYears: FinancialYear[];
  activeFinancialYear: FinancialYear | null;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ needsEmailConfirmation: boolean }>;
  signOut: () => Promise<void>;
  createTenantWorkspace: (params: {
    businessName: string;
    phone: string;
    email: string;
    address: string;
  }) => Promise<void>;
  switchTenant: (tenantId: string) => Promise<void>;
  switchFinancialYear: (fyId: string) => void;
  refreshWorkspace: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const ACTIVE_TENANT_KEY = 'rrm_active_tenant_id';
const ACTIVE_FY_KEY = 'rrm_active_fy_id';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [activeRole, setActiveRole] = useState<TenantRole | null>(null);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [activeFinancialYear, setActiveFinancialYear] = useState<FinancialYear | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadedUserIdRef = useRef<string | null>(null);

  const loadFinancialYears = useCallback(async (tenantId: string) => {
    if (!supabase) return;
    const { data, error: fyErr } = await supabase
      .from('financial_years')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('start_date', { ascending: false });

    if (fyErr) throw fyErr;
    const list = (data ?? []) as FinancialYear[];
    setFinancialYears(list);

    const savedFyId = localStorage.getItem(ACTIVE_FY_KEY);
    const preferred =
      list.find((f) => f.id === savedFyId) ??
      list.find((f) => f.is_active) ??
      list[0] ??
      null;

    setActiveFinancialYear(preferred);
    if (preferred) {
      localStorage.setItem(ACTIVE_FY_KEY, preferred.id);
    }
  }, []);

  const loadWorkspace = useCallback(
    async (userId: string) => {
      if (!supabase) return;
      setError(null);
      const { data, error: memErr } = await supabase
        .from('tenant_users')
        .select('id, tenant_id, user_id, full_name, email, role, is_active, tenant:tenants(*)')
        .eq('user_id', userId)
        .eq('is_active', true);

      if (memErr) throw memErr;

      const normalized = ((data ?? []) as unknown as Array<TenantMembership & { tenant: Tenant | Tenant[] }>)
        .map((m) => ({
          ...m,
          tenant: Array.isArray(m.tenant) ? m.tenant[0] : m.tenant,
        }))
        .filter((m) => Boolean(m.tenant));

      setMemberships(normalized);
      loadedUserIdRef.current = userId;

      if (normalized.length === 0) {
        setActiveTenant(null);
        setActiveRole(null);
        setFinancialYears([]);
        setActiveFinancialYear(null);
        return;
      }

      const savedTenantId = localStorage.getItem(ACTIVE_TENANT_KEY);
      const selected = normalized.find((m) => m.tenant_id === savedTenantId) ?? normalized[0];
      setActiveTenant(selected.tenant);
      setActiveRole(selected.role);
      localStorage.setItem(ACTIVE_TENANT_KEY, selected.tenant_id);

      await loadFinancialYears(selected.tenant_id);
    },
    [loadFinancialYears]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        if (data.session?.user && loadedUserIdRef.current !== data.session.user.id) {
          loadedUserIdRef.current = data.session.user.id;
          await loadWorkspace(data.session.user.id);
        }
      })
      .catch((err) => {
        loadedUserIdRef.current = null;
        if (mounted) setError(err instanceof Error ? err.message : 'Failed to initialize session');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (nextSession) {
        setSession(nextSession);
      }

      if (event === 'SIGNED_OUT') {
        loadedUserIdRef.current = null;
        setSession(null);
        setMemberships([]);
        setActiveTenant(null);
        setActiveRole(null);
        setFinancialYears([]);
        setActiveFinancialYear(null);
        setLoading(false);
        return;
      }

      if (!nextSession?.user) {
        return;
      }

      // Never unmount or reload the UI on tab focus / token refresh / initial duplicate for the same user
      if (
        event === 'TOKEN_REFRESHED' ||
        event === 'INITIAL_SESSION' ||
        event === 'USER_UPDATED' ||
        loadedUserIdRef.current === nextSession.user.id
      ) {
        return;
      }

      loadedUserIdRef.current = nextSession.user.id;
      setLoading(true);
      loadWorkspace(nextSession.user.id)
        .catch((err) => {
          loadedUserIdRef.current = null;
          setError(err instanceof Error ? err.message : 'Workspace error');
        })
        .finally(() => setLoading(false));
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadWorkspace]);

  const signIn = async (email: string, password: string) => {
    if (!supabase) throw new Error('Supabase is not configured');
    setError(null);
    const { error: signErr } = await supabase.auth.signInWithPassword({ email, password });
    if (signErr) throw signErr;
  };

  const signUp = async (email: string, password: string, fullName: string) => {
    if (!supabase) throw new Error('Supabase is not configured');
    setError(null);
    const { data, error: signErr } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName },
      },
    });
    if (signErr) throw signErr;
    return { needsEmailConfirmation: !data.session };
  };

  const signOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    localStorage.removeItem(ACTIVE_TENANT_KEY);
    localStorage.removeItem(ACTIVE_FY_KEY);
  };

  const createTenantWorkspace = async (params: {
    businessName: string;
    phone: string;
    email: string;
    address: string;
  }) => {
    if (!supabase || !session?.user) throw new Error('Not authenticated');
    const fy = getIndianFinancialYearBounds();
    const { error: rpcErr } = await supabase.rpc('create_tenant_workspace', {
      p_business_name: params.businessName,
      p_phone: params.phone,
      p_email: params.email,
      p_address: params.address,
      p_fy_code: fy.code,
      p_fy_start: fy.start_date,
      p_fy_end: fy.end_date,
    });
    if (rpcErr) throw rpcErr;
    await loadWorkspace(session.user.id);
  };

  const switchTenant = async (tenantId: string) => {
    const found = memberships.find((m) => m.tenant_id === tenantId);
    if (!found) return;
    setActiveTenant(found.tenant);
    setActiveRole(found.role);
    localStorage.setItem(ACTIVE_TENANT_KEY, found.tenant_id);
    localStorage.removeItem(ACTIVE_FY_KEY);
    await loadFinancialYears(found.tenant_id);
  };

  const switchFinancialYear = (fyId: string) => {
    const found = financialYears.find((f) => f.id === fyId);
    if (!found) return;
    setActiveFinancialYear(found);
    localStorage.setItem(ACTIVE_FY_KEY, found.id);
  };

  const refreshWorkspace = async () => {
    if (session?.user) {
      await loadWorkspace(session.user.id);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        configured: isSupabaseConfigured,
        loading,
        session,
        user: session?.user ?? null,
        memberships,
        activeTenant,
        activeRole,
        financialYears,
        activeFinancialYear,
        error,
        signIn,
        signUp,
        signOut,
        createTenantWorkspace,
        switchTenant,
        switchFinancialYear,
        refreshWorkspace,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
