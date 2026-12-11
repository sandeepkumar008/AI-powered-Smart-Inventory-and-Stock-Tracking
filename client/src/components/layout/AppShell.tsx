import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  ClipboardList,
  LogOut,
  MapPin,
  Menu,
  Package,
  Settings,
  ShoppingCart,
  Sparkles,
  Truck,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '@smart-inventory/shared';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  show: boolean;
}

export function AppShell() {
  const {
    user,
    organizations,
    activeOrg,
    locations,
    activeLocationId,
    setActiveOrgId,
    setActiveLocationId,
    can,
    signOut,
  } = useAuth();

  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    if (drawerOpen && !el.open) el.showModal();
    if (!drawerOpen && el.open) el.close();
  }, [drawerOpen]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    async function loadUnread() {
      if (!activeOrg) return;
      try {
        const res = await apiRequest<{ unreadCount: number }>('/alerts');
        if (active) setUnreadAlerts(res.unreadCount);
      } catch {
        // Ignore transient poll errors
      }
    }
    loadUnread();
    const timer = window.setInterval(loadUnread, 45000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeOrg, location.pathname]);

  const navItems: NavItem[] = [
    { to: '/dashboard', label: 'Dashboard', icon: Activity, show: can('reports:read') },
    { to: '/products', label: 'Products', icon: Package, show: can('products:read') },
    { to: '/stock', label: 'Stock Control', icon: Boxes, show: can('stock:read') },
    { to: '/locations', label: 'Locations', icon: MapPin, show: can('locations:read') },
    {
      to: '/purchasing',
      label: 'Suppliers & POs',
      icon: Truck,
      show: can('suppliers:read') || can('purchases:read'),
    },
    { to: '/sales', label: 'Sales & Orders', icon: ShoppingCart, show: can('sales:read') },
    { to: '/alerts', label: 'Alerts', icon: Bell, show: can('alerts:read') },
    { to: '/reports', label: 'Reports', icon: BarChart3, show: can('reports:read') },
    { to: '/ai', label: 'AI Assistant', icon: Sparkles, show: can('ai:read') },
    { to: '/settings', label: 'Settings & Team', icon: Settings, show: true },
  ].filter((n) => n.show);

  const handleSignOut = async () => {
    await signOut();
    navigate('/signin');
  };

  const renderNavLinks = () => (
    <ul className="space-y-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <li key={item.to}>
            <NavLink
              to={item.to}
              className={({ isActive }) =>
                `group flex min-h-10 items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'border-l-4 border-teal-700 bg-teal-50 text-teal-900 font-semibold'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                <span>{item.label}</span>
              </span>
              {item.to === '/alerts' && unreadAlerts > 0 && (
                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
                  {unreadAlerts}
                </span>
              )}
            </NavLink>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Mobile Navigation Drawer (<dialog>) */}
      <dialog
        ref={drawerRef}
        aria-label="Navigation menu"
        className="dialog-drawer lg:hidden"
        onClose={() => setDrawerOpen(false)}
      >
        <div className="flex h-full flex-col bg-white p-4">
          <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
              </div>
              <span className="font-bold text-slate-900">Smart Inventory</span>
            </div>
            <button
              type="button"
              autoFocus
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <nav aria-label="Mobile Primary" className="flex-1 overflow-y-auto">
            {renderNavLinks()}
          </nav>
        </div>
      </dialog>

      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white shadow-xs">
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-bold leading-tight text-slate-900">Smart Inventory</div>
              <div className="text-[11px] font-medium text-slate-500">Operations &amp; AI Suite</div>
            </div>
          </div>

          <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
            {renderNavLinks()}
          </nav>

          {activeOrg && (
            <div className="border-t border-slate-200 p-4 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">{activeOrg.name}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                  {ROLE_LABELS[activeOrg.role]}
                </span>
              </div>
              <div className="mt-1 text-slate-500">
                Plan: <span className="capitalize">{activeOrg.plan}</span> · {activeOrg.currency}
              </div>
            </div>
          )}
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur-sm sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              {/* Organization Selector */}
              <div className="flex items-center gap-2">
                <Building2 className="hidden h-4 w-4 text-slate-400 sm:block" aria-hidden="true" />
                <label htmlFor="org-switcher" className="sr-only">
                  Active organization
                </label>
                <select
                  id="org-switcher"
                  value={activeOrg?.id || ''}
                  onChange={(e) => setActiveOrgId(e.target.value)}
                  className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800"
                >
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} ({ROLE_LABELS[org.role]})
                    </option>
                  ))}
                </select>
              </div>

              {/* Global Location Filter Selector */}
              <div className="flex items-center gap-2">
                <MapPin className="hidden h-4 w-4 text-slate-400 sm:block" aria-hidden="true" />
                <label htmlFor="location-switcher" className="sr-only">
                  Filter by location
                </label>
                <select
                  id="location-switcher"
                  value={activeLocationId}
                  onChange={(e) => setActiveLocationId(e.target.value)}
                  className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-700"
                >
                  <option value="">All Locations</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/alerts')}
                aria-label={`Notifications (${unreadAlerts} unread)`}
                className="relative inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-100"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadAlerts > 0 && (
                  <span className="ml-1.5 rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                    {unreadAlerts}
                  </span>
                )}
              </button>

              <div className="hidden text-right sm:block">
                <div className="text-xs font-semibold text-slate-900">{user?.name}</div>
                <div className="text-[11px] text-slate-500">{user?.email}</div>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

