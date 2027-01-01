import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  ListMusic,
  Music2,
  Loader2,
  Volume2,
  Volume1,
  VolumeX,
} from 'lucide-react';
import { useAppStore, sendAction } from '../store/appStore.js';
import { togglePlayback, seekPlayback } from '../lib/playerActions.js';
import { formatTime, trackCover } from '../lib/format.js';
import CoverImage from './CoverImage.jsx';
import OutputMenu from './OutputMenu.jsx';
import SeekSlider from './SeekSlider.jsx';
import EqBars from './EqBars.jsx';

function IconButton({ children, active = false, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`p-2 rounded-full transition disabled:opacity-35 disabled:pointer-events-none ${
        active
          ? 'text-app-accent bg-app-accent/10'
          : 'text-app-subtle hover:text-white hover:bg-app-hover/70'
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function VolumeControl({ playback, className = '' }) {
  const volume = Math.max(0, Math.min(100, Number(playback.volume) || 0));
  const muted = Boolean(playback.muted);
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;

  return (
    <div className={`flex items-center gap-1 ${className}`}>
      <IconButton
        onClick={() => sendAction('toggleMute')}
        title={muted ? 'Bunyikan suara' : 'Bisukan suara'}
        aria-label={muted ? 'Bunyikan suara' : 'Bisukan suara'}
      >
        <VolIcon size={18} />
      </IconButton>
      <input
        type="range"
        className="vm-range w-20 xl:w-24"
        style={{ '--p': `${muted ? 0 : volume}%` }}
        min="0"
        max="100"
        step="1"
        value={volume}
        onChange={(e) => sendAction('setVolume', { volume: Number(e.target.value) })}
        aria-label="Volume"
        title={`Volume ${volume}%`}
      />
    </div>
  );
}

function PlayButton({ playback, connectionId, size = 'md' }) {
  const hasTrack = Boolean(playback.currentTrack);
  const loading = playback.isLoading && playback.isPlaying;
  const dims = size === 'lg' ? 'w-16 h-16' : 'w-11 h-11';
  const iconSize = size === 'lg' ? 26 : 20;
  return (
    <button
      type="button"
      onClick={() => togglePlayback(playback, connectionId)}
      disabled={!hasTrack}
      className={`${dims} rounded-full bg-app-accent text-[#1a1026] hover:bg-[#dcc2ff] active:scale-95 transition flex items-center justify-center shadow-lg shadow-app-accent/20 disabled:opacity-40 disabled:bg-app-muted disabled:text-app-subtle disabled:shadow-none`}
      title={playback.isPlaying ? 'Jeda' : 'Putar'}
      aria-label={playback.isPlaying ? 'Jeda' : 'Putar'}
    >
      {loading ? (
        <Loader2 size={iconSize} className="animate-spin" />
      ) : playback.isPlaying ? (
        <Pause size={iconSize} fill="currentColor" />
      ) : (
        <Play size={iconSize} fill="currentColor" className="ml-0.5" />
      )}
    </button>
  );
}

function DesktopPlayer({ playback, connectionId, onOpenNowPlaying, onOpenQueue, queueOpen }) {
  const track = playback.currentTrack;
  const hasTrack = Boolean(track);
  const duration = Number(playback.duration) || 0;
  const repeatMode = playback.repeatMode || 'off';
  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat;
  const repeatTitle =
    repeatMode === 'one'
      ? 'Ulangi satu lagu (klik untuk mati)'
      : repeatMode === 'all'
        ? 'Ulangi semua (klik untuk satu lagu)'
        : 'Ulangi: mati (klik untuk semua)';

  return (
    <div className="hidden md:flex items-center gap-4 px-4 lg:px-5 py-3 border-t border-app-border bg-app-surface/95 backdrop-blur">
      {/* Kiri: info lagu */}
      <div className="w-[22%] min-w-[160px] max-w-[300px] shrink-0">
        {hasTrack ? (
          <button
            type="button"
            onClick={onOpenNowPlaying}
            className="group flex items-center gap-3 min-w-0 w-full text-left"
            title="Buka Now Playing"
          >
            <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0 bg-app-hover">
              <CoverImage src={trackCover(track)} alt="" className="w-full h-full" />
              {playback.isPlaying && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                  <EqBars playing={playback.isPlaying} />
                </div>
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-white truncate group-hover:text-app-accent transition">
                {track.title}
              </div>
              <div className="text-xs text-app-subtle truncate mt-0.5">{track.artist}</div>
            </div>
          </button>
        ) : (
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-xl bg-app-card border border-dashed border-app-border flex items-center justify-center shrink-0">
              <Music2 size={20} className="text-app-muted" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-app-text truncate">Belum ada lagu</div>
              <div className="text-xs text-app-subtle truncate mt-0.5">Pilih lagu untuk mulai</div>
            </div>
          </div>
        )}
      </div>

      {/* Tengah: kontrol & progres */}
      <div className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1">
        <div className="flex items-center gap-0.5 lg:gap-1.5">
          <IconButton
            onClick={() => sendAction('toggleShuffle')}
            active={Boolean(playback.shuffle)}
            disabled={!hasTrack}
            title={playback.shuffle ? 'Acak: aktif' : 'Acak: mati'}
            aria-label="Acak"
            aria-pressed={Boolean(playback.shuffle)}
          >
            <Shuffle size={17} />
          </IconButton>
          <IconButton
            onClick={() => sendAction('prev')}
            disabled={!hasTrack}
            title="Lagu sebelumnya"
            aria-label="Lagu sebelumnya"
          >
            <SkipBack size={20} fill="currentColor" />
          </IconButton>
          <PlayButton playback={playback} connectionId={connectionId} />
          <IconButton
            onClick={() => sendAction('next')}
            disabled={!hasTrack}
            title="Lagu berikutnya"
            aria-label="Lagu berikutnya"
          >
            <SkipForward size={20} fill="currentColor" />
          </IconButton>
          <IconButton
            onClick={() => sendAction('cycleRepeat')}
            active={repeatMode !== 'off'}
            disabled={!hasTrack}
            title={repeatTitle}
            aria-label="Mode ulangi"
          >
            <RepeatIcon size={17} />
          </IconButton>
        </div>

        <div className="w-full flex items-center gap-2.5 max-w-2xl">
          <span className="w-9 text-right text-[11px] tabular-nums text-app-subtle shrink-0">
            {formatTime(hasTrack ? playback.position : 0)}
          </span>
          <SeekSlider
            value={hasTrack ? playback.position : 0}
            max={hasTrack ? duration : 0}
            disabled={!hasTrack || duration <= 0}
            onCommit={seekPlayback}
            className="flex-1"
          />
          <span className="w-9 text-[11px] tabular-nums text-app-subtle shrink-0">
            {hasTrack && duration > 0 ? formatTime(duration) : '--:--'}
          </span>
        </div>
      </div>

      {/* Kanan: output, antrean, volume */}
      <div className="w-[26%] min-w-[220px] max-w-[360px] shrink-0 flex items-center justify-end gap-1.5">
        <OutputMenu align="up" />
        <IconButton
          onClick={onOpenQueue}
          active={queueOpen}
          title="Antrean"
          aria-label="Buka antrean"
          className="relative"
        >
          <ListMusic size={18} />
          {playback.queue.length > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-app-accent text-[#1a1026] text-[10px] font-bold flex items-center justify-center leading-none">
              {playback.queue.length > 99 ? '99+' : playback.queue.length}
            </span>
          )}
        </IconButton>
        <VolumeControl playback={playback} className="hidden xl:flex" />
        <div className="xl:hidden">
          <IconButton
            onClick={() => sendAction('toggleMute')}
            title={playback.muted ? 'Bunyikan suara' : 'Bisukan suara'}
            aria-label={playback.muted ? 'Bunyikan suara' : 'Bisukan suara'}
          >
            {playback.muted || playback.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </IconButton>
        </div>
      </div>
    </div>
  );
}

function MobileMiniPlayer({ playback, connectionId, onOpenNowPlaying }) {
  const track = playback.currentTrack;
  if (!track) return null;
  const duration = Number(playback.duration) || 0;
  const pct = duration > 0 ? Math.min(100, Math.max(0, (playback.position / duration) * 100)) : 0;
  const loading = playback.isLoading && playback.isPlaying;

  return (
    <div className="md:hidden relative border-t border-app-border bg-app-surface/95 backdrop-blur">
      <div className="absolute top-0 left-0 right-0 h-[2px] bg-app-border/70">
        <div className="h-full bg-app-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center gap-2.5 px-3 py-2">
        <button
          type="button"
          onClick={onOpenNowPlaying}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
          aria-label="Buka pemutar"
        >
          <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-app-hover">
            <CoverImage src={trackCover(track)} alt="" className="w-full h-full" iconClassName="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-white truncate leading-tight">{track.title}</div>
            <div className="text-[11px] text-app-subtle truncate mt-1">{track.artist}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => togglePlayback(playback, connectionId)}
          className="w-10 h-10 rounded-full bg-app-accent text-[#1a1026] flex items-center justify-center shrink-0 active:scale-95 transition"
          aria-label={playback.isPlaying ? 'Jeda' : 'Putar'}
          title={playback.isPlaying ? 'Jeda' : 'Putar'}
        >
          {loading ? (
            <Loader2 size={19} className="animate-spin" />
          ) : playback.isPlaying ? (
            <Pause size={19} fill="currentColor" />
          ) : (
            <Play size={19} fill="currentColor" className="ml-0.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => sendAction('next')}
          className="w-9 h-9 rounded-full text-app-text hover:text-white flex items-center justify-center shrink-0"
          aria-label="Lagu berikutnya"
          title="Lagu berikutnya"
        >
          <SkipForward size={20} fill="currentColor" />
        </button>
      </div>
    </div>
  );
}

export default function PlayerBar({ onOpenNowPlaying, onOpenQueue, queueOpen = false }) {
  const playback = useAppStore((s) => s.playback);
  const connectionId = useAppStore((s) => s.connectionId);

  return (
    <>
      <DesktopPlayer
        playback={playback}
        connectionId={connectionId}
        onOpenNowPlaying={onOpenNowPlaying}
        onOpenQueue={onOpenQueue}
        queueOpen={queueOpen}
      />
      <MobileMiniPlayer
        playback={playback}
        connectionId={connectionId}
        onOpenNowPlaying={onOpenNowPlaying}
      />
    </>
  );
}
