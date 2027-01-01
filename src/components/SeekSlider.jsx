import { useEffect, useRef, useState } from 'react';

/** Slider progres dengan nilai lokal saat digeser; commit saat dilepas. */
export default function SeekSlider({
  value = 0,
  max = 0,
  onCommit,
  disabled = false,
  className = '',
  ariaLabel = 'Posisi lagu',
}) {
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);

  useEffect(() => {
    if (disabled) {
      dragRef.current = null;
      setDrag(null);
    }
  }, [disabled]);

  const clampedMax = Math.max(1, Number(max) || 0);
  const safeValue = Number.isFinite(Number(value)) ? Number(value) : 0;
  const shownRaw = dragRef.current !== null ? dragRef.current : safeValue;
  const shown = Math.min(Math.max(0, shownRaw), clampedMax);
  const pct = (shown / clampedMax) * 100;

  const commit = () => {
    const v = dragRef.current;
    if (v === null) return;
    dragRef.current = null;
    setDrag(null);
    onCommit?.(v);
  };

  return (
    <input
      type="range"
      className={`vm-range ${className}`}
      style={{ '--p': `${pct}%` }}
      min="0"
      max={clampedMax}
      step="1"
      value={Math.round(shown)}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => {
        const v = Number(e.target.value);
        dragRef.current = v;
        setDrag(v);
      }}
      onPointerUp={commit}
      onTouchEnd={commit}
      onKeyUp={(e) => {
        if (
          ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
            e.key,
          )
        ) {
          commit();
        }
      }}
      onBlur={commit}
    />
  );
}
