import { useEffect, useState } from 'react';
import { NavLink, Outlet, Link } from 'react-router-dom';
import {
  Home,
  Search,
  ListMusic,
  Settings,
  Pin,
  AlertTriangle,
  Loader2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Brand } from './Logo.jsx';
import PlayerBar from './PlayerBar.jsx';
import DeviceAudio from './DeviceAudio.jsx';
import DeviceGestureNotice from './DeviceGestureNotice.jsx';
import NowPlayingSheet from './NowPlayingSheet.jsx';
import QueueDrawer from './QueueDrawer.jsx';
import AddToPlaylistModal from './AddToPlaylistModal.jsx';
import Toasts from './Toasts.jsx';
import PlaylistCover from './PlaylistCover.jsx';
import { useAppStore, sendAction } from '../store/appStore.js';
import { usePlaylistStore } from '../store/playlistStore.js';
import { outputLabel, sortPlaylists } from '../lib/format.js';

const NAV = [
  { to: '/', label: 'Beranda', icon: Home, end: true },
  { to: '/search', label: 'Cari', icon: Search },
  { to: '/playlists', label: 'Playlist', icon: ListMusic },
  { to: '/settings', label: 'Pengaturan', icon: Settings },
];

function PlaybackErrorNotice() {
  const error = useAppStore((s) => s.playback.error);
  const isLoading = useAppStore((s) => s.playback.isLoading);
  if (!error) return null;
  return (
    <div className="flex items-start gap-2.5 border-t border-red-400/25 bg-red-400/[0.08] px-4 py-2.5" role="alert">
      <AlertTriangle size={17} className="text-red-400 shrink-0 mt-0.5" />
      <p className="text-xs text-red-100 leading-snug flex-1 break-words">{error}</p>
      <button
        type="button"
        onClick={() => sendAction('retry')}
        disabled={isLoading}
        className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-red-300/30 bg-red-400/15 px-3 py-1.5 text-xs font-semibold text-red-50 hover:bg-red-400/25 transition disabled:opacity-50"
      >
        {isLoading && <Loader2 size={13} className="animate-spin" />}
        Coba lagi
      </button>
    </div>
  );
}

