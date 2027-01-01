import { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Sparkles, Music2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { usePageTitle } from '../lib/useTitle.js';
import TrackCard from '../components/TrackCard.jsx';
import TrackRow from '../components/TrackRow.jsx';
import OutputMenu from '../components/OutputMenu.jsx';

const HOME_QUERY = 'lagu populer indonesia';
const GENRES = [
  { id: 'pop', label: 'Pop', query: 'pop hits terbaru' },
  { id: 'indo', label: 'Indonesia', query: 'lagu indonesia populer' },
  { id: 'lofi', label: 'Lo-fi', query: 'lofi hip hop relax' },
  { id: 'jazz', label: 'Jazz', query: 'jazz cafe relaxing' },
  { id: 'rock', label: 'Rock', query: 'rock classics' },
  { id: 'edm', label: 'EDM', query: 'edm dance hits' },
  { id: 'dangdut', label: 'Dangdut', query: 'dangdut koplo hits' },
  { id: 'galau', label: 'Galau', query: 'lagu galau indonesia' },
];

function greetingForNow() {
  const h = new Date().getHours();
  if (h < 11) return 'Selamat pagi';
  if (h < 15) return 'Selamat siang';
  if (h < 18) return 'Selamat sore';
  return 'Selamat malam';
}

function CardSkeleton() {
  return (
    <div className="p-2.5 rounded-2xl bg-app-card/40 border border-app-border/40 animate-pulse">
      <div className="w-full aspect-square rounded-xl bg-app-card" />
      <div className="h-3 rounded bg-app-card mt-3 w-4/5" />
      <div className="h-2.5 rounded bg-app-card mt-2 w-1/2" />
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2.5 py-2 animate-pulse">
      <div className="w-5 h-3 rounded bg-app-card" />
      <div className="w-10 h-10 rounded-lg bg-app-card" />
      <div className="flex-1">
        <div className="h-3 rounded bg-app-card w-2/3" />
        <div className="h-2.5 rounded bg-app-card mt-2 w-1/3" />
      </div>
    </div>
  );
}

function ErrorBox({ message, onRetry }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-red-400/25 bg-red-400/[0.07] px-4 py-3.5 text-sm text-red-100">
      <AlertCircle size={18} className="text-red-400 shrink-0" />
      <p className="flex-1 break-words text-xs sm:text-sm">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="self-start sm:self-auto shrink-0 rounded-full border border-red-300/30 px-3 py-1.5 text-xs font-medium hover:bg-red-400/15 transition"
        >
          Coba lagi
        </button>
      )}
    </div>
  );
}

export default function HomePage() {
  usePageTitle('Beranda');
  const [homeTracks, setHomeTracks] = useState([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState('');

  const [genreId, setGenreId] = useState(GENRES[0].id);
  const [genreTracks, setGenreTracks] = useState([]);
  const [genreLoading, setGenreLoading] = useState(true);
  const [genreError, setGenreError] = useState('');

  const [refreshKey, setRefreshKey] = useState(0);

  const activeGenre = GENRES.find((g) => g.id === genreId) || GENRES[0];

  useEffect(() => {
    const ctrl = new AbortController();
    setHomeLoading(true);
    setHomeError('');
    api
      .search(HOME_QUERY, 10, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setHomeTracks(Array.isArray(data?.tracks) ? data.tracks : []);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
        setHomeError(err.message || 'Gagal memuat lagu populer.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setHomeLoading(false);
      });
    return () => ctrl.abort();
  }, [refreshKey]);

  useEffect(() => {
    const ctrl = new AbortController();
    const genre = GENRES.find((g) => g.id === genreId) || GENRES[0];
    setGenreLoading(true);
    setGenreError('');
    api
      .search(genre.query, 10, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setGenreTracks(Array.isArray(data?.tracks) ? data.tracks : []);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
        setGenreError(err.message || 'Gagal memuat lagu kategori ini.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setGenreLoading(false);
      });
    return () => ctrl.abort();
  }, [genreId, refreshKey]);

  const refresh = () => setRefreshKey((k) => k + 1);
  const refreshing = homeLoading || genreLoading;

  return (
    <div className="w-full max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-7">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.18em] text-app-accent/85 font-semibold">
            Beranda
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-1.5">
            {greetingForNow()}
          </h1>
          <p className="text-sm text-app-subtle mt-1.5 max-w-xl">
            Putar musik dari Speaker Server atau perangkat browser yang terhubung.
          </p>
        </div>
        <div className="shrink-0">
          <OutputMenu align="down" />
        </div>
      </div>

      {/* Populer */}
      <section className="mb-9">
        <div className="flex items-center justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={17} className="text-app-accent shrink-0" />
            <h2 className="text-base sm:text-lg font-semibold text-white truncate">
              Populer saat ini
            </h2>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-app-border bg-app-card/60 px-3 py-1.5 text-[11px] font-medium text-app-subtle hover:text-white hover:border-app-accent/40 transition disabled:opacity-60"
            title="Muat ulang rekomendasi"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            Segarkan
          </button>
        </div>

        {homeError ? (
          <ErrorBox message={homeError} onRetry={refresh} />
        ) : homeLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
            {Array.from({ length: 10 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : homeTracks.length === 0 ? (
          <div className="flex items-center gap-3 rounded-2xl border border-dashed border-app-border px-4 py-8 text-sm text-app-subtle">
            <Music2 size={20} className="text-app-muted shrink-0" />
            Belum ada lagu. Segarkan atau cari lagu lain.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
            {homeTracks.map((track, index) => (
              <TrackCard key={track.id || index} track={track} queue={homeTracks} index={index} />
            ))}
          </div>
        )}
      </section>

      {/* Kategori */}
      <section>
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-base sm:text-lg font-semibold text-white">Jelajahi suasana</h2>
          <span className="text-[11px] text-app-muted hidden sm:inline">Sumber: YouTube</span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
          {GENRES.map((g) => {
            const active = g.id === genreId;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setGenreId(g.id)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition border ${
                  active
                    ? 'bg-app-accent text-[#1a1026] border-transparent font-semibold'
                    : 'border-app-border bg-app-card/50 text-app-text hover:text-white hover:border-app-accent/40'
                }`}
                aria-pressed={active}
              >
                {g.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3.5">
          <div className="flex items-center justify-between mb-2.5 px-1">
            <h3 className="text-sm font-medium text-app-text">
              Pilihan <span className="text-app-accent">{activeGenre.label}</span>
            </h3>
            {!genreLoading && !genreError && (
              <span className="text-[11px] text-app-muted">{genreTracks.length} lagu</span>
            )}
          </div>

          {genreError ? (
            <ErrorBox message={genreError} onRetry={refresh} />
          ) : genreLoading ? (
            <div className="rounded-2xl border border-app-border/60 bg-app-card/30 p-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <RowSkeleton key={i} />
              ))}
            </div>
          ) : genreTracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-app-border px-4 py-8 text-sm text-app-subtle">
              Belum ada hasil untuk kategori ini.
            </div>
          ) : (
            <div className="rounded-2xl border border-app-border/60 bg-app-card/30 p-2">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-4 gap-y-0.5">
                {genreTracks.map((track, index) => (
                  <TrackRow
                    key={track.id || index}
                    track={track}
                    index={index}
                    queue={genreTracks}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
