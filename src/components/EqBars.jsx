export default function EqBars({ playing = true, className = '' }) {
  return (
    <span className={`eq ${playing ? '' : 'paused'} ${className}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}
