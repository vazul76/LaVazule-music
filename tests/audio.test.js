import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseMpvAudioDevices,
  parseAlsaProcDevices,
  pickAutoAudioDevice,
  discoverAudioDevices,
  createAudioManager,
} from '../server/audio.js';
import { MpvOutput } from '../server/mpv.js';
import { loadConfig } from '../server/config.js';

const MPV_HELP = `List of audio devices:
\talsa/plughw:0,3\tHDMI 0 (HDMI Audio Output)
\talsa/plughw:0,0\tBuilt-in Audio Analog Stereo
\tpulse/auto_null\tDummy Output
`;

function makeStore(initial = {}) {
  let settings = { volume: 70, muted: false, ...initial };
  const updates = [];
  return {
    updates,
    getSettings: () => ({ ...settings }),
    updateSettings(patch = {}) {
      updates.push({ ...patch });
      if (patch.audioDevice !== undefined) {
        const selected = String(patch.audioDevice ?? '').trim();
        if (selected && selected !== 'null') settings.audioDevice = selected;
        else delete settings.audioDevice;
      }
      return { ...settings };
    },
  };
}

const noopLogger = { log() {}, warn() {}, error() {} };

test('parseMpvAudioDevices: membaca ID, label, klasifikasi analog/digital, dan melewati duplikat/auto', () => {
  const devices = parseMpvAudioDevices(`${MPV_HELP}
\talsa/plughw:0,0\tDuplikat
\tauto\tAutoselect
\tbukan-device
`);
  assert.deepEqual(
    devices.map((d) => [d.id, d.label, d.analog]),
    [
      ['alsa/plughw:0,3', 'HDMI 0 (HDMI Audio Output)', false],
      ['alsa/plughw:0,0', 'Built-in Audio Analog Stereo', true],
      ['pulse/auto_null', 'Dummy Output', false],
    ],
  );
  assert.deepEqual(parseMpvAudioDevices(''), []);
  assert.deepEqual(parseMpvAudioDevices('List of audio decoders:\n\tauto\tAutoselect'), []);
});

test('parseMpvAudioDevices: format mpv 0.35 dengan header detected dan ID ber-tanda kutip', () => {
  const output = `[W][1] pw.conf | can't load config client.conf
List of detected audio devices:
  'auto' (Autoselect device)
  'alsa' (Default (alsa))
  'alsa/plughw:CARD=S905XP212,DEV=0' (S905X-P212, /Hardware device with all software conversions)
  'alsa/default:CARD=S905XP212' (S905X-P212, /Default Audio Device)
  'alsa/dmix:CARD=S905XP212,DEV=0' (S905X-P212, /Direct sample mixing device)
  'jack' (Default (jack))
  'sdl' (Default (sdl))
`;
  const devices = parseMpvAudioDevices(output);
  assert.deepEqual(
    devices.map((d) => [d.id, d.label, d.analog]),
    [
      [
        'alsa/plughw:CARD=S905XP212,DEV=0',
        'S905X-P212, /Hardware device with all software conversions',
        true,
      ],
      ['alsa/default:CARD=S905XP212', 'S905X-P212, /Default Audio Device', true],
      ['alsa/dmix:CARD=S905XP212,DEV=0', 'S905X-P212, /Direct sample mixing device', true],
    ],
  );
  assert.equal(pickAutoAudioDevice(devices).id, 'alsa/plughw:CARD=S905XP212,DEV=0');
});

test('parseAlsaProcDevices: fallback /proc/asound hanya mengambil playback dan memetakan kartu', () => {
  const cards = ` 0 [S905X-P212     ]: S905X-P212 - S905X-P212\n                      S905X-P212\n`;
  const pcm = `00-00: ALC Analog : ALC Analog : playback 1 : capture 1
00-01: ALC HDMI : ALC HDMI : capture 1
00-02: ALC Digital : ALC Digital : playback 1
`;
  const devices = parseAlsaProcDevices(cards, pcm);
  assert.deepEqual(
    devices.map((d) => [d.id, d.label, d.analog]),
    [
      ['alsa/plughw:0,0', 'ALC Analog', true],
      ['alsa/plughw:0,2', 'ALC Digital', false],
    ],
  );
  assert.deepEqual(parseAlsaProcDevices('', ''), []);
});

