import { Film, Moon, Sun } from 'lucide-react';

export function BrandMark({
  label = 'S Labs Studio',
  logoUrl = null,
}: {
  label?: string;
  logoUrl?: string | null;
}) {
  return (
    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={label}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-8 w-8 rounded-lg object-cover border border-[#E5E7EB] dark:border-[#232833] shrink-0"
        />
      ) : (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563EB] text-white shadow-[0_1px_2px_rgba(37,99,235,0.3)] shrink-0">
          <Film className="h-4 w-4" strokeWidth={2.2} />
        </span>
      )}
      <span className="font-display text-[15px] sm:text-[17px] font-bold tracking-tight text-[#0B0D10] dark:text-[#F5F7FA] truncate">
        {label}
      </span>
    </div>
  );
}

export function ThemeToggle({
  isDark,
  onToggle,
}: {
  isDark: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to charcoal dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#E5E7EB] dark:border-[#2A303C] bg-white dark:bg-[#171B24] text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F3F4F6] dark:hover:bg-[#222734] transition-colors cursor-pointer shrink-0"
    >
      {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
