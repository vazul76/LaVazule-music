import { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { api } from './lib/api.js';
import { getDeviceName } from './lib/deviceName.js';
import {
  connectPlaybackSocket,
  disconnectPlaybackSocket,
  useAppStore,
} from './store/appStore.js';
import { LogoMark } from './components/Logo.jsx';
import Layout from './components/Layout.jsx';
import HomePage from './pages/HomePage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import PlaylistsPage from './pages/PlaylistsPage.jsx';
import PlaylistDetailPage from './pages/PlaylistDetailPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import LoginPage from './pages/LoginPage.jsx';

function SplashScreen() {
  return (
    <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center gap-4 bg-app-bg">
      <LogoMark className="w-14 h-14 drop-shadow-[0_8px_24px_rgba(124,92,196,0.4)]" />
      <div className="flex items-center gap-2 text-xs text-app-subtle">
        <Loader2 size={14} className="animate-spin text-app-accent" />
        Memuat LaVazule Music...
      </div>
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState({
    loading: true,
    required: false,
    authenticated: false,
  });

  useEffect(() => {
    let active = true;
    api
      .authStatus()
      .then((data) => {
        if (!active) return;
        setAuth({
          loading: false,
          required: Boolean(data?.required),
          authenticated: Boolean(data?.authenticated),
        });
      })
      .catch(() => {
        if (!active) return;
        // Jika status auth gagal dibaca (mis. server sesaat belum siap), biarkan
        // aplikasi memuat dan andalkan respons 401 dari API / WS untuk munculkan login.
        setAuth({ loading: false, required: false, authenticated: true });
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      disconnectPlaybackSocket();
      useAppStore.setState({ toasts: [] });
      setAuth((a) => (a.authenticated ? { ...a, authenticated: false } : a));
    };
    window.addEventListener('lavazule:unauthorized', onUnauthorized);
    return () => window.removeEventListener('lavazule:unauthorized', onUnauthorized);
  }, []);

  const isAuthed = !auth.loading && (!auth.required || auth.authenticated);

  useEffect(() => {
    if (!isAuthed) {
      disconnectPlaybackSocket();
      return undefined;
    }
    connectPlaybackSocket(getDeviceName());
    return () => disconnectPlaybackSocket();
  }, [isAuthed]);

  if (auth.loading) return <SplashScreen />;

  if (auth.required && !auth.authenticated) {
    return (
      <LoginPage
        onSuccess={() => {
          useAppStore.setState({ toasts: [] });
          setAuth((a) => ({ ...a, authenticated: true }));
        }}
      />
    );
  }

  const handleLogout = () => {
    disconnectPlaybackSocket();
    useAppStore.setState({ toasts: [] });
    setAuth((a) => ({ ...a, authenticated: false }));
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout onLogout={handleLogout} />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/playlists" element={<PlaylistsPage />} />
          <Route path="/playlists/:id" element={<PlaylistDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