test('pickAutoAudioDevice: memilih kandidat analog pertama, fallback ke perangkat pertama', () => {
  const devices = parseMpvAudioDevices(MPV_HELP);
  assert.equal(pickAutoAudioDevice(devices).id, 'alsa/plughw:0,0');
  const onlyDigital = devices.filter((d) => !d.analog);
  assert.equal(pickAutoAudioDevice(onlyDigital).id, 'alsa/plughw:0,3');
  assert.equal(pickAutoAudioDevice([]), null);
});

test('discoverAudioDevices: memakai mpv --audio-device=help lebih dulu', () => {
  const calls = [];
  const result = discoverAudioDevices(
    { mpvPath: '/opt/mpv' },
    {
      spawnSync: (cmd, args, opts) => {
        calls.push({ cmd, args, opts });
        return { status: 0, stdout: MPV_HELP, stderr: '' };
      },
    },
  );
  assert.equal(result.mpvAvailable, true);
  assert.equal(result.devices.length, 3);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['--audio-device=help']);
});

test('discoverAudioDevices: fallback /proc/asound jika mpv tidak menampilkan daftar, dan mpv hilang', () => {
  const files = {
    '/fake/asound/cards': ' 0 [S905X-P212     ]: S905X-P212 - S905X-P212\n',
    '/fake/asound/pcm': '00-00: ALC Analog : ALC Analog : playback 1\n',
  };
  const result = discoverAudioDevices(
    { mpvPath: 'mpv' },
    {
      spawnSync: () => ({ status: 0, stdout: 'List of audio devices:\n', stderr: '' }),
      existsSync: (file) => Object.hasOwn(files, file),
      readFileSync: (file) => files[file],
      procAsoundDir: '/fake/asound',
    },
  );
  assert.equal(result.mpvAvailable, true);
  assert.equal(result.devices.length, 1);
  assert.equal(result.devices[0].id, 'alsa/plughw:0,0');

  const missing = discoverAudioDevices(
    { mpvPath: 'mpv' },
    {
      spawnSync: () => ({ error: { code: 'ENOENT' }, status: null, stdout: '', stderr: '' }),
      existsSync: () => true,
    },
  );
  assert.deepEqual(missing, { mpvAvailable: false, devices: [] });
});

test('createAudioManager: AUDIO_DEVICE=null menonaktifkan output server', () => {
  let discoverCalls = 0;
  const manager = createAudioManager({
    config: { audioDevice: 'null' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => {
      discoverCalls += 1;
      return { mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) };
    },
    hasAlsaAccess: () => true,
  });
  const state = manager.getState();
  assert.equal(discoverCalls, 0);
  assert.equal(state.enabled, false);
  assert.equal(state.available, false);
  assert.equal(state.selection, 'null');
  assert.equal(state.effectiveDevice, 'null');
  assert.deepEqual(manager.capabilities(), {
    serverAudioEnabled: false,
    serverAudioAvailable: false,
    stbAvailable: false,
    audioDevice: 'null',
    audioDeviceSelection: 'null',
    audioDevices: [],
    audioDeviceError: null,
  });
  assert.throws(() => manager.select('auto'), /dinonaktifkan/);
});

test('createAudioManager: mode auto memilih analog pertama dan mengabaikan HDMI', () => {
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) }),
    hasAlsaAccess: () => true,
  });
  const state = manager.getState();
  assert.equal(state.enabled, true);
  assert.equal(state.available, true);
  assert.equal(state.selection, 'auto');
  assert.equal(state.effectiveDevice, 'alsa/plughw:0,0');
  assert.equal(state.autoDevice, 'alsa/plughw:0,0');
  assert.equal(state.devices.length, 3);
  const caps = manager.capabilities();
  assert.equal(caps.serverAudioAvailable, true);
  assert.equal(caps.stbAvailable, true);
  assert.equal(caps.audioDevice, 'alsa/plughw:0,0');
  assert.equal(caps.audioDeviceSelection, 'auto');
  assert.equal(caps.audioDeviceError, null);
});

