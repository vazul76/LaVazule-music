export function LogoMark({ className = 'w-9 h-9' }) {
  return (
    <img
      src="/logo-mark.png"
      alt=""
      aria-hidden="true"
      draggable="false"
      className={`${className} rounded-[22%] object-cover select-none`}
    />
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
