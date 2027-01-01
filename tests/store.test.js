import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lavazule-store-'));
}

function ytTrack(i = 1) {
  return {
    videoId: `videoId000${i}`,
    title: `Lagu ${i}`,
    artist: `Artis ${i}`,
    durationSeconds: 180 + i,
  };
}

test('store: create, baca, ubah, hapus playlist dan persisten di disk', () => {
  const dir = tempDir();
  try {
    const logger = { warn() {}, error() {} };
    const store = createStore({ dataDir: dir, logger });

    assert.deepEqual(store.listPlaylists(), []);
    assert.equal(store.getPlaylist('tidak-ada'), null);

    const p = store.createPlaylist({ name: '  Favorit   Malam  ' });
    assert.match(p.id, /^pl_/);
    assert.equal(p.name, 'Favorit Malam');
    assert.equal(p.pinned, false);
    assert.deepEqual(p.tracks, []);
    assert.equal(store.listPlaylists().length, 1);

    // Mutasi hasil clone tidak memengaruhi store.
    p.name = 'Diubah dari luar';
    p.tracks.push({});
    assert.equal(store.getPlaylist(p.id).name, 'Favorit Malam');
    assert.equal(store.getPlaylist(p.id).tracks.length, 0);

    const renamed = store.updatePlaylist(p.id, { name: 'Kerja', pinned: true, description: 'Fokus' });
    assert.equal(renamed.name, 'Kerja');
    assert.equal(renamed.pinned, true);
    assert.equal(renamed.description, 'Fokus');
    assert.equal(store.updatePlaylist('tidak-ada', { name: 'X' }), null);

    assert.throws(() => store.createPlaylist({ name: '   ' }), (err) => err.status === 400);
    assert.throws(() => store.updatePlaylist(p.id, { name: '' }), (err) => err.status === 400);

    // Buka ulang store dari disk.
    const store2 = createStore({ dataDir: dir, logger });
    const loaded = store2.getPlaylist(p.id);
    assert.equal(loaded.name, 'Kerja');
    assert.equal(loaded.pinned, true);
    assert.equal(loaded.description, 'Fokus');

    assert.equal(store2.deletePlaylist(p.id), true);
    assert.equal(store2.deletePlaylist(p.id), false);
    assert.deepEqual(createStore({ dataDir: dir, logger }).listPlaylists(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: kelola track dalam playlist dan sanitasi input', () => {
  const dir = tempDir();
  try {
    const store = createStore({ dataDir: dir, logger: { warn() {} } });
    const p = store.createPlaylist({ name: 'Campur' });

    const withTrack = store.addTrack(p.id, ytTrack(1));
    assert.equal(withTrack.tracks.length, 1);
    const entry = withTrack.tracks[0];
    assert.equal(entry.id, 'yt_videoId0001');
    assert.match(entry.entryId, /^e_/);
    assert.equal(store.addTrack('tidak-ada', ytTrack(2)), null);

    // Duplikat video yang sama tetap boleh (entryId berbeda).
    const dup = store.addTrack(p.id, ytTrack(1));
    assert.equal(dup.tracks.length, 2);
    assert.notEqual(dup.tracks[0].entryId, dup.tracks[1].entryId);

    assert.throws(() => store.addTrack(p.id, { title: 'Tanpa ID' }), (err) => err.status === 400);

    const afterRemove = store.removeTrack(p.id, entry.entryId);
    assert.equal(afterRemove.tracks.length, 1);
    assert.equal(afterRemove.tracks[0].entryId, dup.tracks[1].entryId);
    // entryId tidak ada → playlist tidak berubah, tidak error.
    assert.equal(store.removeTrack(p.id, 'e_tidakada').tracks.length, 1);
    assert.equal(store.removeTrack('tidak-ada', entry.entryId), null);

    // Track Spotify via addTrack
    const sp = store.addTrack(p.id, {
      source: 'spotify',
      spotifyId: '4cOdK2wGLETKBW3PvgPWqT',
      title: 'Lagu Spotify',
      artist: 'Artis',
    });
    assert.equal(sp.tracks.length, 2);
    assert.equal(sp.tracks[1].source, 'spotify');
    assert.equal(sp.tracks[1].videoId, undefined);

    const persisted = createStore({ dataDir: dir, logger: { warn() {} } }).getPlaylist(p.id);
    assert.equal(persisted.tracks.length, 2);
    assert.ok(persisted.tracks.every((t) => t.entryId));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: createPlaylist dengan tracks impor menyimpan source, cover, dan batas 1000 lagu', () => {
  const dir = tempDir();
  try {
    const store = createStore({ dataDir: dir, logger: { warn() {} } });
    const many = Array.from({ length: 1100 }, (_, i) => ytTrack(i + 10));
    // 1000 track valid + 100 invalid di akhir agar tetap menguji batas.
    many.push({ title: 'invalid' }, { title: 'invalid' });
    const p = store.createPlaylist({
      name: 'Impor',
      tracks: many,
      source: {
        type: 'spotify',
        url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        id: '37i9dQZF1DXcBWIGoYBM5M',
        name: 'Impor',
        coverUrl: 'https://i.scdn.co/image/x',
      },
      coverUrl: 'https://i.scdn.co/image/x',
    });
    assert.equal(p.tracks.length, 1000);
    assert.equal(p.source.type, 'spotify');
    assert.equal(p.coverUrl, 'https://i.scdn.co/image/x');
    assert.ok(p.tracks.every((t) => t.entryId));

    // source dengan tipe tidak dikenal → null
    const p2 = store.createPlaylist({ name: 'Tanpa sumber', source: { type: 'lain', url: 'https://x' } });
    assert.equal(p2.source, null);
    // source tanpa url → null
    const p3 = store.createPlaylist({ name: 'Tanpa url', source: { type: 'youtube' } });
    assert.equal(p3.source, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: replaceImport mengganti tracks dan metadata sumber', () => {
  const dir = tempDir();
  try {
    const store = createStore({ dataDir: dir, logger: { warn() {} } });
    const p = store.createPlaylist({
      name: 'Awal',
      tracks: [ytTrack(1), ytTrack(2)],
      source: { type: 'youtube', url: 'https://www.youtube.com/playlist?list=PL1234567890', id: 'PL1234567890', name: 'YouTube' },
    });
    const updated = store.replaceImport(p.id, {
      name: 'Diperbarui',
      tracks: [ytTrack(3)],
      source: { type: 'youtube', url: 'https://www.youtube.com/playlist?list=PL1234567890', id: 'PL1234567890', name: 'Baru' },
      coverUrl: 'https://example.com/cover.jpg',
    });
    assert.equal(updated.name, 'Diperbarui');
    assert.equal(updated.tracks.length, 1);
    assert.equal(updated.tracks[0].videoId, 'videoId0003');
    assert.equal(updated.source.name, 'Baru');
    assert.equal(updated.coverUrl, 'https://example.com/cover.jpg');
    assert.equal(store.replaceImport('tidak-ada', { tracks: [] }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: settings volume & mute dibatasi dan persisten', () => {
  const dir = tempDir();
  try {
    const store = createStore({ dataDir: dir, logger: { warn() {} } });
    assert.deepEqual(store.getSettings(), { volume: 70, muted: false });

    assert.deepEqual(store.updateSettings({ volume: 130 }), { volume: 100, muted: false });
    assert.deepEqual(store.updateSettings({ volume: -10, muted: true }), { volume: 0, muted: true });
    assert.deepEqual(store.updateSettings({ volume: 42.6 }), { volume: 43, muted: true });
    // nilai tidak valid diabaikan
    assert.deepEqual(store.updateSettings({ volume: 'abc' }), { volume: 43, muted: true });

    const reloaded = createStore({ dataDir: dir, logger: { warn() {} } });
    assert.deepEqual(reloaded.getSettings(), { volume: 43, muted: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: file JSON rusak dipindahkan ke .corrupt dan store tetap jalan', () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(path.join(dir, 'playlists.json'), '{rusak', 'utf8');
    fs.writeFileSync(path.join(dir, 'settings.json'), 'bukan json', 'utf8');
    const warnings = [];
    const store = createStore({ dataDir: dir, logger: { warn: (m) => warnings.push(m) } });
    assert.deepEqual(store.listPlaylists(), []);
    assert.deepEqual(store.getSettings(), { volume: 70, muted: false });
    assert.ok(warnings.some((w) => w.includes('playlists.json')));
    assert.ok(warnings.some((w) => w.includes('settings.json')));
    const files = fs.readdirSync(dir);
    assert.ok(files.some((f) => f.startsWith('playlists.json.corrupt-')));
    assert.ok(files.some((f) => f.startsWith('settings.json.corrupt-')));
    // Store tetap dapat menulis data baru.
    const p = store.createPlaylist({ name: 'Setelah rusak' });
    assert.equal(store.getPlaylist(p.id).name, 'Setelah rusak');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: memuat data lama dengan track tidak valid dan entryId hilang', () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(
      path.join(dir, 'playlists.json'),
      JSON.stringify({
        version: 1,
        playlists: [
          null,
          { id: 'pl_lama', name: 'Lama', tracks: [{ title: 'rusak' }, ytTrack(7)], pinned: 1 },
        ],
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ volume: 999, muted: 0 }), 'utf8');
    const store = createStore({ dataDir: dir, logger: { warn() {} } });
    const list = store.listPlaylists();
    assert.equal(list.length, 1);
    const p = list[0];
    assert.equal(p.name, 'Lama');
    assert.equal(p.pinned, true);
    assert.equal(p.tracks.length, 1);
    assert.equal(p.tracks[0].videoId, 'videoId0007');
    assert.match(p.tracks[0].entryId, /^e_/);
    assert.deepEqual(store.getSettings(), { volume: 100, muted: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
