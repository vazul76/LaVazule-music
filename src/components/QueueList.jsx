import { ListMusic } from 'lucide-react';
import CoverImage from './CoverImage.jsx';
import EqBars from './EqBars.jsx';
import { useAppStore, sendAction } from '../store/appStore.js';
import { formatTime, trackThumb } from '../lib/format.js';

export default function QueueList({ onPick = null }) {
  const queue = useAppStore((s) => s.playback.queue);
  const order = useAppStore((s) => s.playback.order);
  const orderPos = useAppStore((s) => s.playback.orderPos);
  const isPlaying = useAppStore((s) => s.playback.isPlaying);

  const items =
    Array.isArray(order) && order.length
      ? order.map((qIdx, pos) => ({ track: queue[qIdx], pos })).filter((x) => x.track)
      : (queue || []).map((track, pos) => ({ track, pos }));

  if (!items.length) {
    return (
      <div className="flex flex-col items-center justify-center text-center px-6 py-12 text-app-subtle">
        <div className="w-14 h-14 rounded-2xl bg-app-card border border-app-border flex items-center justify-center mb-3">
          <ListMusic size={24} className="text-app-accent/60" />
        </div>
        <p className="text-sm text-app-text">Antrean masih kosong</p>
        <p className="text-xs mt-1 max-w-[220px]">
          Pilih lagu dari Beranda, Pencarian, atau playlist untuk mulai memutar.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-0.5">
      {items.map(({ track, pos }) => {
        const isCurrent = pos === orderPos;
        return (
          <button
            key={`${track.uid || track.id}-${pos}`}
            type="button"
            onClick={() => {
              sendAction('jump', { orderPos: pos });
              onPick?.();
            }}
            className={`w-full flex items-center gap-2.5 px-2 py-2 rounded-xl text-left transition-colors ${
              isCurrent ? 'bg-app-hover/80' : 'hover:bg-app-hover/50'
            }`}
          >
            <div className="w-5 shrink-0 flex items-center justify-center text-[11px] tabular-nums text-app-subtle">
              {isCurrent ? <EqBars playing={isPlaying} /> : pos + 1}
            </div>
            <CoverImage
              src={trackThumb(track)}
              alt=""
              className="w-9 h-9 rounded-lg shrink-0 bg-app-hover"
              iconClassName="w-3.5 h-3.5"
            />
            <div className="min-w-0 flex-1">
              <div
                className={`text-[13px] font-medium truncate ${isCurrent ? 'text-app-accent' : 'text-white'}`}
              >
                {track.title}
              </div>
              <div className="text-[11px] text-app-subtle truncate">{track.artist}</div>
            </div>
            <div className="text-[11px] tabular-nums text-app-subtle shrink-0">
              {track.durationSeconds ? formatTime(track.durationSeconds) : ''}
            </div>
          </button>
        );
      })}
    </div>
  );
}
