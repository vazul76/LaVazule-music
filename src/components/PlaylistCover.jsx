import { Music2 } from 'lucide-react';
import { trackThumb } from '../lib/format.js';

/**
 * Cover playlist: artwork Spotify (jika impor Spotify) atau mosaik 2x2
 * dari sampul lagu pertama. `className` mengatur ukuran & radius.
 */
export default function PlaylistCover({ playlist, className = 'w-full aspect-square rounded-xl' }) {
  const tracks = playlist?.tracks || [];
  const spotifyCover =
    playlist?.source?.type === 'spotify' && playlist?.coverUrl ? playlist.coverUrl : '';

  if (spotifyCover) {
    return (
      <div className={`relative overflow-hidden bg-app-card ${className}`}>
        <img
          src={spotifyCover}
          alt=""
          loading="lazy"
          draggable={false}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const thumbs = tracks.slice(0, 4).map((t) => trackThumb(t)).filter(Boolean);

  if (!thumbs.length) {
    return (
      <div
        className={`relative overflow-hidden bg-gradient-to-br from-[#2a2140] via-[#1b1828] to-app-card flex items-center justify-center ${className}`}
      >
        <Music2 className="w-1/3 h-1/3 text-app-accent/50" />
      </div>
    );
  }

  if (thumbs.length === 1) {
    return (
      <div className={`relative overflow-hidden bg-app-card ${className}`}>
        <img
          src={thumbs[0]}
          alt=""
          loading="lazy"
          draggable={false}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-app-card ${className}`}>
      <div className="grid grid-cols-2 grid-rows-2 w-full h-full gap-px">
        {[0, 1, 2, 3].map((i) =>
          thumbs[i] ? (
            <img
              key={i}
              src={thumbs[i]}
              alt=""
              loading="lazy"
              draggable={false}
              className="w-full h-full object-cover"
            />
          ) : (
            <div key={i} className="bg-app-hover flex items-center justify-center">
              <Music2 className="w-1/3 h-1/3 text-app-muted" />
            </div>
          ),
        )}
      </div>
    </div>
  );
}
