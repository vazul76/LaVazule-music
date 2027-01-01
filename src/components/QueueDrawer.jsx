import { useEffect } from 'react';
import { X, ListMusic } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import QueueList from './QueueList.jsx';

export default function QueueDrawer({ open, onClose }) {
  const queueLength = useAppStore((s) => s.playback.queue.length);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] hidden md:block">
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside
        className="absolute right-0 top-0 h-full w-[min(23rem,92vw)] flex flex-col bg-[#111117] border-l border-app-border shadow-2xl shadow-black/70 animate-drawer-in"
        role="dialog"
        aria-modal="true"
        aria-label="Antrean"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-app-border/70 shrink-0">
          <div className="flex items-center gap-2">
            <ListMusic size={18} className="text-app-accent" />
            <h2 className="text-sm font-semibold text-white">Antrean</h2>
            <span className="text-[11px] text-app-subtle">{queueLength} lagu</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-app-subtle hover:text-white hover:bg-app-hover transition"
            aria-label="Tutup antrean"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <QueueList onPick={onClose} />
        </div>
        <div className="px-4 py-3 border-t border-app-border/70 text-[11px] text-app-muted shrink-0">
          Klik lagu untuk memutar langsung. Urutan mengikuti mode acak & ulangi.
        </div>
      </aside>
    </div>
  );
}
