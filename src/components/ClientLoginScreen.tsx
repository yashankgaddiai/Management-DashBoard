import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, ArrowRight, AlertCircle, Clock } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { BrandMark, ThemeToggle } from './BrandMark.tsx';

interface ClientLoginScreenProps {
  slug: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: () => void;
  onOpenAdmin: () => void;
}

export function ClientLoginScreen({
  slug,
  isDark,
  onToggleTheme,
  onAuthenticated,
  onOpenAdmin,
}: ClientLoginScreenProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [countdownSec, setCountdownSec] = useState(0);
  const [portalConfigured, setPortalConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ ready: boolean }>(`/api/client/${encodeURIComponent(slug)}/status`)
      .then((res) => {
        if (active) setPortalConfigured(res.ready);
      })
      .catch(() => {
        if (active) setPortalConfigured(true);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (countdownSec <= 0) {
      if (isRateLimited) setIsRateLimited(false);
      return;
    }
    const timer = window.setInterval(() => {
      setCountdownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [countdownSec, isRateLimited]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || isRateLimited) return;
    setError(null);
    if (!password.trim()) {
      setError('Enter your access password.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/api/auth/client/${encodeURIComponent(slug)}/login`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 429) {
          setIsRateLimited(true);
          setCountdownSec(err.retryAfterSec ?? 300);
        }
      } else {
        setError('Unable to verify your password right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const mins = Math.floor(countdownSec / 60);
  const secs = countdownSec % 60;

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F3F5] dark:bg-[#0B0D12] pb-[env(safe-area-inset-bottom)]">
      <header className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
        <BrandMark label="Video Delivery" />
        <div className="flex items-center gap-2 sm:gap-3">
          <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
          <button
            type="button"
            onClick={onOpenAdmin}
            className="text-xs sm:text-sm font-medium text-[#5C6470] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer px-2.5 sm:px-3 min-h-[40px] rounded-lg inline-flex items-center"
          >
            Manager Login
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-[440px]">
          <div className="card-surface p-6 sm:p-10">
            <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#EFF6FF] dark:bg-[#172554] text-[#2563EB] dark:text-[#60A5FA] mb-5 sm:mb-6">
              <Lock className="h-5 w-5" />
            </div>

            <h1 className="font-display text-[26px] sm:text-[32px] font-bold tracking-tight text-[#0B0D10] dark:text-white leading-tight [text-wrap:balance]">
              Your videos are ready
            </h1>
            <p className="text-sm sm:text-[15px] text-[#5C6470] dark:text-[#9CA3AF] mt-2 leading-relaxed">
              Enter your private access password to view completed and delivered videos.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 sm:mt-7 space-y-5" noValidate>
              <div>
                <label
                  htmlFor="client-password-input"
                  className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-2"
                >
                  Private Access Password
                </label>
                <div className="relative">
                  <input
                    id="client-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    enterKeyHint="go"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting || isRateLimited}
                    placeholder="Enter access password"
                    className="w-full h-12 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 pr-14 text-base sm:text-[15px] text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#13161D] focus:border-[#2563EB] transition-colors disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-11 w-11 inline-flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2430] transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className={`flex items-start gap-2.5 rounded-xl p-3.5 text-sm border ${
                    isRateLimited
                      ? 'bg-[#FFFBEB] dark:bg-[#291E0B] border-[#FDE68A] dark:border-[#78350F] text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#FEF2F2] dark:bg-[#291114] border-[#FECACA] dark:border-[#7F1D1D] text-[#991B1B] dark:text-[#FCA5A5]'
                  }`}
                >
                  {isRateLimited ? (
                    <Clock className="h-4 w-4 mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p>{error}</p>
                    {isRateLimited && countdownSec > 0 && (
                      <p className="font-mono text-xs tabular-nums mt-1 opacity-90">
                        Try again in {mins}:{String(secs).padStart(2, '0')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {portalConfigured === false && !error && (
                <div className="rounded-xl p-3.5 text-xs bg-[#F3F4F6] dark:bg-[#1A1F29] text-[#4B5563] dark:text-[#9CA3AF] border border-[#E5E7EB] dark:border-[#262C3A]">
                  This portal has not had a client password set yet. A production manager can set one in the Manager console.
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || isRateLimited}
                className="w-full h-12 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-[15px] font-semibold hover:bg-[#1E222A] dark:hover:bg-[#1D4ED8] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <span>Verifying…</span>
                ) : (
                  <>
                    <span>Open Dashboard</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-7 pt-6 border-t border-[#ECEEF1] dark:border-[#232833] text-center">
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Contact the production team for access
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
