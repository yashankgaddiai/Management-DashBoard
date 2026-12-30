import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { BrandMark, ThemeToggle } from './BrandMark.tsx';

interface AdminAuthScreenProps {
  setupRequired: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: () => void;
  onBackToClient: () => void;
}

export function AdminAuthScreen({
  setupRequired,
  isDark,
  onToggleTheme,
  onAuthenticated,
  onBackToClient,
}: AdminAuthScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [clientPassword, setClientPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      if (setupRequired) {
        if (!email.trim() || !password) {
          setError('Enter an administrator email and password.');
          setSubmitting(false);
          return;
        }
        await apiFetch('/api/auth/admin/setup', {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            password,
            clientPassword: clientPassword.trim() || undefined,
          }),
        });
      } else {
        await apiFetch('/api/auth/admin/login', {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim() || undefined,
            password,
          }),
        });
      }
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F3F5] dark:bg-[#0B0D12] pb-[env(safe-area-inset-bottom)]">
      <header className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <BrandMark label="S Labs Studio" />
        </div>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
          <button
            type="button"
            onClick={onBackToClient}
            className="inline-flex items-center gap-1.5 h-10 sm:h-9 px-2 text-xs sm:text-sm font-medium text-[#5C6470] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Client Portal</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-10">
        <div className="w-full max-w-[460px] card-surface p-6 sm:p-10">
          <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white mb-5 sm:mb-6">
            <ShieldCheck className="h-5 w-5" />
          </div>

          <h1 className="font-display text-3xl font-bold tracking-tight text-[#0B0D10] dark:text-white">
            {setupRequired ? 'Claim Manager Access' : 'Manager Sign In'}
          </h1>
          <p className="text-sm text-[#5C6470] dark:text-[#9CA3AF] mt-2 leading-relaxed">
            {setupRequired
              ? 'Create your administrator credentials to manage spreadsheets, video visibility, and client access passwords. This setup locks automatically once claimed.'
              : 'Sign in with your administrator account to synchronize spreadsheets and publish client videos.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
            <div>
              <label
                htmlFor="admin-email"
                className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
              >
                Administrator Email
              </label>
              <input
                id="admin-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="manager@studio.com"
                className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#13161D]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
              >
                {setupRequired ? 'Create Admin Password (min 8 characters)' : 'Password'}
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 pr-12 text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#13161D]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-10 w-10 inline-flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#0B0D10] dark:hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {setupRequired && (
              <div>
                <label
                  htmlFor="initial-client-password"
                  className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
                >
                  Initial Client Portal Password (optional)
                </label>
                <input
                  id="initial-client-password"
                  type="password"
                  autoComplete="new-password"
                  value={clientPassword}
                  onChange={(e) => setClientPassword(e.target.value)}
                  placeholder="Min 6 characters — or set later"
                  className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#13161D]"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl p-3.5 text-sm bg-[#FEF2F2] dark:bg-[#291114] border border-[#FECACA] dark:border-[#7F1D1D] text-[#991B1B] dark:text-[#FCA5A5]"
              >
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 mt-2 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Please wait…'
                : setupRequired
                  ? 'Save Credentials & Open Console'
                  : 'Sign In'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
