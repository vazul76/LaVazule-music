import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';

const STYLES = {
  info: {
    icon: Info,
    box: 'border-app-accent/30 bg-[#191524] text-[#e9defc]',
    iconColor: 'text-app-accent',
  },
  success: {
    icon: CheckCircle2,
    box: 'border-emerald-400/30 bg-[#10201a] text-emerald-50',
    iconColor: 'text-emerald-400',
  },
  warning: {
    icon: AlertTriangle,
    box: 'border-amber-400/30 bg-[#221b0f] text-amber-50',
    iconColor: 'text-amber-400',
  },
  error: {
    icon: XCircle,
    box: 'border-red-400/30 bg-[#241315] text-red-50',
    iconColor: 'text-red-400',
  },
};

export default function Toasts() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (!toasts.length) return null;

  return (
    <div className="pointer-events-none fixed top-4 right-4 left-4 sm:left-auto z-[100] flex flex-col items-center sm:items-end gap-2">
      {toasts.map((t) => {
        const style = STYLES[t.kind] || STYLES.info;
        const Icon = style.icon;
        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-2.5 w-full sm:w-auto sm:max-w-sm rounded-xl border px-3.5 py-2.5 shadow-xl shadow-black/40 backdrop-blur animate-toast-in ${style.box}`}
          >
            <Icon size={17} className={`mt-0.5 shrink-0 ${style.iconColor}`} />
            <p className="text-[13px] leading-snug flex-1 break-words">{t.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="shrink-0 -mr-1 -mt-0.5 p-1 rounded-md opacity-60 hover:opacity-100 transition"
              aria-label="Tutup notifikasi"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
