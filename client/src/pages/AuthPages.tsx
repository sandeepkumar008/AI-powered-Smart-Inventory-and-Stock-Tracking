import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, KeyRound, ShieldCheck, Building2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ApiClientError, apiRequest } from '../lib/api';
import { FormField, PasswordInput } from '../components/ui/Primitives';

const DEMO_ACCOUNTS = [
  { label: 'Owner (Acme Supply)', email: 'owner@acme.demo', password: 'Password123!' },
  { label: 'Manager (Acme Supply)', email: 'manager@acme.demo', password: 'Password123!' },
  { label: 'Staff (Acme Supply)', email: 'staff@acme.demo', password: 'Password123!' },
  { label: 'Viewer (Acme Supply)', email: 'viewer@acme.demo', password: 'Password123!' },
];

export function SignInPage() {
  const { signIn } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submitCredentials = async (creds: { email: string; password: string; mfaCode?: string }) => {
    setError('');
    setSubmitting(true);
    try {
      await signIn(creds);
      pushToast({ tone: 'success', title: 'Signed in', message: `Welcome back, ${creds.email}` });
      navigate('/dashboard');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'MFA_REQUIRED') {
        setMfaRequired(true);
        setError('Two-factor authentication is enabled on this account. Enter your 6-digit code.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCredentials({
      email,
      password,
      ...(mfaRequired && mfaCode ? { mfaCode } : {}),
    });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <main className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
            <ClipboardList className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Sign in to Smart Inventory</h1>
          <p className="mt-1 text-sm text-slate-600">
            Multi-location stock operations &amp; AI demand intelligence
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Email address" htmlFor="signin-email" required>
              <input
                id="signin-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-900"
              />
            </FormField>

            <FormField label="Password" htmlFor="signin-password" required>
              <PasswordInput
                id="signin-password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={setPassword}
              />
            </FormField>

            {mfaRequired && (
              <FormField
                label="6-digit Authenticator Code"
                htmlFor="signin-mfa"
                hint="Enter the current TOTP code from your authenticator app."
                required
              >
                <input
                  id="signin-mfa"
                  name="mfaCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base tracking-widest text-slate-900"
                />
              </FormField>
            )}

            <div className="flex items-center justify-between text-sm">
              <Link to="/reset-password" className="font-medium text-teal-700 hover:text-teal-800 hover:underline">
                Forgot password?
              </Link>
              <Link to="/signup" className="font-medium text-slate-700 hover:text-slate-900 hover:underline">
                Create account
              </Link>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-200 pt-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Seeded Demo Accounts (Quick Sign-In)
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEMO_ACCOUNTS.map((demo) => (
                <button
                  key={demo.email}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setEmail(demo.email);
                    setPassword(demo.password);
                    submitCredentials(demo);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs hover:border-teal-500 hover:bg-teal-50"
                >
                  <div className="font-semibold text-slate-800">{demo.label}</div>
                  <div className="text-slate-500">{demo.email}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function SignUpPage() {
  const { signUp } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signUp({
        name,
        email,
        password,
        ...(organizationName.trim() ? { organizationName: organizationName.trim() } : {}),
      });
      pushToast({ tone: 'success', title: 'Account created' });
      navigate(organizationName.trim() ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <main className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Create your Smart Inventory account</h1>
          <p className="mt-1 text-sm text-slate-600">
            Start tracking products, warehouses, and demand forecasts
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Full name" htmlFor="signup-name" required>
              <input
                id="signup-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-900"
              />
            </FormField>

            <FormField label="Work email" htmlFor="signup-email" required>
              <input
                id="signup-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-900"
              />
            </FormField>

            <FormField
              label="Password"
              htmlFor="signup-password"
              hint="At least 8 characters including letters and a number."
              required
            >
              <PasswordInput
                id="signup-password"
                name="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={setPassword}
              />
            </FormField>

            <FormField
              label="Organization name (optional)"
              htmlFor="signup-org"
              hint="Leave blank to complete the organization onboarding wizard next."
            >
              <input
                id="signup-org"
                name="organizationName"
                type="text"
                autoComplete="organization"
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-900"
              />
            </FormField>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>

          <p className="mt-4 text-center text-sm text-slate-600">
            Already have an account?{' '}
            <Link to="/signin" className="font-semibold text-teal-700 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

export function ResetPasswordPage() {
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [step, setStep] = useState<'request' | 'confirm'>('request');
  const [devPreviewToken, setDevPreviewToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ sent: boolean; devResetToken?: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      if (res.devResetToken) {
        setDevPreviewToken(res.devResetToken);
        setToken(res.devResetToken);
      }
      setStep('confirm');
      pushToast({
        tone: 'info',
        title: 'Reset requested',
        message: 'If the email exists, reset instructions have been dispatched.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request password reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password: newPassword }),
      });
      pushToast({ tone: 'success', title: 'Password updated', message: 'Sign in with your new password.' });
      navigate('/signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <main className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-white">
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Reset your password</h1>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
              {error}
            </div>
          )}

          {devPreviewToken && (
            <div className="mb-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
              <strong>Development Email Console Preview:</strong> Reset token pre-filled below (
              <code>{devPreviewToken.slice(0, 12)}…</code>).
            </div>
          )}

          {step === 'request' ? (
            <form onSubmit={handleRequest} className="space-y-4">
              <FormField label="Account email" htmlFor="reset-email" required>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-base"
                />
              </FormField>
              <button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {busy ? 'Sending…' : 'Send reset token'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirm} className="space-y-4">
              <FormField label="Reset token" htmlFor="reset-token" required>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 font-mono text-sm"
                />
              </FormField>
              <FormField label="New password" htmlFor="reset-new-password" required>
                <PasswordInput
                  id="reset-new-password"
                  name="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={setNewPassword}
                />
              </FormField>
              <button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {busy ? 'Updating…' : 'Reset password'}
              </button>
            </form>
          )}

          <div className="mt-4 text-center text-sm">
            <Link to="/signin" className="font-medium text-teal-700 hover:underline">
              Back to Sign In
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

export function OnboardingWizardPage() {
  const { user, refreshSession, setActiveOrgId, reloadLocations } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [orgName, setOrgName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [timezone, setTimezone] = useState('UTC');
  const [defaultLocationName, setDefaultLocationName] = useState('Main Warehouse');
  const [defaultLocationCode, setDefaultLocationCode] = useState('MAIN');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const created = await apiRequest<{ id: string }>('/orgs', {
        method: 'POST',
        body: JSON.stringify({
          name: orgName,
          currency,
          timezone,
          defaultLocationName,
          defaultLocationCode,
        }),
      });
      await refreshSession();
      setActiveOrgId(created.id);
      await reloadLocations();
      pushToast({ tone: 'success', title: 'Workspace created', message: `${orgName} is ready.` });
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create organization.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <main className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Organization Onboarding</h1>
            <p className="text-sm text-slate-600">
              Welcome, {user?.name}. Set up your first organization &amp; stock location.
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Organization / Company name" htmlFor="onboard-org" required>
            <input
              id="onboard-org"
              type="text"
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g., Northwind Logistics LLC"
              className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-base"
            />
          </FormField>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Currency" htmlFor="onboard-currency" required>
              <select
                id="onboard-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base"
              >
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="INR">INR (₹)</option>
                <option value="CAD">CAD ($)</option>
              </select>
            </FormField>

            <FormField label="Timezone" htmlFor="onboard-tz" required>
              <input
                id="onboard-tz"
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-base"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Primary warehouse/store name" htmlFor="onboard-loc" required>
              <input
                id="onboard-loc"
                type="text"
                required
                value={defaultLocationName}
                onChange={(e) => setDefaultLocationName(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-base"
              />
            </FormField>

            <FormField label="Location code" htmlFor="onboard-code" required>
              <input
                id="onboard-code"
                type="text"
                required
                value={defaultLocationCode}
                onChange={(e) => setDefaultLocationCode(e.target.value.toUpperCase())}
                className="min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-base uppercase"
              />
            </FormField>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-11 w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {busy ? 'Creating workspace…' : 'Launch workspace'}
          </button>
        </form>
      </main>
    </div>
  );
}

