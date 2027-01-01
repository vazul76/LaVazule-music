import { Play, Pause, ListPlus } from 'lucide-react';
import CoverImage from './CoverImage.jsx';
import EqBars from './EqBars.jsx';
import { useAppStore, sendAction } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';
import { trackCover } from '../lib/format.js';

export default function TrackCard({ track, queue = [], index = 0 }) {
  const currentTrack = useAppStore((s) => s.playback.currentTrack);
  const isPlaying = useAppStore((s) => s.playback.isPlaying);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);

  if (!track) return null;
  const isActive = Boolean(currentTrack && currentTrack.id === track.id);

  const handlePlay = () => {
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
      className="group relative flex flex-col p-2.5 rounded-2xl bg-app-card/60 hover:bg-app-card border border-app-border/50 hover:border-app-border transition-colors cursor-pointer select-none outline-none focus-visible:ring-1 focus-visible:ring-app-accent/60"
    >
      <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-app-hover mb-2.5">
        <CoverImage
          src={trackCover(track)}
          alt=""
          className="w-full h-full transition-transform duration-500 group-hover:scale-[1.03]"
          iconClassName="w-10 h-10"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

        <div
          className={`absolute right-2 bottom-2 w-10 h-10 rounded-full bg-app-accent text-[#1a1026] flex items-center justify-center shadow-lg shadow-black/40 transition-all duration-200 ${
            isActive
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0'
          }`}
          aria-hidden="true"
        >
          {isActive && isPlaying ? (
            <Pause size={18} fill="currentColor" />
          ) : (
            <Play size={18} fill="currentColor" className="ml-0.5" />
          )}
        </div>

        {isActive && (
          <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-black/65 backdrop-blur px-2 py-1">
            <EqBars playing={isPlaying} />
            <span className="text-[10px] font-medium text-app-accent">Diputar</span>
          </div>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openAddToPlaylist(track);
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className="absolute left-2 bottom-2 p-2 rounded-full bg-black/60 text-white/80 hover:text-app-accent hover:bg-black/80 backdrop-blur opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition"
          title="Tambahkan ke playlist"
          aria-label={`Tambahkan ${track.title} ke playlist`}
        >
          <ListPlus size={16} />
        </button>
      </div>

      <div
        className={`text-[13px] font-medium leading-snug line-clamp-2 ${isActive ? 'text-app-accent' : 'text-white'}`}
        title={track.title}
      >
        {track.title}
      </div>
      <div className="text-xs text-app-subtle truncate mt-1" title={track.artist}>
        {track.artist}
      </div>
    </div>
  );
}