export default function Layout({ onLogout }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);

  const wsStatus = useAppStore((s) => s.wsStatus);
  const playbackOutput = useAppStore((s) => s.playback.output);
  const playbackError = useAppStore((s) => s.playback.error);
  const connectionId = useAppStore((s) => s.connectionId);
  const clients = useAppStore((s) => s.clients);

  const playlists = usePlaylistStore((s) => s.playlists);
  const fetchPlaylists = usePlaylistStore((s) => s.fetchPlaylists);

  useEffect(() => {
    fetchPlaylists();
  }, [fetchPlaylists]);

  const outputText = outputLabel(playbackOutput, connectionId, clients);
  const online = wsStatus === 'open';
  const shortcuts = sortPlaylists(playlists).slice(0, 10);

  const openNowPlaying = () => {
    setQueueOpen(false);
    setSheetOpen(true);
  };

  const navClass = ({ isActive }) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
      isActive
        ? 'bg-app-hover text-white shadow-inner shadow-white/[0.03]'
        : 'text-app-subtle hover:text-white hover:bg-app-hover/55'
    }`;

  const mobileNavClass = ({ isActive }) =>
    `relative flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-medium transition-colors ${
      isActive ? 'text-app-accent' : 'text-app-subtle hover:text-white'
    }`;

  return (
    <div className="h-[100dvh] w-full flex overflow-hidden text-app-text">
      <DeviceAudio />

      {/* Sidebar desktop */}
      <aside className="hidden md:flex w-56 lg:w-64 shrink-0 flex-col border-r border-app-border/70 bg-app-surface/70 backdrop-blur">
        <div className="px-5 pt-5 pb-4">
          <Brand />
        </div>
        <nav className="px-3 space-y-1" aria-label="Navigasi utama">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={navClass}>
              {({ isActive }) => (
                <>
                  <Icon
                    size={18}
                    className={isActive ? 'text-app-accent' : 'text-app-subtle'}
                    strokeWidth={isActive ? 2.2 : 2}
                  />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="mt-6 px-3 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between px-3 mb-2">
            <span className="text-[10px] uppercase tracking-[0.16em] text-app-subtle font-medium">
              Playlist
            </span>
            <Link
              to="/playlists"
              className="text-[11px] text-app-subtle hover:text-app-accent transition"
            >
              Semua
            </Link>
          </div>
          <div className="flex-1 overflow-y-auto space-y-0.5 pr-1 -mr-1">
            {shortcuts.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-app-muted leading-relaxed">
                Belum ada playlist. Buat atau impor dari halaman Playlist.
              </p>
            ) : (
              shortcuts.map((p) => (
                <NavLink
                  key={p.id}
                  to={`/playlists/${p.id}`}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] transition-colors ${
                      isActive
                        ? 'bg-app-hover/80 text-white'
                        : 'text-app-subtle hover:text-white hover:bg-app-hover/50'
                    }`
                  }
                >
                  <span className="relative shrink-0">
                    <PlaylistCover playlist={p} className="w-7 h-7 rounded-md" />
                  </span>
                  <span className="truncate flex-1">{p.name}</span>
                  {p.pinned && <Pin size={11} className="text-app-accent shrink-0" />}
                </NavLink>
              ))
            )}
          </div>
        </div>

        <div className="p-3.5 border-t border-app-border/60">
          <div className="flex items-center gap-2 text-[11px]">
            {online ? (
              <Wifi size={13} className="text-emerald-400 shrink-0" />
            ) : (
              <WifiOff size={13} className="text-amber-400 shrink-0" />
            )}
            <span className={online ? 'text-app-text' : 'text-amber-300'}>
              {online
                ? 'Terhubung'
                : wsStatus === 'connecting'
                  ? 'Menyambung...'
                  : 'Terputus — mencoba ulang'}
            </span>
            {online && clients.length > 1 && (
              <span className="text-app-muted ml-auto">{clients.length} perangkat</span>
            )}
          </div>
          <div className="mt-1.5 text-[11px] text-app-muted truncate">
            Output: <span className="text-app-text">{outputText}</span>
          </div>
        </div>
      </aside>

      {/* Kolom kanan: header mobile, konten, pemutar, nav mobile */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="md:hidden shrink-0 flex items-center justify-between px-4 py-2.5 border-b border-app-border/60 bg-app-surface/70 backdrop-blur">
          <Brand subtitle={false} />
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                online ? 'bg-emerald-400' : wsStatus === 'connecting' ? 'bg-amber-400 animate-pulse' : 'bg-red-400'
              }`}
              title={online ? 'Terhubung' : 'Terputus'}
            />
            <Link
              to="/settings"
              className="p-2 rounded-full text-app-subtle hover:text-white hover:bg-app-hover transition"
              aria-label="Pengaturan"
            >
              <Settings size={19} />
            </Link>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <Outlet context={{ onLogout }} />
        </main>

        {playbackError && <PlaybackErrorNotice />}
        <DeviceGestureNotice />
        <PlayerBar
          onOpenNowPlaying={openNowPlaying}
          onOpenQueue={() => setQueueOpen((v) => !v)}
          queueOpen={queueOpen}
        />

        <nav
          className="md:hidden shrink-0 grid grid-cols-4 border-t border-app-border bg-app-surface/95 backdrop-blur safe-bottom"
          aria-label="Navigasi bawah"
        >
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={mobileNavClass}>
              {({ isActive }) => (
                <>
                  <span
                    className={`absolute top-0 left-1/2 -translate-x-1/2 h-0.5 w-8 rounded-full transition-opacity ${
                      isActive ? 'bg-app-accent opacity-100' : 'opacity-0'
                    }`}
                  />
                  <Icon size={20} strokeWidth={isActive ? 2.3 : 2} />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <NowPlayingSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
      <QueueDrawer open={queueOpen && !sheetOpen} onClose={() => setQueueOpen(false)} />
      <AddToPlaylistModal />
      <Toasts />
    </div>
  );
}