test('createAudioManager: pilihan perangkat disimpan ke store, dipakai ulang, dan auto bisa dipilih kembali', () => {
  const store = makeStore();
  const discover = () => ({ mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) });
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store,
    logger: noopLogger,
    discover,
    hasAlsaAccess: () => true,
  });

  const result = manager.select('alsa/plughw:0,3');
  assert.equal(result.previous.effectiveDevice, 'alsa/plughw:0,0');
  assert.equal(result.state.selection, 'alsa/plughw:0,3');
  assert.equal(result.state.effectiveDevice, 'alsa/plughw:0,3');
  assert.equal(store.getSettings().audioDevice, 'alsa/plughw:0,3');

  // Manager baru dengan store yang sama harus memakai pilihan tersimpan.
  const manager2 = createAudioManager({
    config: { audioDevice: 'auto' },
    store,
    logger: noopLogger,
    discover,
    hasAlsaAccess: () => true,
  });
  assert.equal(manager2.getState().selection, 'alsa/plughw:0,3');
  assert.equal(manager2.getState().effectiveDevice, 'alsa/plughw:0,3');

  const auto = manager2.select('auto');
  assert.equal(auto.state.selection, 'auto');
  assert.equal(auto.state.effectiveDevice, 'alsa/plughw:0,0');
  assert.equal(store.getSettings().audioDevice, 'auto');
  assert.throws(() => manager2.select('alsa/tidak-ada'), /tidak ditemukan/);
  assert.throws(() => manager2.select('null'), /tidak valid/);
});

test('createAudioManager: perangkat tersimpan yang hilang tidak diam-diam pindah perangkat', () => {
  const store = makeStore({ audioDevice: 'alsa/plughw:9,9' });
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store,
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) }),
    hasAlsaAccess: () => true,
  });
  const state = manager.getState();
  assert.equal(state.available, false);
  assert.equal(state.selection, 'alsa/plughw:9,9');
  assert.equal(state.effectiveDevice, 'null');
  assert.match(state.error, /tersimpan .* tidak ditemukan/);
  assert.equal(state.devices.length, 3);
  // Pengguna tetap bisa memilih perangkat yang tersedia.
  const next = manager.select('alsa/plughw:0,0');
  assert.equal(next.state.available, true);
  assert.equal(store.getSettings().audioDevice, 'alsa/plughw:0,0');
});

test('createAudioManager: akses /dev/snd divalidasi untuk perangkat ALSA', () => {
  const store = makeStore();
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store,
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) }),
    hasAlsaAccess: () => false,
  });
  const state = manager.getState();
  assert.equal(state.enabled, true);
  assert.equal(state.available, false);
  assert.equal(state.effectiveDevice, 'alsa/plughw:0,0');
  assert.match(state.error, /\/dev\/snd tidak ditemukan/);
  assert.throws(() => manager.select('alsa/plughw:0,0'), /\/dev\/snd tidak ditemukan/);
  // Perangkat non-ALSA (mis. pulse) tidak membutuhkan /dev/snd.
  assert.equal(manager.select('pulse/auto_null').state.available, true);
});

test('createAudioManager: mpv tidak ada, tanpa perangkat, dan konfigurasi eksplisit tetap dihormati', () => {
  const noMpv = createAudioManager({
    config: { audioDevice: 'auto' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => ({ mpvAvailable: false, devices: [] }),
    hasAlsaAccess: () => true,
  });
  assert.equal(noMpv.getState().available, false);
  assert.equal(noMpv.getState().effectiveDevice, 'null');
  assert.match(noMpv.getState().error, /mpv tidak ditemukan/);
  assert.throws(() => noMpv.select('auto'), /mpv tidak ditemukan/);

  const noDevices = createAudioManager({
    config: { audioDevice: 'auto' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices: [] }),
    hasAlsaAccess: () => true,
  });
  assert.equal(noDevices.getState().available, false);
  assert.match(noDevices.getState().error, /Tidak ada perangkat audio/);

  const explicit = createAudioManager({
    config: { audioDevice: 'alsa/plughw:0,0' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices: [] }),
    hasAlsaAccess: () => true,
  });
  const state = explicit.getState();
  assert.equal(state.available, true);
  assert.equal(state.effectiveDevice, 'alsa/plughw:0,0');
  assert.equal(state.devices.length, 1);
  assert.equal(state.devices[0].configured, true);
});

test('createAudioManager: refresh mendeteksi perangkat baru dan mengembalikan state sebelumnya', () => {
  let devices = parseMpvAudioDevices(MPV_HELP).filter((d) => d.id === 'alsa/plughw:0,3');
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store: makeStore(),
    logger: noopLogger,
    discover: () => ({ mpvAvailable: true, devices }),
    hasAlsaAccess: () => true,
  });
  assert.equal(manager.getState().effectiveDevice, 'alsa/plughw:0,3');

  devices = parseMpvAudioDevices(MPV_HELP);
  const refreshed = manager.refresh();
  assert.equal(refreshed.previous.effectiveDevice, 'alsa/plughw:0,3');
  assert.equal(refreshed.state.effectiveDevice, 'alsa/plughw:0,0');
  assert.equal(manager.capabilities().audioDevices.length, 3);
});

