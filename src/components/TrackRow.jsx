import { ListPlus, Music2, X } from 'lucide-react';
import CoverImage from './CoverImage.jsx';
import EqBars from './EqBars.jsx';
import { useAppStore, sendAction } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';
import { formatTime, trackThumb } from '../lib/format.js';

/**
 * Baris lagu. Klik baris untuk memutar (atau toggle jika lagu aktif).
 * `onPlay` opsional untuk menentukan aksi putar sendiri.
 */
export default function TrackRow({
  track,
  index = 0,
  queue,
  onPlay = null,
  onRemove = null,
  showAdd = true,
  className = '',
}) {
  const currentTrack = useAppStore((s) => s.playback.currentTrack);
  const isPlaying = useAppStore((s) => s.playback.isPlaying);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);

  if (!track) return null;
  const isActive = Boolean(currentTrack && currentTrack.id === track.id);

  const handlePlay = () => {
    if (typeof onPlay === 'function') {
      onPlay();
      return;
    }
    if (isActive) {
      sendAction('toggle');
    } else {
      const list = Array.isArray(queue) && queue.length ? queue : [track];
      sendAction('play', { tracks: list, index });
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handlePlay}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handlePlay();
        }
      }}
      className={`group flex items-center gap-3 px-2.5 py-2 rounded-xl cursor-pointer select-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-app-accent/60 ${
        isActive ? 'bg-app-hover/70' : 'hover:bg-app-hover/55'
      } ${className}`}
    >
      <div className="w-6 shrink-0 flex items-center justify-center text-xs tabular-nums text-app-subtle">
        {isActive ? (
          <EqBars playing={isPlaying} />
        ) : (
          <span className="group-hover:hidden">{index + 1}</span>
        )}
        {!isActive && (
          <Music2 size={13} className="hidden group-hover:block text-app-accent" />
        )}
      </div>

      <CoverImage
        src={trackThumb(track)}
        alt=""
        className="w-10 h-10 rounded-lg shrink-0 bg-app-hover"
        iconClassName="w-4 h-4"
      />

      <div className="min-w-0 flex-1">
        <div
          className={`text-sm font-medium truncate ${isActive ? 'text-app-accent' : 'text-white'}`}
          title={track.title}
        >
          {track.title}
        </div>
        <div className="text-xs text-app-subtle truncate mt-0.5" title={track.artist}>
          {track.artist}
          {track.album ? <span className="text-app-muted"> · {track.album}</span> : null}
        </div>
      </div>

      <div className="hidden sm:block text-xs tabular-nums text-app-subtle shrink-0 mr-1">
        {track.durationSeconds ? formatTime(track.durationSeconds) : '--:--'}
      </div>

      <div className="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
        {showAdd && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openAddToPlaylist(track);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="p-2 rounded-lg text-app-subtle hover:text-app-accent hover:bg-app-hover transition"
            title="Tambahkan ke playlist"
            aria-label={`Tambahkan ${track.title} ke playlist`}
          >
            <ListPlus size={16} />
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="p-2 rounded-lg text-app-subtle hover:text-red-400 hover:bg-red-400/10 transition"
            title="Hapus dari playlist"
            aria-label={`Hapus ${track.title} dari playlist`}
          >
            <X size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
