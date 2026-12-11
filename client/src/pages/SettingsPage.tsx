import React, { useCallback, useEffect, useState } from 'react';
import { ROLE_LABELS, ROLES, type Role } from '@smart-inventory/shared';
import { Plus, Shield, Trash2, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NativeDialog } from '../components/ui/NativeDialog';
import { Badge, FormField, PageHeader, PasswordInput } from '../components/ui/Primitives';

interface MemberRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  jobTitle: string;
  mfaEnabled: boolean;
  role: Role;
  status: 'active' | 'suspended';
  lastLoginAt?: string | null;
}

interface AuditItem {
  _id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  summary: string;
  createdAt: string;
}

export function SettingsPage() {
  const { user, activeOrg, can, refreshSession } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'profile' | 'organization' | 'team' | 'audit'>('profile');

  // Profile & MFA
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profileJob, setProfileJob] = useState(user?.jobTitle || '');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpAuthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [disableMfaPwd, setDisableMfaPwd] = useState('');

  // Organization
  const [orgForm, setOrgForm] = useState({
    name: activeOrg?.name || '',
    currency: activeOrg?.currency || 'USD',
    timezone: activeOrg?.timezone || 'UTC',
    allowNegativeStock: activeOrg?.allowNegativeStock || false,
    lowStockThresholdDays: String(activeOrg?.lowStockThresholdDays ?? 14),
    expiryWarningDays: String(activeOrg?.expiryWarningDays ?? 30),
    plan: (activeOrg?.plan || 'starter') as 'starter' | 'growth' | 'enterprise',
  });

  // Team
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [invites, setInvites] = useState<Array<{ id: string; email: string; role: string; expiresAt: string }>>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'manager' | 'staff' | 'viewer'>('staff');
  const [devInviteToken, setDevInviteToken] = useState('');
  const [removeTarget, setRemoveTarget] = useState<MemberRow | null>(null);

  // Audit
  const [auditLogs, setAuditLogs] = useState<AuditItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setProfileName(user?.name || '');
    setProfileJob(user?.jobTitle || '');
  }, [user]);

  useEffect(() => {
    if (activeOrg) {
      setOrgForm({
        name: activeOrg.name,
        currency: activeOrg.currency,
        timezone: activeOrg.timezone,
        allowNegativeStock: activeOrg.allowNegativeStock,
        lowStockThresholdDays: String(activeOrg.lowStockThresholdDays),
        expiryWarningDays: String(activeOrg.expiryWarningDays),
        plan: activeOrg.plan,
      });
    }
  }, [activeOrg]);

  const loadTeamAndAudit = useCallback(async () => {
    if (!activeOrg) return;
    if (can('users:read')) {
      const res = await apiRequest<{ members: MemberRow[]; invites: typeof invites }>('/orgs/members');
      setMembers(res.members);
      setInvites(res.invites);
    }
    if (can('audit:read')) {
      const res = await apiRequest<{ items: AuditItem[] }>('/orgs/audit-logs?limit=40');
      setAuditLogs(res.items);
    }
  }, [activeOrg, can]);

  useEffect(() => {
    loadTeamAndAudit();
  }, [loadTeamAndAudit]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ name: profileName, jobTitle: profileJob }),
      });
      await refreshSession();
      pushToast({ tone: 'success', title: 'Profile updated' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Update failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBeginMfa = async () => {
    const res = await apiRequest<{ secret: string; otpAuthUri: string }>('/auth/mfa/setup', {
      method: 'POST',
    });
    setMfaSetup(res);
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode }),
      });
      setMfaSetup(null);
      setMfaCode('');
      await refreshSession();
      pushToast({ tone: 'success', title: 'MFA enabled on your account' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'MFA verification failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disableMfaPwd }),
      });
      setDisableMfaPwd('');
      await refreshSession();
      pushToast({ tone: 'info', title: 'MFA disabled' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not disable MFA',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/orgs/current', {
        method: 'PATCH',
        body: JSON.stringify({
          name: orgForm.name,
          currency: orgForm.currency,
          timezone: orgForm.timezone,
          allowNegativeStock: orgForm.allowNegativeStock,
          lowStockThresholdDays: Number(orgForm.lowStockThresholdDays),
          expiryWarningDays: Number(orgForm.expiryWarningDays),
          plan: orgForm.plan,
          onboardingCompleted: true,
        }),
      });
      await refreshSession();
      pushToast({ tone: 'success', title: 'Organization settings saved' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to save settings',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ email: string; devInviteToken?: string }>('/orgs/invites', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail,
          name: inviteName || undefined,
          role: inviteRole,
        }),
      });
      if (res.devInviteToken) setDevInviteToken(res.devInviteToken);
      pushToast({ tone: 'success', title: 'Invitation created', message: res.email });
      setInviteEmail('');
      setInviteName('');
      await loadTeamAndAudit();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Invite failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: MemberRow, role: Role) => {
    try {
      await apiRequest(`/orgs/members/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      pushToast({ tone: 'success', title: `Updated ${member.name} to ${ROLE_LABELS[role]}` });
      await loadTeamAndAudit();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Role update failed',
        message: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleRemoveMember = async () => {
    if (!removeTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/orgs/members/${removeTarget.id}`, { method: 'DELETE' });
      pushToast({ tone: 'info', title: `Removed ${removeTarget.email}` });
      setRemoveTarget(null);
      await loadTeamAndAudit();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Removal failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Settings, Security & Team"
        subtitle="Manage your profile, TOTP MFA, organization policies, team roles, and audit log"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Settings' }]}
      />

      <div role="tablist" aria-label="Settings sections" className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'profile', label: 'Profile & MFA', show: true },
          { id: 'organization', label: 'Organization & Billing', show: can('org:update') },
          { id: 'team', label: 'Team & Roles', show: can('users:read') },
          { id: 'audit', label: 'Audit Trail', show: can('audit:read') },
        ]
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`min-h-10 rounded-lg px-4 py-2 text-sm font-medium ${
                tab === t.id
                  ? 'bg-teal-700 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {tab === 'profile' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-4 text-base font-bold text-slate-900">Your Profile</h2>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <FormField label="Email" htmlFor="prof-email">
                <input
                  id="prof-email"
                  type="email"
                  disabled
                  value={user?.email || ''}
                  className="min-h-10 rounded-lg border border-slate-200 bg-slate-100 px-3 text-sm text-slate-600"
                />
              </FormField>
              <FormField label="Full Name" htmlFor="prof-name" required>
                <input
                  id="prof-name"
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
                />
              </FormField>
              <FormField label="Job Title" htmlFor="prof-job">
                <input
                  id="prof-job"
                  type="text"
                  value={profileJob}
                  onChange={(e) => setProfileJob(e.target.value)}
                  className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
                />
              </FormField>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Save Profile
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-teal-700" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">Two-Factor Authentication (TOTP)</h2>
              </div>
              <Badge tone={user?.mfaEnabled ? 'success' : 'neutral'}>
                {user?.mfaEnabled ? 'Enabled' : 'Disabled'}
              </Badge>
            </div>

            {!user?.mfaEnabled ? (
              mfaSetup ? (
                <form onSubmit={handleEnableMfa} className="space-y-3">
                  <p className="text-xs text-slate-600">
                    Add this secret key to your authenticator app, then enter the 6-digit verification code:
                  </p>
                  <div className="rounded-lg bg-slate-100 p-3 font-mono text-xs break-all">
                    Secret: <strong>{mfaSetup.secret}</strong>
                  </div>
                  <FormField label="6-digit Verification Code" htmlFor="mfa-verify-code" required>
                    <input
                      id="mfa-verify-code"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      required
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm tracking-widest"
                    />
                  </FormField>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
                  >
                    Verify &amp; Enable MFA
                  </button>
                </form>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-slate-600">
                    Protect your inventory workspace with standard RFC 6238 authenticator codes.
                  </p>
                  <button
                    type="button"
                    onClick={handleBeginMfa}
                    className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50"
                  >
                    Configure Authenticator App
                  </button>
                </div>
              )
            ) : (
              <form onSubmit={handleDisableMfa} className="space-y-3">
                <p className="text-sm text-slate-600">
                  Enter your current password to disable two-factor authentication.
                </p>
                <FormField label="Current Password" htmlFor="mfa-disable-pwd" required>
                  <PasswordInput
                    id="mfa-disable-pwd"
                    name="password"
                    autoComplete="current-password"
                    required
                    value={disableMfaPwd}
                    onChange={setDisableMfaPwd}
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-10 rounded-lg border border-rose-300 bg-rose-50 px-4 text-sm font-semibold text-rose-800 hover:bg-rose-100"
                >
                  Disable MFA
                </button>
              </form>
            )}
          </section>
        </div>
      )}

      {tab === 'organization' && can('org:update') && (
        <section className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="mb-4 text-base font-bold text-slate-900">Organization &amp; Billing Settings</h2>
          <form onSubmit={handleSaveOrg} className="space-y-4">
            <FormField label="Organization Name" htmlFor="org-name" required>
              <input
                id="org-name"
                type="text"
                required
                value={orgForm.name}
                onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField label="Currency" htmlFor="org-cur">
                <select
                  id="org-cur"
                  value={orgForm.currency}
                  onChange={(e) => setOrgForm({ ...orgForm, currency: e.target.value })}
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                  <option value="INR">INR</option>
                </select>
              </FormField>
              <FormField label="Expiry Alert Threshold (d)" htmlFor="org-exp">
                <input
                  id="org-exp"
                  type="number"
                  min="1"
                  value={orgForm.expiryWarningDays}
                  onChange={(e) => setOrgForm({ ...orgForm, expiryWarningDays: e.target.value })}
                  className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
                />
              </FormField>
              <FormField label="Subscription Plan" htmlFor="org-plan">
                <select
                  id="org-plan"
                  value={orgForm.plan}
                  onChange={(e) =>
                    setOrgForm({ ...orgForm, plan: e.target.value as typeof orgForm.plan })
                  }
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="starter">Starter (10 seats)</option>
                  <option value="growth">Growth (50 seats)</option>
                  <option value="enterprise">Enterprise (250 seats)</option>
                </select>
              </FormField>
            </div>
            <label className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
              <input
                type="checkbox"
                checked={orgForm.allowNegativeStock}
                onChange={(e) => setOrgForm({ ...orgForm, allowNegativeStock: e.target.checked })}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Permit authorized admins/owners to override negative stock checks</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Save Settings
            </button>
          </form>
        </section>
      )}

      {tab === 'team' && can('users:read') && (
        <div className="space-y-4">
          <div className="flex justify-between">
            <h2 className="text-base font-bold text-slate-900">Team Members ({members.length})</h2>
            {can('users:invite') && (
              <button
                type="button"
                onClick={() => {
                  setDevInviteToken('');
                  setInviteOpen(true);
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Invite Team Member
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">MFA</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{m.name}</div>
                      <div className="text-xs text-slate-500">{m.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      {can('users:manage') ? (
                        <select
                          aria-label={`Role for ${m.email}`}
                          value={m.role}
                          onChange={(e) => handleRoleChange(m, e.target.value as Role)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge tone="info">{ROLE_LABELS[m.role]}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={m.status === 'active' ? 'success' : 'danger'}>{m.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs">{m.mfaEnabled ? 'Enabled' : 'Off'}</td>
                    <td className="px-4 py-3 text-right">
                      {can('users:manage') && m.userId !== user?.id && (
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(m)}
                          aria-label={`Remove ${m.email}`}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {invites.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Pending Invitations</h3>
              <ul className="divide-y text-xs">
                {invites.map((inv) => (
                  <li key={inv.id} className="flex justify-between py-2">
                    <span>
                      {inv.email} · <strong>{inv.role}</strong>
                    </span>
                    <span className="text-slate-500">Expires {formatDateTime(inv.expiresAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === 'audit' && can('audit:read') && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {auditLogs.map((log) => (
                <tr key={log._id}>
                  <td className="px-4 py-2.5 text-slate-500">{formatDateTime(log.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    {log.actorEmail} <span className="text-slate-400">({log.actorRole})</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono">{log.action}</td>
                  <td className="px-4 py-2.5 text-slate-800">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NativeDialog open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite Team Member">
        <form onSubmit={handleInviteMember} className="space-y-4">
          <FormField label="Work Email" htmlFor="inv-email" required>
            <input
              id="inv-email"
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
            />
          </FormField>
          <FormField label="Full Name (optional)" htmlFor="inv-name">
            <input
              id="inv-name"
              type="text"
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
            />
          </FormField>
          <FormField label="Assigned Role" htmlFor="inv-role" required>
            <select
              id="inv-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="admin">Admin</option>
              <option value="manager">Manager</option>
              <option value="staff">Staff</option>
              <option value="viewer">Viewer (Read-only)</option>
            </select>
          </FormField>
          {devInviteToken && (
            <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
              <strong>Console Email Invite Token:</strong> <code>{devInviteToken}</code>
            </div>
          )}
          <div className="flex justify-end gap-2 border-t pt-4">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Send Invite
            </button>
          </div>
        </form>
      </NativeDialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleRemoveMember}
        title="Remove team member?"
        message={`Remove ${removeTarget?.email} from ${activeOrg?.name}? Their historical audit entries remain preserved.`}
        confirmLabel="Remove"
        destructive
        busy={busy}
      />
    </div>
  );
}