test('createAudioManager: pulih otomatis setelah cold-start gagal mendeteksi mpv', () => {
  let clock = 1000;
  let calls = 0;
  const manager = createAudioManager({
    config: { audioDevice: 'auto' },
    store: makeStore(),
    logger: noopLogger,
    now: () => clock,
    retryIntervalMs: 5000,
    discover: () => {
      calls += 1;
      if (calls === 1) return { mpvAvailable: false, devices: [] };
      return { mpvAvailable: true, devices: parseMpvAudioDevices(MPV_HELP) };
    },
    hasAlsaAccess: () => true,
  });

  assert.equal(manager.capabilities().serverAudioAvailable, false);
  clock += 1000;
  assert.equal(manager.capabilities().serverAudioAvailable, false);
  assert.equal(calls, 1);

  clock += 5000;
  const caps = manager.capabilities();
  assert.equal(caps.serverAudioAvailable, true);
  assert.equal(caps.audioDevice, 'alsa/plughw:0,0');
  assert.equal(calls, 2);
});

test('MpvOutput: argumen audio-device mengikuti perangkat dan bisa diganti tanpa proses berjalan', async () => {
  const mpv = new MpvOutput({
    config: { audioDevice: 'alsa/plughw:0,0', mpvPath: 'mpv' },
    logger: noopLogger,
  });
  let args = mpv._mpvArgs();
  assert.ok(args.includes('--ao=alsa'));
  assert.ok(args.includes('--audio-device=alsa/plughw:0,0'));

  assert.equal(await mpv.setAudioDevice('alsa/plughw:0,0'), false);
  assert.equal(await mpv.setAudioDevice('alsa/plughw:0,3'), true);
  args = mpv._mpvArgs();
  assert.ok(args.includes('--audio-device=alsa/plughw:0,3'));
  assert.ok(args.includes('--ao=alsa'));

  assert.equal(await mpv.setAudioDevice('pulse/rumah'), true);
  args = mpv._mpvArgs();
  assert.ok(args.includes('--audio-device=pulse/rumah'));
  assert.ok(!args.includes('--ao=alsa')); // driver non-ALSA memakai output default mpv
});

test('loadConfig: AUDIO_DEVICE kanonik, aliases server/STB, default auto, dan FORCE_SERVER_AUDIO', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavazule-config-'));
  try {
    const base = { DATA_DIR: dir, APP_SECRET: 'secret-yang-cukup-panjang-uji' };
    assert.equal(loadConfig({ ...base }, { loadEnvFile: false }).audioDevice, 'auto');
    assert.equal(
      loadConfig({ ...base, AUDIO_DEVICE: 'null' }, { loadEnvFile: false }).audioDevice,
      'null',
    );
    assert.equal(
      loadConfig({ ...base, AUDIO_DEVICE: '', AUDIO_DEVICE_SERVER: 'alsa/plughw:0,0' }, { loadEnvFile: false })
        .audioDevice,
      'alsa/plughw:0,0',
    );
    // Legacy AUDIO_DEVICE_STB tetap dikenali bila AUDIO_DEVICE kosong.
    assert.equal(
      loadConfig({ ...base, AUDIO_DEVICE: '', AUDIO_DEVICE_STB: 'alsa/plughw:0,0' }, { loadEnvFile: false })
        .audioDevice,
      'alsa/plughw:0,0',
    );
    // AUDIO_DEVICE kanonik menang atas alias.
    assert.equal(
      loadConfig(
        { ...base, AUDIO_DEVICE: 'auto', AUDIO_DEVICE_SERVER: 'null', AUDIO_DEVICE_STB: 'alsa/x' },
        { loadEnvFile: false },
      ).audioDevice,
      'auto',
    );
    const forced = loadConfig(
      { ...base, AUDIO_DEVICE: 'auto', FORCE_SERVER_AUDIO: '1' },
      { loadEnvFile: false },
    );
    assert.equal(forced.forceServerAudio, true);
    assert.equal(forced.forceStb, true);
    const legacyForce = loadConfig(
      { ...base, AUDIO_DEVICE: 'auto', FORCE_STB: '1' },
      { loadEnvFile: false },
    );
    assert.equal(legacyForce.forceServerAudio, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
