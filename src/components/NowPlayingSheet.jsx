import { useEffect } from 'react';
import {
  X,
  Shuffle,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Repeat,
  Repeat1,
  Volume2,
  Volume1,
  VolumeX,
  Loader2,
  ListMusic,
  Music2,
} from 'lucide-react';
import { useAppStore, sendAction } from '../store/appStore.js';
import { togglePlayback, seekPlayback } from '../lib/playerActions.js';
import { formatTime, trackCover } from '../lib/format.js';
import CoverImage from './CoverImage.jsx';
import SeekSlider from './SeekSlider.jsx';
import OutputMenu from './OutputMenu.jsx';
import QueueList from './QueueList.jsx';
import DeviceGestureNotice from './DeviceGestureNotice.jsx';

function RoundButton({ children, active = false, disabled = false, className = '', ...props }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={`p-2.5 rounded-full transition disabled:opacity-35 disabled:pointer-events-none ${
        active
          ? 'text-app-accent bg-app-accent/10'
          : 'text-app-text hover:text-white hover:bg-app-hover/70'
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export default function NowPlayingSheet({ open, onClose }) {
  const playback = useAppStore((s) => s.playback);
  const connectionId = useAppStore((s) => s.connectionId);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const track = playback.currentTrack;
  const hasTrack = Boolean(track);
  const duration = Number(playback.duration) || 0;
  const volume = Math.max(0, Math.min(100, Number(playback.volume) || 0));
  const muted = Boolean(playback.muted);
  const repeatMode = playback.repeatMode || 'off';
  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat;
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
  const loading = playback.isLoading && playback.isPlaying;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sedang diputar"
        className="relative w-full max-w-lg mx-auto rounded-t-3xl sm:rounded-3xl sm:mb-4 border border-b-0 sm:border-b border-app-border bg-[#111117] shadow-2xl shadow-black/70 max-h-[94dvh] overflow-y-auto animate-sheet-in"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 pt-3 pb-2 bg-[#111117]/95 backdrop-blur">
          <span className="mx-auto absolute left-1/2 -translate-x-1/2 top-2 w-10 h-1 rounded-full bg-app-muted sm:hidden" />
          <span className="text-[10px] uppercase tracking-[0.18em] text-app-subtle pt-1">
            Sedang Diputar
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-app-subtle hover:text-white hover:bg-app-hover transition"
            aria-label="Tutup pemutar"
          >
            <X size={19} />
          </button>
        </div>

        <div className="px-5 pb-5 safe-bottom-lg sm:pb-6">
          <DeviceGestureNotice className="-mx-5 mb-4 border-t-0 border-b" />

          {!hasTrack ? (
            <div className="flex flex-col items-center justify-center text-center py-14 text-app-subtle">
              <div className="w-16 h-16 rounded-2xl bg-app-card border border-app-border flex items-center justify-center mb-3">
                <Music2 size={28} className="text-app-accent/50" />
              </div>
              <p className="text-sm text-app-text">Belum ada lagu yang diputar</p>
              <p className="text-xs mt-1">Pilih lagu dari Beranda, Pencarian, atau playlist.</p>
            </div>
          ) : (
            <>
              <div className="mt-2 mx-auto w-44 h-44 sm:w-52 sm:h-52 rounded-2xl overflow-hidden shadow-2xl shadow-black/50 bg-app-hover">
                <CoverImage
                  src={trackCover(track)}
                  alt={`Sampul ${track.title}`}
                  className="w-full h-full"
                  iconClassName="w-12 h-12"
                />
              </div>

              <div className="mt-5 text-center px-2">
                <h2 className="text-lg sm:text-xl font-semibold text-white leading-snug line-clamp-2">
                  {track.title}
                </h2>
                <p className="text-sm text-app-text mt-1 truncate">{track.artist}</p>
                {track.album && (
                  <p className="text-xs text-app-subtle mt-0.5 truncate">{track.album}</p>
                )}
              </div>

              <div className="mt-5">
                <SeekSlider
                  value={playback.position}
                  max={duration}
                  disabled={!hasTrack || duration <= 0}
                  onCommit={seekPlayback}
                  ariaLabel="Posisi lagu"
                />
                <div className="flex items-center justify-between mt-1 text-[11px] tabular-nums text-app-subtle">
                  <span>{formatTime(playback.position)}</span>
                  <span>{duration > 0 ? formatTime(duration) : '--:--'}</span>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-center gap-2 sm:gap-4">
                <RoundButton
                  onClick={() => sendAction('toggleShuffle')}
                  active={Boolean(playback.shuffle)}
                  title={playback.shuffle ? 'Acak: aktif' : 'Acak: mati'}
                  aria-label="Acak"
                  aria-pressed={Boolean(playback.shuffle)}
                >
                  <Shuffle size={19} />
                </RoundButton>
                <RoundButton onClick={() => sendAction('prev')} title="Lagu sebelumnya" aria-label="Lagu sebelumnya">
                  <SkipBack size={24} fill="currentColor" />
                </RoundButton>
                <button
                  type="button"
                  onClick={() => togglePlayback(playback, connectionId)}
                  className="w-16 h-16 rounded-full bg-app-accent text-[#1a1026] hover:bg-[#dcc2ff] active:scale-95 transition flex items-center justify-center shadow-lg shadow-app-accent/25"
                  title={playback.isPlaying ? 'Jeda' : 'Putar'}
                  aria-label={playback.isPlaying ? 'Jeda' : 'Putar'}
                >
                  {loading ? (
                    <Loader2 size={26} className="animate-spin" />
                  ) : playback.isPlaying ? (
                    <Pause size={26} fill="currentColor" />
                  ) : (
                    <Play size={26} fill="currentColor" className="ml-0.5" />
                  )}
                </button>
                <RoundButton onClick={() => sendAction('next')} title="Lagu berikutnya" aria-label="Lagu berikutnya">
                  <SkipForward size={24} fill="currentColor" />
                </RoundButton>
                <RoundButton
                  onClick={() => sendAction('cycleRepeat')}
                  active={repeatMode !== 'off'}
                  title={
                    repeatMode === 'one'
                      ? 'Ulangi satu lagu'
                      : repeatMode === 'all'
                        ? 'Ulangi semua'
                        : 'Ulangi: mati'
                  }
                  aria-label="Mode ulangi"
                >
                  <RepeatIcon size={19} />
                </RoundButton>
              </div>

              <div className="mt-5 flex items-center justify-between gap-3">
                <span className="text-xs text-app-subtle">Output audio</span>
                <OutputMenu align="up" />
              </div>

              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => sendAction('toggleMute')}
                  className="p-2 rounded-full text-app-text hover:text-white hover:bg-app-hover transition shrink-0"
                  aria-label={muted ? 'Bunyikan suara' : 'Bisukan suara'}
                  title={muted ? 'Bunyikan suara' : 'Bisukan suara'}
                >
                  <VolIcon size={19} />
                </button>
                <input
                  type="range"
                  className="vm-range flex-1"
                  style={{ '--p': `${muted ? 0 : volume}%` }}
                  min="0"
                  max="100"
                  step="1"
                  value={volume}
                  onChange={(e) => sendAction('setVolume', { volume: Number(e.target.value) })}
                  aria-label="Volume"
                />
                <span className="text-[11px] tabular-nums text-app-subtle w-8 text-right">
                  {muted ? 'Bisu' : `${volume}%`}
                </span>
              </div>
            </>
          )}

          <div className="mt-6 pt-4 border-t border-app-border/70">
            <div className="flex items-center justify-between mb-2 px-1">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <ListMusic size={16} className="text-app-accent" />
                Antrean
              </h3>
              <span className="text-[11px] text-app-subtle">{playback.queue.length} lagu</span>
            </div>
            <QueueList />
          </div>
        </div>
      </div>
    </div>
  );
}
