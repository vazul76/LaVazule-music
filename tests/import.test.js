import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportUrl, createImporter, ImportUrlError } from '../server/import.js';

test('parseImportUrl: Spotify playlist berbagai bentuk URL', () => {
  const cases = [
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123',
    'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com/intl-id/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com/intl-id/embed/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'http://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M',
  ];
  for (const raw of cases) {
    const parsed = parseImportUrl(raw);
    assert.equal(parsed.type, 'spotify', raw);
    assert.equal(parsed.id, '37i9dQZF1DXcBWIGoYBM5M', raw);
    assert.equal(parsed.url, 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
    assert.equal(parsed.playlistUrl, parsed.url);
  }
});

test('parseImportUrl: YouTube playlist dan watch?list=', () => {
  const url = 'https://www.youtube.com/playlist?list=PL1234567890abcdef';
  for (const raw of [
    url,
    `${url}&si=xyz`,
    'https://youtube.com/playlist?list=PL1234567890abcdef',
    'https://m.youtube.com/playlist?list=PL1234567890abcdef',
    'https://music.youtube.com/playlist?list=PL1234567890abcdef',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef',
    'https://www.youtube.com/playlist/?list=PL1234567890abcdef',
    'www.youtube.com/playlist?list=PL1234567890abcdef',
  ]) {
    const parsed = parseImportUrl(raw);
    assert.equal(parsed.type, 'youtube', raw);
    assert.equal(parsed.id, 'PL1234567890abcdef', raw);
    assert.equal(parsed.url, 'https://www.youtube.com/playlist?list=PL1234567890abcdef');
  }
});

test('parseImportUrl: menolak URL tidak didukung dengan ImportUrlError', () => {
  const bad = [
    '',
    '   ',
    'bukan url',
    'https://example.com/playlist/abc',
    'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    'https://open.spotify.com/album/4cOdK2wGLETKBW3PvgPWqT',
    'https://open.spotify.com/artist/4cOdK2wGLETKBW3PvgPWqT',
    'https://open.spotify.com/playlist/terlalu-pendek',
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M/extra',
    'spotify:album:37i9dQZF1DXcBWIGoYBM5M',
    'https://www.youtube.com/',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/playlist',
    'https://www.youtube.com/channel/UC1234567890',
    'https://www.youtube.com/playlist?list=short',
    'https://www.youtube.com/playlist?list=WL',
    'https://www.youtube.com/playlist?list=LL',
    'https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?list=PL1234567890abcdef',
    'ftp://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    `https://open.spotify.com/playlist/${'a'.repeat(41)}`,
    `https://www.youtube.com/playlist?list=${'a'.repeat(141)}`,
    `https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?x=${'a'.repeat(700)}`,
  ];
  for (const raw of bad) {
    assert.throws(
      () => parseImportUrl(raw),
      (err) => err instanceof ImportUrlError && err.status === 400 && err.code === 'INVALID_IMPORT_URL',
      raw,
    );
  }
});

test('parseImportUrl: pesan khusus untuk Watch Later/Liked dan Mix radio', () => {
  assert.throws(
    () => parseImportUrl('https://www.youtube.com/playlist?list=WL'),
    /Watch Later \/ Liked Videos/,
  );
  assert.throws(
    () => parseImportUrl('https://www.youtube.com/playlist?list=RDabcdefghijk'),
    /Mix\/radio otomatis/,
  );
});

test('parseImportUrl: menolak URL terlalu panjang dan mengizinkan spasi di tepi', () => {
  assert.equal(parseImportUrl('  https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M  ').id, '37i9dQZF1DXcBWIGoYBM5M');
  assert.throws(() => parseImportUrl(`https://open.spotify.com/playlist/${'a'.repeat(600)}`), /terlalu panjang/);
});

test('createImporter: YouTube sukses, warning, dan error yang ramah', async () => {
  let received = null;
  const ytdlp = {
    async importYoutubePlaylist(url) {
      received = url;
      return {
        tracks: [
          { videoId: 'dQw4w9WgXcQ', title: 'Satu', artist: 'A', durationSeconds: 100 },
          { videoId: 'abcdefghijk', title: 'Dua', artist: 'B', durationSeconds: 200 },
        ],
        truncated: false,
      };
    },
  };
  const importer = createImporter({ ytdlp });
  const res = await importer.importFromUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef&si=1');
  assert.equal(received, 'https://www.youtube.com/playlist?list=PL1234567890abcdef');
  assert.equal(res.type, 'youtube');
  assert.equal(res.name, 'Playlist YouTube');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.truncated, false);
  assert.equal(res.warning, null);
  assert.equal(res.coverUrl, '');
  assert.deepEqual(res.source, {
    type: 'youtube',
    id: 'PL1234567890abcdef',
    url: 'https://www.youtube.com/playlist?list=PL1234567890abcdef',
    name: 'Playlist YouTube',
  });

  // truncated tanpa warning dari ytdlp → warning default
  const importerTrunc = createImporter({
    ytdlp: {
      async importYoutubePlaylist() {
        return { tracks: [{ videoId: 'dQw4w9WgXcQ', title: 'Satu', coverUrl: 'https://i.ytimg.com/a.jpg' }], truncated: true };
      },
    },
  });
  const trunc = await importerTrunc.importFromUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef');
  assert.equal(trunc.truncated, true);
  assert.match(trunc.warning, /sebagian lagu/);
  assert.equal(trunc.coverUrl, 'https://i.ytimg.com/a.jpg');
});

test('createImporter: YouTube error dan playlist kosong', async () => {
  const boom = createImporter({
    ytdlp: {
      async importYoutubePlaylist() {
        throw new Error('Playlist bersifat privat');
      },
    },
  });
  await assert.rejects(
    () => boom.importFromUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef'),
    (err) => err.status === 502 && err.code === 'YOUTUBE_IMPORT_FAILED' && /Playlist bersifat privat/.test(err.message),
  );

  const empty = createImporter({
    ytdlp: {
      async importYoutubePlaylist() {
        return { tracks: [], truncated: false };
      },
    },
  });
  await assert.rejects(
    () => empty.importFromUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef'),
    (err) => err.status === 502 && err.code === 'YOUTUBE_IMPORT_EMPTY',
  );

  // URL invalid ditolak sebelum memanggil ytdlp
  let called = false;
  const invalid = createImporter({
    ytdlp: {
      async importYoutubePlaylist() {
        called = true;
        return { tracks: [] };
      },
    },
  });
  await assert.rejects(
    () => invalid.importFromUrl('https://example.com/foo'),
    (err) => err instanceof ImportUrlError && err.status === 400,
  );
  assert.equal(called, false);
});
