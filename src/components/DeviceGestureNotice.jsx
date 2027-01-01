import { Volume2, VolumeX } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import { resumeDeviceAudio } from '../lib/deviceAudio.js';
import { outputLabel } from '../lib/format.js';

/**
 * Dua kondisi autoplay:
 * - perangkat ini adalah output aktif tetapi browser memblokir audio → tombol aktivasi;
 * - perangkat lain adalah output aktif dan sedang menunggu aktivasi → informasi status.
 */
export default function DeviceGestureNotice({ className = '' }) {
  const needsGesture = useAppStore((s) => s.deviceNeedsGesture);
  const playback = useAppStore((s) => s.playback);
  const connectionId = useAppStore((s) => s.connectionId);
  const clients = useAppStore((s) => s.clients);

  const output = playback.output;
  const selfTarget = output?.type === 'device' && output.clientId === connectionId;
  const targetClient =
    output?.type === 'device' ? clients.find((c) => c.id === output.clientId) : null;
  // Saat dijeda, jangan tawarkan tombol yang akan memutar audio di luar state server.
  const showGesture = Boolean(needsGesture && playback.isPlaying);
  const waitingRemote = Boolean(
    !showGesture &&
      playback.isPlaying &&
      output?.type === 'device' &&
      !selfTarget &&
      targetClient?.needsActivation,
  );

  if (showGesture) {
    return (
      <div
        className={`flex items-center gap-3 border-t border-amber-400/20 bg-amber-400/[0.07] px-4 py-2.5 ${className}`}
        role="status"
      >
        <VolumeX size={18} className="text-amber-400 shrink-0" />
        <p className="text-xs text-amber-100/90 leading-snug flex-1">
          Perangkat ini menjadi output, tetapi browser memblokir autoplay. Ketuk tombol ini untuk
          mengizinkan audio.
        </p>
        <button
          type="button"
          onClick={() => resumeDeviceAudio()}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-amber-400 text-[#231a05] px-3 py-1.5 text-xs font-semibold hover:bg-amber-300 active:scale-95 transition"
        >
          <Volume2 size={14} />
          Aktifkan audio
        </button>
      </div>
    );
  }

  if (!waitingRemote) return null;

  return (
    <div
      className={`flex items-center gap-3 border-t border-amber-400/20 bg-amber-400/[0.07] px-4 py-2.5 ${className}`}
      role="status"
    >
      <VolumeX size={18} className="text-amber-400 shrink-0" />
      <p className="text-xs text-amber-100/90 leading-snug flex-1">
        Menunggu aktivasi audio di{' '}
        <span className="font-semibold text-amber-50">
          {outputLabel(output, connectionId, clients)}
        </span>
        . Ketuk “Aktifkan audio” di perangkat tersebut untuk melanjutkan pemutaran.
      </p>
    </div>
  );
}
