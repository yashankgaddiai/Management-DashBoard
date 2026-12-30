import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  Link2,
} from 'lucide-react';
import type { ClientRecord } from '../../../shared/types.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';

interface AdminAccessTabProps {
  client: ClientRecord;
  onUpdated: (client: ClientRecord) => void;
  onOpenClientPortal: (slug: string) => void;
}

export function AdminAccessTab({
  client,
  onUpdated,
  onOpenClientPortal,
}: AdminAccessTabProps) {
  const [name, setName] = useState(client.name);
  const [studioName, setStudioName] = useState(client.studioName);
  const [slug, setSlug] = useState(client.slug);
  const [logoUrl, setLogoUrl] = useState(client.logoUrl ?? '');
  const [contactMessage, setContactMessage] = useState(client.contactMessage);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [revokeSessions, setRevokeSessions] = useState(true);
  const [savingPass, setSavingPass] = useState(false);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);
  const [passError, setPassError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const shareUrl = `${window.location.origin}/c/${client.slug}`;

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSettingsError(null);
    setSettingsSuccess(null);
    setSavingSettings(true);
    try {
      const res = await apiFetch<{ client: ClientRecord }>('/api/admin/client', {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          studioName: studioName.trim(),
          slug: slug.trim().toLowerCase(),
          logoUrl: logoUrl.trim() || null,
          contactMessage: contactMessage.trim(),
        }),
      });
      onUpdated(res.client);
      setSettingsSuccess('Client branding and portal URL updated.');
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Failed to save client settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleUpdatePassword(e: FormEvent) {
    e.preventDefault();
    setPassError(null);
    setPassSuccess(null);

    if (newPassword.length < 6) {
      setPassError('Client dashboard password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassError('Passwords do not match.');
      return;
    }

    setSavingPass(true);
    try {
      const res = await apiFetch<{ client: ClientRecord }>('/api/admin/client/password', {
        method: 'POST',
        body: JSON.stringify({
          password: newPassword,
          revokeSessions,
        }),
      });
      onUpdated(res.client);
      setNewPassword('');
      setConfirmPassword('');
      setPassSuccess(
        revokeSessions
          ? 'Client password updated and previous client sessions were signed out.'
          : 'Client password updated.',
      );
    } catch (err) {
      setPassError(err instanceof ApiError ? err.message : 'Failed to update client password.');
    } finally {
      setSavingPass(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Private Share URL */}
      <section className="card-surface p-4 sm:p-6">
        <div className="flex items-center gap-2.5 mb-2">
          <Link2 className="h-5 w-5 text-[#2563EB]" />
          <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
            Private Client Dashboard URL
          </h2>
        </div>
        <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mb-4">
          Share this URL with your client. No project name, video title, or count is exposed until they authenticate.
        </p>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="Private client dashboard URL"
            className="flex-1 h-11 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] px-4 font-mono text-xs text-[#0B0D10] dark:text-white"
          />
          <button
            type="button"
            onClick={handleCopyUrl}
            className="h-11 px-4 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            {copiedUrl ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenClientPortal(client.slug)}
            className="h-11 px-4 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] text-xs font-semibold text-[#0B0D10] dark:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2430] inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <span>Open Portal</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        {/* Client Password Management */}
        <section className="card-surface p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-5 w-5 text-[#2563EB]" />
              <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
                Client Password
              </h2>
            </div>
            <span
              className={`text-xs font-medium ${
                client.hasPassword
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : 'text-[#B45309] dark:text-[#FBBF24]'
              }`}
            >
              {client.hasPassword ? 'Configured' : 'Not set yet'}
            </span>
          </div>
          <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mb-5">
            Passwords are stored only as salted bcrypt hashes on the server. Plaintext values are never saved or returned.
          </p>

          <form onSubmit={handleUpdatePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5">
                {client.hasPassword ? 'New Client Password' : 'Set Initial Client Password'}
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 pr-12 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((p) => !p)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#6B7280] cursor-pointer"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5">
                Confirm Client Password
              </label>
              <input
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-4 text-base sm:text-sm text-[#0B0D10] dark:text-white"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#D1D5DB] cursor-pointer">
              <input
                type="checkbox"
                checked={revokeSessions}
                onChange={(e) => setRevokeSessions(e.target.checked)}
                className="accent-[#2563EB]"
              />
              <span>Sign out existing client sessions after changing password</span>
            </label>

            {passError && (
              <div className="flex items-start gap-2 rounded-xl p-3 text-xs bg-[#FEF2F2] dark:bg-[#291114] text-[#991B1B] dark:text-[#FCA5A5]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{passError}</span>
              </div>
            )}
            {passSuccess && (
              <div className="flex items-start gap-2 rounded-xl p-3 text-xs bg-[#F0FDF4] dark:bg-[#0D2318] text-[#166534] dark:text-[#86EFAC]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{passSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={savingPass}
              className="w-full sm:w-auto h-11 sm:h-10 px-5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingPass ? 'Updating…' : 'Save Client Password'}
            </button>
          </form>
        </section>

        {/* Client Branding */}
        <section className="card-surface p-4 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white mb-2">
            Client & Studio Branding
          </h2>
          <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mb-5">
            Shown only after the client enters the correct password.
          </p>

          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Client Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Studio Name
                </label>
                <input
                  type="text"
                  required
                  value={studioName}
                  onChange={(e) => setStudioName(e.target.value)}
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Portal URL Slug
                </label>
                <input
                  type="text"
                  required
                  pattern="[a-z0-9-]+"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 font-mono text-base sm:text-xs text-[#0B0D10] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Logo URL (optional)
                </label>
                <input
                  type="url"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                Footer Contact Message
              </label>
              <input
                type="text"
                value={contactMessage}
                onChange={(e) => setContactMessage(e.target.value)}
                className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
              />
            </div>

            {settingsError && (
              <div className="text-xs text-[#DC2626]">{settingsError}</div>
            )}
            {settingsSuccess && (
              <div className="text-xs text-[#15803D] dark:text-[#4ADE80]">{settingsSuccess}</div>
            )}

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full sm:w-auto h-11 sm:h-10 px-5 rounded-xl bg-[#0F1115] dark:bg-[#1F2430] text-white text-xs font-semibold hover:bg-[#232833] cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? 'Saving…' : 'Save Branding'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
