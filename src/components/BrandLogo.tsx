import { useState } from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

const OFFICIAL_LOGO = '/moon-logo.jpg';
const FALLBACK_MARK = '/src/assets/images/moon_studio_mark_1798360356249.jpg';

export function BrandLogo({ size = 32, className = '' }: BrandLogoProps) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  if (stage === 2) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-xl bg-[#111827] text-white dark:bg-[#0A66FF] ${className}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-[58%] w-[58%]" fill="currentColor">
          <path d="M17.5 15.2A7 7 0 0 1 8.8 6.5a7.2 7.2 0 1 0 8.7 8.7Z" />
        </svg>
      </span>
    );
  }

  return (
    <img
      src={stage === 0 ? OFFICIAL_LOGO : FALLBACK_MARK}
      alt="Moon Studio"
      referrerPolicy="no-referrer"
      width={size}
      height={size}
      onError={() => setStage((s) => (s === 0 ? 1 : 2))}
      className={`shrink-0 rounded-xl object-cover object-center shadow-[0_2px_8px_rgba(17,24,39,0.14)] ring-1 ring-black/[0.08] dark:ring-white/15 ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

interface MoonWordmarkProps {
  className?: string;
  invert?: boolean;
  suffix?: string;
}

export function MoonWordmark({ className = '', invert = false, suffix }: MoonWordmarkProps) {
  return (
    <span className={`font-display font-semibold tracking-tight whitespace-nowrap ${className}`}>
      <span className={invert ? 'text-white' : 'text-[#111827] dark:text-white'}>Moon</span>{' '}
      <span className="text-[#0A66FF]">Studio</span>
      {suffix ? (
        <span className={invert ? 'ml-1.5 font-medium text-white/80' : 'ml-1.5 font-medium text-[#4B5563] dark:text-slate-300'}>
          {suffix}
        </span>
      ) : null}
    </span>
  );
}
