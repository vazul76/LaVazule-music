import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Monitor, Speaker, Cast, VolumeX, Loader2 } from 'lucide-react';
import { useAppStore, sendAction } from '../store/appStore.js';
import { primeDeviceAudio } from '../lib/deviceAudio.js';
import { getDeviceName } from '../lib/deviceName.js';
import {
  audioDeviceLabel,
  clientDisplayName,
  getServerAudio,
  outputLabel,
} from '../lib/format.js';

/**
 * Menu pemilih output audio global. Satu output aktif untuk semua perangkat:
 * Speaker Server atau salah satu browser/tab yang sedang terhubung.
 * primeDeviceAudio() hanya dipanggil sinkron saat memilih tab sendiri agar
 * elemen <audio> diizinkan browser memutar (autoplay policy).
 */
export default function OutputMenu({ align = 'up', side = 'right', className = '' }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const playback = useAppStore((s) => s.playback);
  const connectionId = useAppStore((s) => s.connectionId);
  const clients = useAppStore((s) => s.clients);
  const deviceNeedsGesture = useAppStore((s) => s.deviceNeedsGesture);
  const capabilities = useAppStore((s) => s.capabilities);
  const server = getServerAudio(capabilities);

  const output = playback.output;
  const isServer = output?.type === 'stb';
  const isSelf = output?.type === 'device' && output.clientId === connectionId;

  // Pastikan perangkat sendiri selalu ada di daftar walau state awal belum tiba.
  const selfFromServer = connectionId ? clients.find((c) => c.id === connectionId) : null;
  const selfClient = connectionId
    ? selfFromServer || {
        id: connectionId,
        name: getDeviceName(),
        needsActivation: false,
      }
    : null;
  const otherClients = clients.filter((c) => c.id !== connectionId);
  const devices = selfClient ? [selfClient, ...otherClients] : otherClients;

  const label = outputLabel(output, connectionId, devices);
  const activeClient =
    output?.type === 'device' ? devices.find((c) => c.id === output.clientId) || null : null;
  const activeNeedsGesture = Boolean(
    activeClient?.needsActivation || (isSelf && deviceNeedsGesture),
  );
  const waiting = Boolean(output?.type === 'device' && playback.isPlaying && activeNeedsGesture);
  const deviceLabel = audioDeviceLabel(server.device, server.devices);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const chooseServer = () => {
    setOpen(false);
    if (isServer) return;
    sendAction('setOutput', { output: 'stb' });
  };

  const chooseDevice = (client) => {
    setOpen(false);
    if (!client?.id) return;
    if (output?.type === 'device' && output.clientId === client.id) return;
    // Gesture hanya berlaku di browser ini; target lain menangani autoplay sendiri.
    if (client.id === connectionId) primeDeviceAudio();
    sendAction('setOutput', { output: 'device', targetClientId: client.id });
  };

  const statusFor = (client) => {
    const active = output?.type === 'device' && output.clientId === client.id;
    if (!active) {
      return client.id === connectionId
        ? 'putar audio dari tab ini'
        : 'Browser terhubung · pilih sebagai output';
    }
    const blocked =
      Boolean(client.needsActivation) || (client.id === connectionId && deviceNeedsGesture);
    if (playback.isPlaying && blocked) return 'Menunggu aktivasi audio';
    if (playback.isPlaying && playback.isLoading) return 'Menyambungkan audio…';
    if (playback.currentTrack) {
      return playback.isPlaying ? 'Memutar audio' : 'Output aktif · dijeda';
    }
    return 'Output aktif';
  };

  const TriggerIcon = waiting ? VolumeX : isServer ? Speaker : isSelf ? Monitor : Cast;

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition max-w-[170px] ${
          open
            ? 'border-app-accent/50 bg-app-accent/10 text-white'
            : waiting
              ? 'border-amber-400/40 bg-amber-400/[0.08] text-amber-100 hover:border-amber-300/60'
              : 'border-app-border bg-app-card/80 text-app-text hover:text-white hover:border-app-accent/40'
        }`}
        title={waiting ? `Menunggu aktivasi audio di ${label}` : 'Pilih output audio'}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <TriggerIcon
          size={14}
          className={
            waiting
              ? 'text-amber-400 shrink-0'
              : isServer || isSelf
                ? 'text-app-accent shrink-0'
                : 'shrink-0'
          }
        />
        <span className="truncate">{label}</span>
        <ChevronDown
          size={13}
          className={`shrink-0 text-app-subtle transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Output audio"
          className={`absolute z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-app-border bg-[#17171f] p-1.5 shadow-2xl shadow-black/60 animate-pop-in ${
            align === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
          } ${side === 'left' ? 'left-0' : 'right-0'}`}
        >
          <div className="px-2.5 pt-1 pb-2 text-[10px] uppercase tracking-wider text-app-subtle">
            Output aktif: <span className="text-app-text normal-case tracking-normal">{label}</span>
          </div>

          {waiting && (
            <div className="mx-1.5 mb-1.5 flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-2.5 py-2 text-[11px] leading-snug text-amber-100">
              <VolumeX size={14} className="mt-0.5 shrink-0 text-amber-400" />
              <span>
                Menunggu aktivasi di <span className="font-semibold text-amber-50">{label}</span>.
                {isSelf
                  ? ' Ketuk “Aktifkan audio” di perangkat ini.'
                  : ' Ketuk “Aktifkan audio” di perangkat tersebut.'}
              </span>
            </div>
          )}

          <button
            type="button"
            role="menuitemradio"
            aria-checked={isServer}
            disabled={!server.available}
            onClick={chooseServer}
            className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition ${
              server.available ? 'hover:bg-app-hover' : 'opacity-50 cursor-not-allowed'
            } ${isServer ? 'bg-app-hover/70' : ''}`}
            title={
              server.available
                ? 'Putar audio lewat perangkat audio yang terhubung ke server'
                : 'Output Speaker Server tidak tersedia di server ini'
            }
          >
            <Speaker
              size={17}
              className={`mt-0.5 shrink-0 ${isServer ? 'text-app-accent' : 'text-app-subtle'}`}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-white">Speaker Server</span>
              <span className="block text-[11px] text-app-subtle leading-snug mt-0.5 break-words">
                {server.available
                  ? `Audio dari server${server.device !== 'null' ? ` (${deviceLabel})` : ''}`
                  : server.enabled
                    ? server.error || 'Tidak tersedia di server ini'
                    : 'Nonaktif (AUDIO_DEVICE=null)'}
              </span>
            </span>
            {isServer && <Check size={15} className="text-app-accent mt-0.5 shrink-0" />}
          </button>

          <div className="flex items-center justify-between px-2.5 pt-2.5 pb-1 mt-1 border-t border-app-border/60 text-[10px] uppercase tracking-wider text-app-subtle">
            <span>Perangkat</span>
            <span className="normal-case tracking-normal text-app-muted">
              {devices.length > 0 ? `${devices.length} terhubung` : ''}
            </span>
          </div>

          {devices.length === 0 ? (
            <p className="px-2.5 py-2 text-[11px] text-app-muted leading-relaxed">
              Belum ada browser lain yang terhubung.
            </p>
          ) : (
            devices.map((client) => {
              const active = output?.type === 'device' && output.clientId === client.id;
              const self = client.id === connectionId;
              const displayName = clientDisplayName(client, devices);
              const status = statusFor(client);
              const sublabel = self ? `${displayName} · ${status}` : status;
              const rowWaiting = status === 'Menunggu aktivasi audio';
              const rowLoading = active && playback.isPlaying && playback.isLoading && !rowWaiting;
              return (
                <button
                  key={client.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => chooseDevice(client)}
                  className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition hover:bg-app-hover ${
                    active ? 'bg-app-hover/70' : ''
                  }`}
                  title={
                    self
                      ? 'Putar audio di browser ini'
                      : `Putar audio di ${displayName}`
                  }
                >
                  {rowWaiting ? (
                    <VolumeX size={17} className="mt-0.5 shrink-0 text-amber-400" />
                  ) : rowLoading ? (
                    <Loader2 size={17} className="mt-0.5 shrink-0 text-app-accent animate-spin" />
                  ) : (
                    <Monitor
                      size={17}
                      className={`mt-0.5 shrink-0 ${active ? 'text-app-accent' : 'text-app-subtle'}`}
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-white break-words">
                      {self ? 'Perangkat ini' : displayName}
                    </span>
                    <span
                      className={`block text-[11px] leading-snug mt-0.5 break-words ${
                        rowWaiting ? 'text-amber-300' : 'text-app-subtle'
                      }`}
                    >
                      {sublabel}
                    </span>
                  </span>
                  {active && <Check size={15} className="text-app-accent mt-0.5 shrink-0" />}
                </button>
              );
            })
          )}

          <p className="px-2.5 pt-2 pb-1 text-[10px] leading-relaxed text-app-muted border-t border-app-border/60 mt-1">
            Satu output aktif. Pindah output melanjutkan lagu dan posisi yang sama. Perangkat tujuan
            mungkin perlu diketuk “Aktifkan audio”. Atur perangkat Speaker Server di Pengaturan.
          </p>
        </div>
      )}
    </div>
  );
}
