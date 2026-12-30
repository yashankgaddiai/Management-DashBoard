import type { VideoStatus } from '../../shared/types.ts';

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function isValidSafeUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getStatusColorClass(status: VideoStatus): string {
  switch (status) {
    case 'Delivered':
      return 'text-[#15803D] dark:text-[#4ADE80]';
    case 'Completed':
      return 'text-[#1D4ED8] dark:text-[#60A5FA]';
    case 'In Review':
      return 'text-[#B45309] dark:text-[#FBBF24]';
    case 'In Progress':
      return 'text-[#4338CA] dark:text-[#A5B4FC]';
    case 'Draft':
    default:
      return 'text-[#5C6470] dark:text-[#9CA3AF]';
  }
}

export function getStatusDotColor(status: VideoStatus): string {
  switch (status) {
    case 'Delivered':
      return 'bg-[#16A34A]';
    case 'Completed':
      return 'bg-[#2563EB]';
    case 'In Review':
      return 'bg-[#D97706]';
    case 'In Progress':
      return 'bg-[#6366F1]';
    case 'Draft':
    default:
      return 'bg-[#9CA3AF]';
  }
}

export function getVideoHostLabel(url: string | null): string {
  if (!url) return 'Pending link';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host === 'f.io' || host.endsWith('frame.io')) return 'Frame.io';
    if (host.includes('vimeo')) return 'Vimeo';
    if (host.includes('youtube') || host === 'youtu.be') return 'YouTube';
    if (host.includes('drive.google')) return 'Google Drive';
    return host;
  } catch {
    return 'External link';
  }
}
