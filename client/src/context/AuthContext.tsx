import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  hasPermission,
  type AuthUserDTO,
  type OrganizationSummaryDTO,
  type Permission,
} from '@smart-inventory/shared';
import { apiRequest, configureApiClient } from '../lib/api';

export interface LocationOption {
  id: string;
  name: string;
  code: string;
  type: string;
  isDefault: boolean;
  isActive: boolean;
}

interface AuthContextValue {
  user: AuthUserDTO | null;
  organizations: OrganizationSummaryDTO[];
  activeOrg: OrganizationSummaryDTO | null;
  locations: LocationOption[];
  activeLocationId: string;
  loading: boolean;
  can: (permission: Permission) => boolean;
  setActiveOrgId: (orgId: string) => void;
  setActiveLocationId: (locId: string) => void;
  signIn: (payload: { email: string; password: string; mfaCode?: string }) => Promise<void>;
  signUp: (payload: {
    name: string;
    email: string;
    password: string;
    organizationName?: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  reloadLocations: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const ORG_STORAGE_KEY = 'smart_inventory_active_org';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUserDTO | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationSummaryDTO[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(() =>
    localStorage.getItem(ORG_STORAGE_KEY)
  );
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [activeLocationId, setActiveLocationId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const accessTokenRef = useRef<string | null>(null);
  const orgIdRef = useRef<string | null>(activeOrgId);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);

  const setActiveOrgId = useCallback((orgId: string) => {
    orgIdRef.current = orgId;
    setActiveOrgIdState(orgId);
    localStorage.setItem(ORG_STORAGE_KEY, orgId);
    setActiveLocationId('');
  }, []);

  const applySession = useCallback(
    (data: { user: AuthUserDTO; organizations: OrganizationSummaryDTO[]; accessToken: string }) => {
      accessTokenRef.current = data.accessToken;
      setUser(data.user);
      setOrganizations(data.organizations);

      const saved = localStorage.getItem(ORG_STORAGE_KEY);
      const validSaved = data.organizations.find((o) => o.id === saved);
      const chosen = validSaved?.id || data.organizations[0]?.id || null;

      if (chosen) {
        orgIdRef.current = chosen;
        setActiveOrgIdState(chosen);
        localStorage.setItem(ORG_STORAGE_KEY, chosen);
      } else {
        orgIdRef.current = null;
        setActiveOrgIdState(null);
        localStorage.removeItem(ORG_STORAGE_KEY);
      }
    },
    []
  );

  const doRefreshToken = useCallback(async (): Promise<string | null> => {
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    refreshPromiseRef.current = (async () => {
      try {
        const res = await apiRequest<{
          user: AuthUserDTO;
          organizations: OrganizationSummaryDTO[];
          accessToken: string;
        }>('/auth/refresh', { method: 'POST' }, false);
        applySession(res);
        return res.accessToken;
      } catch {
        accessTokenRef.current = null;
        setUser(null);
        setOrganizations([]);
        return null;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();
    return refreshPromiseRef.current;
  }, [applySession]);

  configureApiClient({
    getAccessToken: () => accessTokenRef.current,
    getOrgId: () => orgIdRef.current,
    onRefresh: doRefreshToken,
  });

  const reloadLocations = useCallback(async () => {
    if (!orgIdRef.current || !accessTokenRef.current) {
      setLocations([]);
      return;
    }
    try {
      const locs = await apiRequest<LocationOption[]>('/locations');
      setLocations(locs.filter((l) => l.isActive));
    } catch {
      setLocations([]);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      await doRefreshToken();
      if (mounted) setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [doRefreshToken]);

  useEffect(() => {
    if (user && activeOrgId) {
      reloadLocations();
    } else {
      setLocations([]);
    }
  }, [user, activeOrgId, reloadLocations]);

  const signIn = async (payload: { email: string; password: string; mfaCode?: string }) => {
    const res = await apiRequest<{
      user: AuthUserDTO;
      organizations: OrganizationSummaryDTO[];
      accessToken: string;
    }>('/auth/signin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applySession(res);
  };

  const signUp = async (payload: {
    name: string;
    email: string;
    password: string;
    organizationName?: string;
  }) => {
    const res = await apiRequest<{
      user: AuthUserDTO;
      organizations: OrganizationSummaryDTO[];
      accessToken: string;
    }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applySession(res);
  };

  const signOut = async () => {
    await apiRequest('/auth/signout', { method: 'POST' }).catch(() => {});
    accessTokenRef.current = null;
    orgIdRef.current = null;
    setUser(null);
    setOrganizations([]);
    setActiveOrgIdState(null);
    setLocations([]);
  };

  const refreshSession = async () => {
    const me = await apiRequest<{ user: AuthUserDTO; organizations: OrganizationSummaryDTO[] }>('/auth/me');
    setUser(me.user);
    setOrganizations(me.organizations);
    const chosen = me.organizations.find((o) => o.id === orgIdRef.current)?.id || me.organizations[0]?.id || null;
    if (chosen) setActiveOrgId(chosen);
  };

  const activeOrg = organizations.find((o) => o.id === activeOrgId) || null;

  const can = useCallback(
    (permission: Permission) => hasPermission(activeOrg?.role, permission),
    [activeOrg?.role]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        organizations,
        activeOrg,
        locations,
        activeLocationId,
        loading,
        can,
        setActiveOrgId,
        setActiveLocationId,
        signIn,
        signUp,
        signOut,
        refreshSession,
        reloadLocations,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

