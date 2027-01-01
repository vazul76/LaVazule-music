import { useId } from 'react';

export function LogoMark({ className = 'w-9 h-9' }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`lavazule-logo-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e3d0ff" />
          <stop offset="0.55" stopColor="#cba6f7" />
          <stop offset="1" stopColor="#7c5cc4" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#lavazule-logo-${id})`} />
      <path
        d="M24 48V15l27-5.5v32"
        fill="none"
        stroke="#150a26"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx="17.5" cy="48" rx="7" ry="6" fill="#150a26" />
      <ellipse cx="44.5" cy="41.5" rx="7" ry="6" fill="#150a26" />
    </svg>
  );
}

export function Brand({ subtitle = true, className = '' }) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <LogoMark className="w-9 h-9 shrink-0 drop-shadow-[0_4px_14px_rgba(124,92,196,0.35)]" />
      <div className="leading-tight min-w-0">
        <div className="text-[15px] font-semibold tracking-tight text-white">
          LaVazule<span className="text-app-accent"> Music</span>
        </div>
        {subtitle && (
          <div className="text-[10px] uppercase tracking-[0.16em] text-app-subtle">Web Player</div>
        )}
      </div>
    </div>
  );
}
