import { useEffect } from 'react';
import { X } from 'lucide-react';

export default function Modal({
  open,
  onClose,
  title,
  children,
  footer = null,
  maxWidth = 'max-w-md',
  closeDisabled = false,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !closeDisabled) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, closeDisabled]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in"
        onClick={() => !closeDisabled && onClose?.()}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full ${maxWidth} max-h-[86dvh] flex flex-col rounded-2xl border border-app-border bg-[#14141b] shadow-2xl shadow-black/60 animate-pop-in`}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-app-border/70">
          <h2 className="text-base font-semibold text-white truncate">{title}</h2>
          <button
            type="button"
            onClick={() => !closeDisabled && onClose?.()}
            className="p-1.5 -mr-1 rounded-lg text-app-subtle hover:text-white hover:bg-app-hover transition disabled:opacity-40"
            aria-label="Tutup"
            disabled={closeDisabled}
          >
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4 overflow-y-auto">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t border-app-border/70 flex justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
