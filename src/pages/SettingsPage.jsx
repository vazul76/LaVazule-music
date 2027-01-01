import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  RefreshCw,
  Loader2,
  Server,
  Speaker,
  ListChecks,
  ShieldCheck,
  LogOut,
  AlertCircle,
  Info,
  ChevronDown,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useAppStore, sendAction } from '../store/appStore.js';
import { usePageTitle } from '../lib/useTitle.js';
import {
  formatUptime,
  outputLabel,
  getServerAudio,
  audioDeviceLabel,
} from '../lib/format.js';
import { getDeviceName } from '../lib/deviceName.js';
import OutputMenu from '../components/OutputMenu.jsx';

function Card({ icon: Icon, title, action = null, children }) {
  return (
    <section className="rounded-2xl border border-app-border/60 bg-app-card/40 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="flex items-center gap-2.5 text-sm font-semibold text-white">
          <span className="w-8 h-8 rounded-lg bg-app-accent/10 border border-app-accent/20 flex items-center justify-center shrink-0">
            <Icon size={16} className="text-app-accent" />
          </span>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 border-b border-app-border/40 last:border-0">
      <span className="text-xs text-app-subtle shrink-0">{label}</span>
      <span className="text-xs text-app-text text-right break-words min-w-0">{children}</span>
    </div>
  );
}

const TIPS = [
  'Putar lagu dari Beranda atau Cari. Tombol + menyimpan lagu ke playlist.',
  'Pilih output dari menu Output audio: Speaker Server atau perangkat browser yang terhubung.',
  'Hanya satu output aktif. Jika perangkat tujuan memblokir autoplay, ketuk “Aktifkan audio” di perangkat tersebut.',
  'Impor playlist publik YouTube atau Spotify dari halaman Playlist. Audio tetap diputar dari YouTube.',
];

