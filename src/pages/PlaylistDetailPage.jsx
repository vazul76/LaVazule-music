import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Play,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  RefreshCw,
  Loader2,
  ArrowLeft,
  ListMusic,
  AlertCircle,
  ExternalLink,
  Music2,
} from 'lucide-react';
import { usePlaylistStore } from '../store/playlistStore.js';
import { useAppStore, sendAction } from '../store/appStore.js';
import { usePageTitle } from '../lib/useTitle.js';
import { formatDurationLong, totalDuration, sourceLabel } from '../lib/format.js';
import PlaylistCover from '../components/PlaylistCover.jsx';
import TrackRow from '../components/TrackRow.jsx';
import Modal from '../components/Modal.jsx';

function HeroSkeleton() {
  return (
    <div className="animate-pulse">
      <div className="flex flex-col sm:flex-row gap-5 sm:gap-6 items-start sm:items-end">
        <div className="w-36 h-36 sm:w-52 sm:h-52 rounded-2xl bg-app-card shrink-0" />
        <div className="flex-1 w-full">
          <div className="h-3 w-24 rounded bg-app-card" />
          <div className="h-8 w-2/3 rounded bg-app-card mt-3" />
          <div className="h-3 w-40 rounded bg-app-card mt-3" />
          <div className="flex gap-2 mt-5">
            <div className="h-10 w-28 rounded-xl bg-app-card" />
            <div className="h-10 w-28 rounded-xl bg-app-card" />
          </div>
        </div>
      </div>
      <div className="mt-8 rounded-2xl border border-app-border/50 p-3 space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-2 py-2">
            <div className="w-10 h-10 rounded-lg bg-app-card" />
            <div className="flex-1">
              <div className="h-3 w-1/2 rounded bg-app-card" />
              <div className="h-2.5 w-1/4 rounded bg-app-card mt-2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PlaylistDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const pushToast = useAppStore((s) => s.pushToast);

  const playlist = usePlaylistStore((s) => s.playlists.find((p) => p.id === id));
  const loading = usePlaylistStore((s) => s.loading);
  const loaded = usePlaylistStore((s) => s.loaded);
  const loadError = usePlaylistStore((s) => s.error);
  const fetchPlaylists = usePlaylistStore((s) => s.fetchPlaylists);
  const updatePlaylist = usePlaylistStore((s) => s.updatePlaylist);
  const deletePlaylist = usePlaylistStore((s) => s.deletePlaylist);
  const removeTrack = usePlaylistStore((s) => s.removeTrack);
  const refreshPlaylist = usePlaylistStore((s) => s.refreshPlaylist);

  usePageTitle(playlist?.name || 'Playlist');

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState('');

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [pinBusy, setPinBusy] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);

  useEffect(() => {
    fetchPlaylists();
  }, [fetchPlaylists, id]);

  if (loaded && !playlist) {
    return (
      <div className="w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-col items-center justify-center text-center rounded-3xl border border-dashed border-app-border bg-app-card/25 px-5 py-14">
          <div className="w-16 h-16 rounded-2xl bg-app-card border border-app-border flex items-center justify-center mb-4">
            <Music2 size={28} className="text-app-muted" />
          </div>
          <h1 className="text-lg font-semibold text-white">Playlist tidak ditemukan</h1>
          <p className="text-sm text-app-subtle mt-1.5 max-w-sm">
            Playlist ini mungkin sudah dihapus atau tautannya tidak valid.
          </p>
          <Link
            to="/playlists"
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] transition"
          >
            <ArrowLeft size={16} />
            Kembali ke Playlist
          </Link>
        </div>
      </div>
    );
  }

  if (!loaded && loadError) {
    return (
      <div className="w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-col items-center justify-center text-center rounded-3xl border border-red-400/25 bg-red-400/[0.06] px-5 py-12">
          <AlertCircle size={26} className="text-red-400 mb-3" />
          <p className="text-sm text-red-50">Gagal memuat playlist</p>
          <p className="text-xs text-red-100/75 mt-1 break-words max-w-sm">{loadError}</p>
          <button
            type="button"
            onClick={() => fetchPlaylists({ force: true })}
            className="mt-4 rounded-full border border-red-300/30 px-4 py-1.5 text-xs font-medium text-red-50 hover:bg-red-400/15 transition"
          >
            Coba lagi
          </button>
        </div>
      </div>
    );
  }

  if (!playlist) {
    return (
      <div className="w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
        <HeroSkeleton />
      </div>
    );
  }

  const tracks = playlist.tracks || [];
  const source = sourceLabel(playlist.source);
  const canRefresh = Boolean(playlist.source?.url);
  const hasTracks = tracks.length > 0;

  const openRename = () => {
    setRenameValue(playlist.name);
    setRenameError('');
    setRenameOpen(true);
  };

  const handleRename = async (e) => {
    e.preventDefault();
    if (renameBusy) return;
    const name = renameValue.trim();
    if (!name) {
      setRenameError('Nama playlist wajib diisi.');
      return;
    }
    if (name === playlist.name) {
      setRenameOpen(false);
      return;
    }
    setRenameBusy(true);
    setRenameError('');
    try {
      await updatePlaylist(id, { name });
      pushToast('Nama playlist diperbarui.', 'success');
      setRenameOpen(false);
    } catch (err) {
      setRenameError(err.message || 'Gagal mengganti nama playlist.');
    } finally {
      setRenameBusy(false);
    }
  };

  const handleTogglePin = async () => {
    if (pinBusy) return;
    setPinBusy(true);
    try {
      await updatePlaylist(id, { pinned: !playlist.pinned });
      pushToast(
        playlist.pinned ? 'Sematan playlist dilepas.' : 'Playlist disematkan di bagian atas.',
        'success',
      );
    } catch (err) {
      pushToast(err.message || 'Gagal memperbarui sematan playlist.', 'error');
    } finally {
      setPinBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshBusy) return;
    setRefreshBusy(true);
    try {
      const res = await refreshPlaylist(id);
      pushToast(`Playlist diperbarui: ${res.playlist.tracks.length} lagu.`, 'success');
      if (res.warning) pushToast(res.warning, 'warning', 9000);
    } catch (err) {
      pushToast(err.message || 'Gagal menyegarkan playlist.', 'error');
    } finally {
      setRefreshBusy(false);
    }
  };

  const handleDelete = async () => {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deletePlaylist(id);
      pushToast(`Playlist "${playlist.name}" dihapus.`, 'success');
      setDeleteOpen(false);
      navigate('/playlists', { replace: true });
    } catch (err) {
      pushToast(err.message || 'Gagal menghapus playlist.', 'error');
      setDeleteBusy(false);
    }
  };

  const handleRemoveTrack = async (entryId, track) => {
    try {
      await removeTrack(id, entryId);
      pushToast(`"${track.title}" dihapus dari playlist.`, 'info');
    } catch (err) {
      pushToast(err.message || 'Gagal menghapus lagu dari playlist.', 'error');
    }
  };

  return (
    <div className="w-full max-w-[1300px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
      <Link
        to="/playlists"
        className="inline-flex items-center gap-1.5 text-xs text-app-subtle hover:text-white transition mb-4"
      >
        <ArrowLeft size={14} />
        Kembali ke Playlist
      </Link>

      <div className="flex flex-col sm:flex-row gap-5 sm:gap-6 items-start sm:items-end mb-7">
        <PlaylistCover
          playlist={playlist}
          className="w-36 h-36 sm:w-52 sm:h-52 rounded-2xl shadow-2xl shadow-black/50 shrink-0"
        />

        <div className="min-w-0 flex-1 w-full">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
            <span className="uppercase tracking-[0.16em] text-app-accent/85">Playlist</span>
            {source && (
              <span className="rounded-full border border-app-border bg-app-card px-2 py-0.5 text-[10px] text-app-text">
                {source}
              </span>
            )}
            {playlist.pinned && (
              <span className="inline-flex items-center gap-1 rounded-full border border-app-accent/30 bg-app-accent/10 px-2 py-0.5 text-[10px] text-app-accent">
                <Pin size={10} fill="currentColor" />
                Disematkan
              </span>
            )}
          </div>

          <h1 className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white break-words">
            {playlist.name}
          </h1>

          <p className="mt-2 text-xs sm:text-sm text-app-subtle">
            {tracks.length} lagu
            {totalDuration(tracks) > 0 ? ` · ${formatDurationLong(totalDuration(tracks))}` : ''}
          </p>

          {canRefresh && (
            <p className="mt-1.5 text-[11px] text-app-muted truncate">
              Sumber:{' '}
              <a
                href={playlist.source.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-app-subtle hover:text-app-accent underline decoration-app-muted underline-offset-2 inline-flex items-center gap-1 max-w-full align-bottom"
              >
                <span className="truncate max-w-[260px] sm:max-w-md">{playlist.source.url}</span>
                <ExternalLink size={10} className="shrink-0" />
              </a>
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasTracks}
              onClick={() => sendAction('play', { tracks, index: 0 })}
              className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-5 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] active:scale-[0.98] transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Play size={17} fill="currentColor" />
              Putar
            </button>

            {canRefresh && (
              <button
                type="button"
                disabled={refreshBusy}
                onClick={handleRefresh}
                className="inline-flex items-center gap-2 rounded-xl border border-app-border bg-app-card/70 px-4 py-2.5 text-sm font-medium text-app-text hover:text-white hover:border-app-accent/45 hover:bg-app-hover/70 transition disabled:opacity-50 disabled:cursor-not-allowed"
                title="Ambil ulang daftar lagu dari sumber"
              >
                {refreshBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <RefreshCw size={16} />
                )}
                {refreshBusy ? 'Menyegarkan...' : 'Segarkan'}
              </button>
            )}

            <div className="flex items-center gap-1.5 sm:ml-auto">
              <button
                type="button"
                onClick={handleTogglePin}
                disabled={pinBusy}
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition disabled:opacity-50 ${
                  playlist.pinned
                    ? 'border-app-accent/40 bg-app-accent/10 text-app-accent'
                    : 'border-app-border bg-app-card/60 text-app-text hover:text-white hover:border-app-accent/40'
                }`}
                title={playlist.pinned ? 'Lepas sematan' : 'Sematkan playlist'}
                aria-label={playlist.pinned ? 'Lepas sematan' : 'Sematkan playlist'}
                aria-pressed={Boolean(playlist.pinned)}
              >
                {pinBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : playlist.pinned ? (
                  <PinOff size={16} />
                ) : (
                  <Pin size={16} />
                )}
              </button>
              <button
                type="button"
                onClick={openRename}
                className="w-10 h-10 rounded-full border border-app-border bg-app-card/60 text-app-text hover:text-white hover:border-app-accent/40 flex items-center justify-center transition"
                title="Ganti nama playlist"
                aria-label="Ganti nama playlist"
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className="w-10 h-10 rounded-full border border-app-border bg-app-card/60 text-app-text hover:text-red-400 hover:border-red-400/40 hover:bg-red-400/10 flex items-center justify-center transition"
                title="Hapus playlist"
                aria-label="Hapus playlist"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <section>
        {!hasTracks ? (
          <div className="flex flex-col items-center justify-center text-center rounded-3xl border border-dashed border-app-border bg-app-card/25 px-5 py-12">
            <div className="w-14 h-14 rounded-2xl bg-app-card border border-app-border flex items-center justify-center mb-3">
              <ListMusic size={24} className="text-app-accent/55" />
            </div>
            <h2 className="text-sm font-semibold text-white">Playlist ini masih kosong</h2>
            <p className="text-xs text-app-subtle mt-1.5 max-w-xs leading-relaxed">
              Cari lagu lalu tekan tombol + untuk menambahkannya ke playlist ini.
            </p>
            <Link
              to="/search"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] transition"
            >
              Cari lagu
            </Link>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between mb-2.5 px-1">
              <h2 className="text-sm font-semibold text-white">Daftar lagu</h2>
              <span className="text-[11px] text-app-muted">Klik lagu untuk memutar</span>
            </div>
            <div className="rounded-2xl border border-app-border/60 bg-app-card/30 p-2">
              {tracks.map((track, index) => (
                <TrackRow
                  key={track.entryId || track.uid || `${track.id}-${index}`}
                  track={track}
                  index={index}
                  queue={tracks}
                  showAdd={false}
                  onRemove={() => handleRemoveTrack(track.entryId, track)}
                  onPlay={() => {
                    const entryKey = track.entryId || track.uid || track.id;
                    const current = useAppStore.getState().playback.currentTrack;
                    if (current && (current.entryId || current.uid || current.id) === entryKey) {
                      sendAction('toggle');
                    } else {
                      sendAction('play', { tracks, index });
                    }
                  }}
                />
              ))}
            </div>
          </>
        )}
      </section>

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Ganti nama playlist"
        closeDisabled={renameBusy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              disabled={renameBusy}
              className="rounded-xl border border-app-border px-4 py-2 text-sm text-app-text hover:text-white hover:bg-app-hover transition disabled:opacity-45"
            >
              Batal
            </button>
            <button
              type="submit"
              form="rename-playlist-form"
              disabled={renameBusy || !renameValue.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2 text-sm font-semibold hover:bg-[#dcc2ff] transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {renameBusy && <Loader2 size={15} className="animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="rename-playlist-form" onSubmit={handleRename} className="space-y-3">
          <div>
            <label htmlFor="rename-playlist" className="block text-xs font-medium text-app-text mb-1.5">
              Nama playlist
            </label>
            <input
              id="rename-playlist"
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              disabled={renameBusy}
              maxLength={80}
              className="w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
            />
          </div>
          {renameError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-xs text-red-100">
              <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{renameError}</span>
            </div>
          )}
        </form>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Hapus playlist?"
        closeDisabled={deleteBusy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              disabled={deleteBusy}
              className="rounded-xl border border-app-border px-4 py-2 text-sm text-app-text hover:text-white hover:bg-app-hover transition disabled:opacity-45"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-red-500 text-white px-4 py-2 text-sm font-semibold hover:bg-red-400 transition disabled:opacity-50"
            >
              {deleteBusy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
              Hapus playlist
            </button>
          </>
        }
      >
        <p className="text-sm text-app-text leading-relaxed">
          Playlist <span className="font-semibold text-white">“{playlist.name}”</span> beserta{' '}
          {tracks.length} lagu di dalamnya akan dihapus permanen dari perangkat ini. Tindakan ini
          tidak dapat dibatalkan.
        </p>
      </Modal>
    </div>
  );
}
