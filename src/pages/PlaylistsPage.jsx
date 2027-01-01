import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Download, ListMusic, Pin, AlertCircle, Loader2 } from 'lucide-react';
import { usePlaylistStore } from '../store/playlistStore.js';
import { useAppStore } from '../store/appStore.js';
import { usePageTitle } from '../lib/useTitle.js';
import PlaylistCard from '../components/PlaylistCard.jsx';
import ImportPlaylistModal from '../components/ImportPlaylistModal.jsx';
import Modal from '../components/Modal.jsx';

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
      {Array.from({ length: 10 }).map((_, i) => (
        <div
          key={i}
          className="p-2.5 rounded-2xl bg-app-card/40 border border-app-border/40 animate-pulse"
        >
          <div className="w-full aspect-square rounded-xl bg-app-card" />
          <div className="h-3 rounded bg-app-card mt-3 w-4/5" />
          <div className="h-2.5 rounded bg-app-card mt-2 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function PlaylistGrid({ items }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
      {items.map((playlist) => (
        <PlaylistCard key={playlist.id} playlist={playlist} />
      ))}
    </div>
  );
}

export default function PlaylistsPage() {
  usePageTitle('Playlist');
  const navigate = useNavigate();
  const pushToast = useAppStore((s) => s.pushToast);

  const playlists = usePlaylistStore((s) => s.playlists);
  const loading = usePlaylistStore((s) => s.loading);
  const loaded = usePlaylistStore((s) => s.loaded);
  const error = usePlaylistStore((s) => s.error);
  const fetchPlaylists = usePlaylistStore((s) => s.fetchPlaylists);
  const createPlaylist = usePlaylistStore((s) => s.createPlaylist);

  const [importOpen, setImportOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    fetchPlaylists();
  }, [fetchPlaylists]);

  useEffect(() => {
    if (createOpen) {
      setNewName('');
      setCreateError('');
      setCreating(false);
    }
  }, [createOpen]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    const name = newName.trim();
    if (!name) {
      setCreateError('Nama playlist wajib diisi.');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const playlist = await createPlaylist(name);
      pushToast(`Playlist "${playlist.name}" dibuat.`, 'success');
      setCreateOpen(false);
      navigate(`/playlists/${playlist.id}`);
    } catch (err) {
      setCreateError(err.message || 'Gagal membuat playlist.');
      setCreating(false);
    }
  };

  const pinned = playlists.filter((p) => p.pinned);
  const unpinned = playlists.filter((p) => !p.pinned);
  const initialLoading = loading && !loaded;

  return (
    <div className="w-full max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-6">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.18em] text-app-accent/85 font-semibold">
            Koleksi
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-1.5">
            Playlist
          </h1>
          <p className="text-sm text-app-subtle mt-1.5">
            {loaded && playlists.length > 0
              ? `${playlists.length} playlist tersimpan.`
              : 'Simpan lagu favorit atau impor playlist publik YouTube & Spotify.'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-app-border bg-app-card/70 px-4 py-2.5 text-sm font-medium text-app-text hover:text-white hover:border-app-accent/45 hover:bg-app-hover/70 transition"
          >
            <Download size={16} />
            Impor
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] active:scale-[0.98] transition"
          >
            <Plus size={17} />
            Baru
          </button>
        </div>
      </div>

      {error && loaded && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-red-400/25 bg-red-400/[0.07] px-3.5 py-2.5 text-xs text-red-100">
          <AlertCircle size={15} className="text-red-400 shrink-0" />
          <span className="flex-1 break-words">{error}</span>
          <button
            type="button"
            onClick={() => fetchPlaylists({ force: true })}
            className="shrink-0 text-app-accent hover:underline"
          >
            Coba lagi
          </button>
        </div>
      )}

      {initialLoading ? (
        <GridSkeleton />
      ) : error && !loaded ? (
        <div className="flex flex-col items-center justify-center text-center rounded-2xl border border-red-400/25 bg-red-400/[0.06] px-4 py-12">
          <AlertCircle size={26} className="text-red-400 mb-3" />
          <p className="text-sm text-red-50">Gagal memuat playlist</p>
          <p className="text-xs text-red-100/75 mt-1 max-w-sm break-words">{error}</p>
          <button
            type="button"
            onClick={() => fetchPlaylists({ force: true })}
            className="mt-4 rounded-full border border-red-300/30 px-4 py-1.5 text-xs font-medium text-red-50 hover:bg-red-400/15 transition"
          >
            Coba lagi
          </button>
        </div>
      ) : playlists.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center rounded-3xl border border-dashed border-app-border bg-app-card/25 px-5 py-14 sm:py-16">
          <div className="w-16 h-16 rounded-2xl bg-app-accent/10 border border-app-accent/25 flex items-center justify-center mb-4">
            <ListMusic size={28} className="text-app-accent" />
          </div>
          <h2 className="text-base sm:text-lg font-semibold text-white">Belum ada playlist</h2>
          <p className="text-xs sm:text-sm text-app-subtle mt-1.5 max-w-md leading-relaxed">
            Buat playlist lalu tambahkan lagu dari Beranda atau Pencarian. Anda juga dapat
            mengimpor playlist publik YouTube atau Spotify.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-app-border bg-app-card/70 px-4 py-2.5 text-sm font-medium text-app-text hover:text-white hover:border-app-accent/45 transition"
            >
              <Download size={16} />
              Impor playlist
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] transition"
            >
              <Plus size={17} />
              Buat playlist
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {pinned.length > 0 && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Pin size={15} className="text-app-accent" fill="currentColor" />
                <h2 className="text-sm font-semibold text-white">Disematkan</h2>
                <span className="text-[11px] text-app-muted">{pinned.length}</span>
              </div>
              <PlaylistGrid items={pinned} />
            </section>
          )}
          <section>
            <div className="flex items-center gap-2 mb-3">
              <h2 className="text-sm font-semibold text-white">
                {pinned.length > 0 ? 'Semua playlist' : 'Playlist Anda'}
              </h2>
              {unpinned.length > 0 && (
                <span className="text-[11px] text-app-muted">{unpinned.length}</span>
              )}
            </div>
            {unpinned.length > 0 ? (
              <PlaylistGrid items={unpinned} />
            ) : (
              <p className="text-xs text-app-subtle rounded-2xl border border-dashed border-app-border px-4 py-5">
                Semua playlist sudah disematkan.
              </p>
            )}
          </section>
        </div>
      )}

      <ImportPlaylistModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(playlist) => {
          if (playlist?.id) navigate(`/playlists/${playlist.id}`);
        }}
      />

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Playlist baru"
        closeDisabled={creating}
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
              className="rounded-xl border border-app-border px-4 py-2 text-sm text-app-text hover:text-white hover:bg-app-hover transition disabled:opacity-45"
            >
              Batal
            </button>
            <button
              type="submit"
              form="create-playlist-form"
              disabled={creating || !newName.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2 text-sm font-semibold hover:bg-[#dcc2ff] transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {creating && <Loader2 size={15} className="animate-spin" />}
              Buat playlist
            </button>
          </>
        }
      >
        <form id="create-playlist-form" onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="new-playlist-name" className="block text-xs font-medium text-app-text mb-1.5">
              Nama playlist
            </label>
            <input
              id="new-playlist-name"
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={creating}
              maxLength={80}
              placeholder="Contoh: Favorit Malam"
              className="w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
            />
            <p className="mt-1.5 text-[11px] text-app-subtle leading-relaxed">
              Playlist disimpan lokal di server. Setelah dibuat, tambahkan lagu melalui tombol +
              pada setiap lagu.
            </p>
          </div>
          {createError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-xs text-red-100">
              <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{createError}</span>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
