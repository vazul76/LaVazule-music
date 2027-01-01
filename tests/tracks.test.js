import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeTrack, newEntryId, newPlaylistId, newQueueUid, MAX_PLAYLIST_TRACKS } from '../server/tracks.js';

test('sanitizeTrack menormalkan track YouTube', () => {
  const t = sanitizeTrack({
    videoId: 'dQw4w9WgXcQ',
    title: '  Judul\u0000 Lagu  ',
    artist: ' Artis ',
    album: 'Album',
    durationSeconds: '213.4',
  });
  assert.equal(t.id, 'yt_dQw4w9WgXcQ');
  assert.equal(t.source, 'youtube');
  assert.equal(t.videoId, 'dQw4w9WgXcQ');
  assert.equal(t.title, 'Judul Lagu');
  assert.equal(t.artist, 'Artis');
  assert.equal(t.album, 'Album');
  assert.equal(t.durationSeconds, 213);
  assert.equal(t.thumbUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
  assert.equal(t.coverUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
});

test('sanitizeTrack menormalkan track Spotify dan mewajibkan spotifyId', () => {
  const t = sanitizeTrack({
    source: 'spotify',
    spotifyId: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    durationSeconds: 213.8,
    coverUrl: 'https://i.scdn.co/image/abc',
    thumbUrl: 'javascript:alert(1)',
  });
  assert.equal(t.id, 'sp_4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(t.source, 'spotify');
  assert.equal(t.spotifyId, '4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(t.durationSeconds, 214);
  assert.equal(t.coverUrl, 'https://i.scdn.co/image/abc');
  // URL non-http dibuang, fallback ke kosong karena tidak ada videoId.
  assert.equal(t.thumbUrl, '');

  assert.equal(
    sanitizeTrack({ source: 'spotify', videoId: 'dQw4w9WgXcQ', title: 'X' }),
    null,
  );
});

test('sanitizeTrack menurunkan id dari awalan yt_ / sp_', () => {
  const yt = sanitizeTrack({ id: 'yt_abcdef12345', title: 'A' });
  assert.equal(yt.videoId, 'abcdef12345');
  assert.equal(yt.source, 'youtube');
  const sp = sanitizeTrack({ id: 'sp_abcdef12345', title: 'B' });
  assert.equal(sp.spotifyId, 'abcdef12345');
  assert.equal(sp.source, 'spotify');
});

test('sanitizeTrack menolak input tidak valid', () => {
  assert.equal(sanitizeTrack(null), null);
  assert.equal(sanitizeTrack('x'), null);
  assert.equal(sanitizeTrack({ title: 'Tanpa id' }), null);
  assert.equal(sanitizeTrack({ videoId: 'bad id!', title: 'X' }), null);
  assert.equal(sanitizeTrack({ id: 'yt_bad id!', title: 'X' }), null);
  assert.equal(sanitizeTrack({ videoId: 'dQw4w9WgXcQ', title: '   ' }), null);
  assert.equal(sanitizeTrack({ source: 'spotify', spotifyId: 'short', title: 'X' }), null);
});

test('sanitizeTrack membatasi durasi, panjang teks, dan mempertahankan entryId hanya jika diminta', () => {
  const t = sanitizeTrack(
    {
      videoId: 'dQw4w9WgXcQ',
      title: 'x'.repeat(500),
      artist: '',
      durationSeconds: 999999,
      entryId: 'e_manual',
      coverUrl: 'ftp://contoh/file.jpg',
    },
    { keepEntryId: true },
  );
  assert.equal(t.title.length, 220);
  assert.equal(t.artist, 'Unknown');
  assert.equal(t.durationSeconds, 24 * 3600);
  assert.equal(t.entryId, 'e_manual');
  assert.equal(t.coverUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');

  const noEntry = sanitizeTrack({ videoId: 'dQw4w9WgXcQ', title: 'X', entryId: 'e_x', durationSeconds: -5 });
  assert.equal(noEntry.entryId, undefined);
  assert.equal(noEntry.durationSeconds, 0);
  const badDur = sanitizeTrack({ videoId: 'dQw4w9WgXcQ', title: 'X', durationSeconds: 'abc' });
  assert.equal(badDur.durationSeconds, 0);
});

test('generator ID unik dengan format yang benar', () => {
  const entries = new Set(Array.from({ length: 50 }, () => newEntryId()));
  assert.equal(entries.size, 50);
  for (const id of entries) assert.match(id, /^e_[0-9a-f]{12}$/);
  assert.match(newPlaylistId(), /^pl_[0-9a-f]{12}$/);
  assert.match(newQueueUid(), /^q_[0-9a-f]{16}$/);
  assert.equal(MAX_PLAYLIST_TRACKS, 1000);
});