export default function SettingsPage() {
  usePageTitle('Pengaturan');
  const ctx = useOutletContext();
  const onLogout = ctx?.onLogout;
  const pushToast = useAppStore((s) => s.pushToast);

  const wsStatus = useAppStore((s) => s.wsStatus);
  const clients = useAppStore((s) => s.clients);
  const playbackOutput = useAppStore((s) => s.playback.output);
  const playbackIsPlaying = useAppStore((s) => s.playback.isPlaying);
  const capabilities = useAppStore((s) => s.capabilities);
  const connectionId = useAppStore((s) => s.connectionId);

  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.health();
      setHealth(data);
    } catch (err) {
      setError(err.message || 'Tidak dapat membaca status server.');
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api
      .health()
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Tidak dapat membaca status server.');
          setHealth(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      await api.logout();
      onLogout?.();
    } catch (err) {
      pushToast(err.message || 'Gagal keluar dari sesi.', 'error');
      setLogoutBusy(false);
    }
  };

  const handleRefreshAudio = async () => {
    if (audioBusy) return;
    setAudioBusy(true);
    try {
      const caps = await api.refreshAudioDevices();
      // Terapkan langsung agar UI tetap sinkron walau WebSocket sedang menyambung ulang.
      useAppStore.getState().setCapabilities(caps);
      setHealth((prev) => (prev ? { ...prev, ...caps } : prev));
      if (!caps.serverAudioAvailable && caps.serverAudioEnabled && caps.audioDeviceError) {
        pushToast(caps.audioDeviceError, 'error');
      } else {
        pushToast('Daftar perangkat audio server diperbarui.', 'info');
      }
    } catch (err) {
      pushToast(err.message || 'Gagal mendeteksi ulang perangkat audio.', 'error');
    } finally {
      setAudioBusy(false);
    }
  };

  const server = getServerAudio(wsStatus === 'open' ? capabilities : health || capabilities);
  const outputText = outputLabel(playbackOutput, connectionId, clients);
  const activeDeviceClient =
    playbackOutput?.type === 'device'
      ? clients.find((c) => c.id === playbackOutput.clientId) || null
      : null;
  const waitingActivation = Boolean(
    playbackOutput?.type === 'device' &&
      playbackIsPlaying &&
      activeDeviceClient?.needsActivation,
  );
  const online = wsStatus === 'open';
  const authKnown = Boolean(health);
  const authRequired = Boolean(health?.authRequired);

  const autoCandidate = server.devices.find((d) => d.analog) || server.devices[0] || null;
  const selectionInList =
    server.selection === 'auto' || server.devices.some((d) => d.id === server.selection);
  const canSelectDevice = server.enabled && server.devices.length > 0 && !audioBusy;
  const activeDeviceLabel = audioDeviceLabel(server.device, server.devices);

  const handleDeviceChange = (event) => {
    const value = event.target.value;
    if (!value || value === server.selection) return;
    const sent = sendAction('setAudioDevice', { device: value });
    if (!sent) {
      pushToast('Koneksi ke server terputus. Perangkat audio belum diubah.', 'error');
    }
  };

  return (
    <div className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
      <div className="mb-6">
        <p className="text-[11px] uppercase tracking-[0.18em] text-app-accent/85 font-semibold">
          Sistem
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-1.5">
          Pengaturan
        </h1>
        <p className="text-sm text-app-subtle mt-1.5">
          Status server, output audio, dan panduan penggunaan.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          icon={Server}
          title="Status server"
          action={
            <button
              type="button"
              onClick={loadHealth}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full border border-app-border px-3 py-1.5 text-[11px] font-medium text-app-subtle hover:text-white hover:border-app-accent/40 transition disabled:opacity-55"
              title="Muat ulang status"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Segarkan
            </button>
          }
        >
          {error ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-3 py-2.5 text-xs text-amber-50 mb-3">
              <AlertCircle size={15} className="text-amber-400 shrink-0 mt-0.5" />
              <span className="break-words leading-relaxed">{error}</span>
            </div>
          ) : null}
          <div>
            <Row label="Koneksi realtime">
              {online ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Terhubung
                </span>
              ) : wsStatus === 'connecting' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Menyambung...
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-red-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                  Terputus
                </span>
              )}
            </Row>
            <Row label="Status API">
              {loading && !health ? (
                <span className="inline-flex items-center gap-1.5 text-app-subtle">
                  <Loader2 size={12} className="animate-spin" />
                  Memeriksa...
                </span>
              ) : health?.ok ? (
                <span className="text-emerald-300">Online</span>
              ) : (
                <span className="text-red-300">Tidak diketahui</span>
              )}
            </Row>
            <Row label="Versi">LaVazule Music {health?.version ? `v${health.version}` : '—'}</Row>
            <Row label="Uptime server">
              {health ? formatUptime(health.uptime) : loading ? '—' : 'Tidak tersedia'}
            </Row>
            <Row label="Perangkat terhubung">{clients.length || (online ? 1 : 0)}</Row>
            <Row label="Speaker Server">
              {server.available ? (
                <span className="text-emerald-300">Aktif · {activeDeviceLabel}</span>
              ) : server.enabled ? (
                <span className="text-amber-300">Tidak tersedia</span>
              ) : (
                <span className="text-app-subtle">Nonaktif (mode browser)</span>
              )}
            </Row>
            <Row label="Passcode">
              {health
                ? health.authRequired
                  ? 'Aktif'
                  : 'Nonaktif (tanpa passcode)'
                : loading
                  ? '—'
                  : 'Tidak diketahui'}
            </Row>
          </div>
        </Card>

        <Card icon={Speaker} title="Output audio">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-app-subtle">Sedang aktif</div>
              <div className="text-base font-semibold text-white mt-1 break-words">{outputText}</div>
              {waitingActivation && (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                  Menunggu aktivasi audio
                </div>
              )}
              <div className="text-[11px] text-app-subtle mt-1">
                Perangkat ini: <span className="text-app-text">{getDeviceName()}</span>
              </div>
            </div>
            <OutputMenu align="up" className="shrink-0" />
          </div>

          <div className="mb-4 pt-4 border-t border-app-border/50">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label
                htmlFor="audio-device-select"
                className="text-[11px] uppercase tracking-wider text-app-subtle"
              >
                Perangkat audio server
              </label>
              <button
                type="button"
                onClick={handleRefreshAudio}
                disabled={audioBusy}
                className="inline-flex items-center gap-1.5 rounded-full border border-app-border px-2.5 py-1 text-[10px] font-medium text-app-subtle hover:text-white hover:border-app-accent/40 transition disabled:opacity-55"
                title="Deteksi ulang perangkat audio di server"
              >
                <RefreshCw size={11} className={audioBusy ? 'animate-spin' : ''} />
                {audioBusy ? 'Mendeteksi...' : 'Deteksi ulang'}
              </button>
            </div>

            <div className="relative">
              <select
                id="audio-device-select"
                value={server.selection}
                onChange={handleDeviceChange}
                disabled={!canSelectDevice}
                className="w-full appearance-none rounded-xl border border-app-border bg-[#17171f] px-3 py-2.5 pr-9 text-xs text-white outline-none transition focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55 disabled:cursor-not-allowed"
              >
                {!server.enabled ? (
                  <option value="null">Nonaktif — hanya browser (AUDIO_DEVICE=null)</option>
                ) : server.devices.length === 0 ? (
                  <option value={server.selection}>
                    {server.selection === 'auto' ? 'Otomatis — belum ada perangkat terdeteksi' : server.selection}
                  </option>
                ) : (
                  <>
                    {!selectionInList && server.selection !== 'null' ? (
                      <option value={server.selection}>
                        {server.selection} (tidak ditemukan)
                      </option>
                    ) : null}
                    <option value="auto">
                      Otomatis
                      {autoCandidate
                        ? ` — pilih analog pertama (${autoCandidate.label})`
                        : ' — pilih perangkat pertama'}
                    </option>
                    {server.devices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {device.label !== device.id
                          ? `${device.label} — ${device.id}`
                          : device.id}
                      </option>
                    ))}
                  </>
                )}
              </select>
              <ChevronDown
                size={15}
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-app-subtle"
              />
            </div>

            {server.available ? (
              <p className="mt-2 text-[11px] leading-relaxed text-app-subtle">
                Aktif:{' '}
                <span className="font-medium text-app-text">{activeDeviceLabel}</span>
                {server.device !== 'null' && activeDeviceLabel !== server.device ? (
                  <span className="text-app-muted"> ({server.device})</span>
                ) : null}
                {server.selection === 'auto' ? ' · mode otomatis' : ''}
                {' · '}mengganti perangkat akan memulai ulang mpv dan melanjutkan lagu di posisi yang sama.
              </p>
            ) : server.enabled ? (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-200">
                <AlertCircle size={13} className="shrink-0 mt-0.5 text-amber-400" />
                <span className="break-words">
                  {server.error || 'Perangkat audio server belum tersedia. Coba Deteksi ulang.'}
                </span>
              </p>
            ) : (
              <p className="mt-2 text-[11px] leading-relaxed text-app-subtle">
                Speaker Server dinonaktifkan (<span className="text-app-text">AUDIO_DEVICE=null</span>).
                Set <span className="text-app-text">AUDIO_DEVICE=auto</span> atau nama perangkat lalu
                restart, atau gunakan <span className="text-app-text">docker-compose.stb.yml</span>{' '}
                agar <span className="text-app-text">/dev/snd</span> terpasang.
              </p>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5 rounded-xl border border-app-border bg-app-surface/60 px-3 py-2.5 text-xs leading-relaxed text-app-text">
              <Speaker size={15} className="text-app-accent shrink-0 mt-0.5" />
              <p>
                <span className="font-medium text-white">Speaker Server</span>{' '}
                {server.available
                  ? `aktif melalui mpv${server.device !== 'null' ? ` (${activeDeviceLabel})` : ''}.`
                  : !server.enabled
                    ? 'nonaktif (mode browser).'
                    : `belum tersedia. ${server.error || 'Pastikan mpv dan perangkat audio server tersedia.'}`}
              </p>
            </div>
            <div className="flex items-start gap-2.5 rounded-xl border border-app-border bg-app-surface/60 px-3 py-2.5 text-xs leading-relaxed text-app-text">
              <Info size={15} className="text-app-accent shrink-0 mt-0.5" />
              <p>
                <span className="font-medium text-white">Perangkat browser</span> memutar audio dari
                tab yang dipilih. Jangan tutup atau tidurkan tab tersebut. Jika autoplay diblokir,
                ketuk “Aktifkan audio” di perangkat tersebut.
              </p>
            </div>
          </div>
        </Card>

        <Card icon={ListChecks} title="Cara pakai">
          <ol className="space-y-3">
            {TIPS.map((tip, i) => (
              <li key={i} className="flex items-start gap-3 text-xs leading-relaxed text-app-text">
                <span className="w-5 h-5 rounded-full bg-app-accent/10 border border-app-accent/25 text-app-accent text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                  {i + 1}
                </span>
                <span>{tip}</span>
              </li>
            ))}
          </ol>
        </Card>

        <Card icon={ShieldCheck} title="Sesi & keamanan">
          <div className="space-y-3 text-xs leading-relaxed text-app-text">
            {!authKnown ? (
              <p>Status passcode tidak dapat dibaca. Segarkan status server di atas.</p>
            ) : authRequired ? (
              <p>
                Passcode aktif. Sesi tersimpan di cookie HttpOnly selama 30 hari. Keluar setelah
                selesai, terutama pada perangkat bersama.
              </p>
            ) : (
              <p>
                Passcode nonaktif — siapa pun di jaringan yang sama dapat mengakses pemutar. Set{' '}
                <span className="text-white font-medium">APP_PASSCODE</span> di{' '}
                <span className="text-white font-medium">.env</span> lalu restart server.
              </p>
            )}
            <div className="rounded-xl border border-app-border bg-app-surface/60 px-3 py-2.5 text-[11px] leading-relaxed text-app-subtle">
              Data playlist disimpan lokal di server. LaVazule Music tidak memerlukan login atau API
              key Spotify/YouTube.
            </div>
            {authRequired && (
              <button
                type="button"
                onClick={handleLogout}
                disabled={logoutBusy}
                className="inline-flex items-center gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2 text-xs font-semibold text-red-100 hover:bg-red-400/20 transition disabled:opacity-50"
              >
                {logoutBusy ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
                {logoutBusy ? 'Keluar...' : 'Keluar dari sesi'}
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
