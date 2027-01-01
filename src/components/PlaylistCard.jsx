import { Play, Pin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import PlaylistCover from './PlaylistCover.jsx';
import { sendAction } from '../store/appStore.js';
import { sourceLabel } from '../lib/format.js';

export default function PlaylistCard({ playlist }) {
  const navigate = useNavigate();
  const hasTracks = (playlist.tracks?.length || 0) > 0;
  const source = sourceLabel(playlist.source);

  const open = () => navigate(`/playlists/${playlist.id}`);

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      className="group relative flex flex-col p-2.5 rounded-2xl bg-app-card/60 border border-app-border/50 hover:bg-app-card hover:border-app-border cursor-pointer select-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-app-accent/60"
    >
      <div className="relative mb-2.5">
        <PlaylistCover playlist={playlist} className="w-full aspect-square rounded-xl" />
        {playlist.pinned && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/70 backdrop-blur px-2 py-1 text-[10px] font-medium text-app-accent">
            <Pin size={11} fill="currentColor" />
            Disematkan
          </span>
        )}
        <button
          type="button"
          disabled={!hasTracks}
          onClick={(e) => {
            e.stopPropagation();
            if (hasTracks) sendAction('play', { tracks: playlist.tracks, index: 0 });
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-app-accent text-[#1a1026] flex items-center justify-center shadow-lg shadow-black/40 hover:bg-[#dcc2ff] active:scale-95 transition-all opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 disabled:opacity-0 disabled:pointer-events-none"
          title="Putar playlist"
          aria-label={`Putar playlist ${playlist.name}`}
        >
          <Play size={18} fill="currentColor" className="ml-0.5" />
        </button>
      </div>
      <div className="text-[13px] font-medium text-white line-clamp-2 leading-snug" title={playlist.name}>
        {playlist.name}
      </div>
      <div className="text-[11px] text-app-subtle mt-1 truncate">
        {playlist.tracks.length} lagu{source ? ` · ${source}` : ''}
      </div>
    </div>
  );
}
