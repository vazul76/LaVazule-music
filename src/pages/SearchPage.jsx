import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, X, Play, Loader2, AlertCircle, Sparkles, Music2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { usePageTitle } from '../lib/useTitle.js';
import { sendAction } from '../store/appStore.js';
import TrackRow from '../components/TrackRow.jsx';

const SUGGESTIONS = [
  'lagu populer indonesia',
  'top hits 2026',
  'lofi chill',
  'jazz cafe',
  'dangdut koplo',
  'lagu galau',
  'rock classics',
  'edm dance',
];

function ResultSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2.5 py-2 animate-pulse">
      <div className="w-5 h-3 rounded bg-app-card" />
      <div className="w-10 h-10 rounded-lg bg-app-card" />
      <div className="flex-1">
        <div className="h-3 rounded bg-app-card w-2/3" />
        <div className="h-2.5 rounded bg-app-card mt-2 w-1/3" />
      </div>
      <div className="w-8 h-2.5 rounded bg-app-card" />
    </div>
  );
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') || '').trim();
  usePageTitle(q ? `Cari: ${q}` : 'Cari');

  const [input, setInput] = useState(q);
  const [tracks, setTracks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setInput(q);
  }, [q]);

  useEffect(() => {
    if (!q) {
      setTracks([]);
      setLoading(false);
      setError('');
      setSearched(false);
      return undefined;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    setSearched(false);
    api
      .search(q, 25, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setTracks(Array.isArray(data?.tracks) ? data.tracks : []);
        setSearched(true);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
        setError(err.message || 'Pencarian gagal.');
        setTracks([]);
        setSearched(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [q, refreshKey]);

  const submitQuery = (value) => {
    const query = String(value || '').trim();
    if (!query) return;
    setInput(query);
    if (query === q) {
      setRefreshKey((k) => k + 1);
    } else {
      setParams({ q: query });
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    submitQuery(input);
  };

  return (
    <div className="w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
      <div className="mb-6">
        <p className="text-[11px] uppercase tracking-[0.18em] text-app-accent/85 font-semibold">
          Pencarian
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-1.5">
          Cari musik
        </h1>
        <p className="text-sm text-app-subtle mt-1.5">
          Cari lagu atau artis di YouTube, lalu putar ke output aktif.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 mb-5" role="search">
        <div className="relative flex-1 min-w-0">
          <Search
            size={18}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-app-subtle pointer-events-none"
          />
          <input
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Cari lagu, artis, atau suasana..."
            className="w-full rounded-2xl border border-app-border bg-app-card/70 py-3 pl-11 pr-10 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 [&::-webkit-search-cancel-button]:hidden"
            aria-label="Kata kunci pencarian"
            enterKeyHint="search"
            autoComplete="off"
          />
          {input && (
            <button
              type="button"
              onClick={() => {
                setInput('');
                if (q) setParams({});
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-app-subtle hover:text-white hover:bg-app-hover transition"
              aria-label="Hapus pencarian"
              title="Hapus"
            >
              <X size={16} />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={!input.trim()}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-2xl bg-app-accent text-[#1a1026] px-4 sm:px-5 py-3 text-sm font-semibold hover:bg-[#dcc2ff] active:scale-[0.98] transition disabled:opacity-45 disabled:cursor-not-allowed"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          <span>Cari</span>
        </button>
      </form>

      {!q ? (
        <div className="rounded-2xl border border-app-border/60 bg-app-card/35 p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-app-accent/10 border border-app-accent/25 flex items-center justify-center shrink-0">
              <Sparkles size={20} className="text-app-accent" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Mulai pencarian</h2>
              <p className="text-xs text-app-subtle mt-1 leading-relaxed">
                Hasil berasal dari YouTube. Klik lagu untuk memutar atau tombol + untuk menyimpan ke
                playlist.
              </p>
            </div>
          </div>

          <div className="mt-5">
            <p className="text-[11px] uppercase tracking-wider text-app-subtle mb-2.5">
              Saran pencarian
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => submitQuery(s)}
                  className="rounded-full border border-app-border bg-app-surface/70 px-3.5 py-1.5 text-xs text-app-text hover:text-white hover:border-app-accent/45 hover:bg-app-hover/70 transition"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-white truncate">
                Hasil untuk <span className="text-app-accent">“{q}”</span>
              </h2>
              {searched && !loading && !error && (
                <p className="text-xs text-app-subtle mt-1">{tracks.length} lagu ditemukan</p>
              )}
            </div>
            <button
              type="button"
              disabled={loading || Boolean(error) || tracks.length === 0}
              onClick={() => sendAction('play', { tracks, index: 0 })}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-app-accent text-[#1a1026] px-4 py-2 text-xs font-semibold hover:bg-[#dcc2ff] active:scale-[0.98] transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Play size={14} fill="currentColor" />
              Putar semua
            </button>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-app-border/60 bg-app-card/30 p-2">
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-app-subtle">
                <Loader2 size={14} className="animate-spin text-app-accent" />
                Mencari di YouTube...
              </div>
              {Array.from({ length: 7 }).map((_, i) => (
                <ResultSkeleton key={i} />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-red-400/25 bg-red-400/[0.07] px-4 py-3.5 text-sm text-red-100">
              <AlertCircle size={18} className="text-red-400 shrink-0" />
              <p className="flex-1 break-words text-xs sm:text-sm">{error}</p>
              <button
                type="button"
                onClick={() => setRefreshKey((k) => k + 1)}
                className="self-start sm:self-auto shrink-0 rounded-full border border-red-300/30 px-3 py-1.5 text-xs font-medium hover:bg-red-400/15 transition"
              >
                Coba lagi
              </button>
            </div>
          ) : tracks.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center rounded-2xl border border-dashed border-app-border px-4 py-12 text-app-subtle">
              <div className="w-14 h-14 rounded-2xl bg-app-card border border-app-border flex items-center justify-center mb-3">
                <Music2 size={24} className="text-app-accent/55" />
              </div>
              <p className="text-sm text-app-text">Tidak ada hasil untuk “{q}”</p>
              <p className="text-xs mt-1 max-w-xs">
                Coba kata kunci lain, gunakan ejaan yang lebih umum, atau periksa judul lagu.
              </p>
              <div className="flex flex-wrap justify-center gap-2 mt-4">
                {SUGGESTIONS.slice(0, 4).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => submitQuery(s)}
                    className="rounded-full border border-app-border px-3 py-1.5 text-xs text-app-text hover:text-white hover:border-app-accent/45 transition"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-app-border/60 bg-app-card/30 p-2">
              {tracks.map((track, index) => (
                <TrackRow
                  key={`${track.id || 'track'}-${index}`}
                  track={track}
                  index={index}
                  queue={tracks}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
