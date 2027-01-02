import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  CACHE_VERSION,
  computeGainDb,
  parseLoudnormJson,
  createLoudnessService,
} from '../server/loudness.js';
import { loadConfig } from '../server/config.js';

const silentLogger = { log() {}, warn() {}, error() {} };

const LOUDNORM_STDERR = `[Parsed_loudnorm_0 @ 0x1]
{
	"input_i" : "-20.00",
	"input_tp" : "-6.00",
	"input_lra" : "5.00",
	"input_thresh" : "-30.00",
	"output_i" : "-16.00",
	"output_tp" : "-2.00",
	"normalization_type" : "linear",
	"target_offset" : "0.00"
}
[out#0/null] video:0KiB audio:1KiB
`;

function makeFakeSpawn({ stderr = LOUDNORM_STDERR, code = 0, signal = null, spawnError = null } = {}) {
  const calls = [];
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout = new EventEmitter();
    child.killed = [];
    child.kill = (sig) => {
      child.killed.push(sig);
      return true;
    };
    calls.push({ cmd, args, opts, child });
    queueMicrotask(() => {
      if (spawnError) {
        child.emit('error', spawnError);
        return;
      }
      const output = typeof stderr === 'function' ? stderr(cmd, args) : stderr;
      if (output) child.stderr.emit('data', Buffer.from(output));
      child.emit('close', code, signal);
    });
    return child;
  };
  return { spawnFn, calls };
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavazule-loudness-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('computeGainDb: booster ke target, batasi peak, batasi boost, dan atenuasi lagu keras', () => {
  assert.equal(
    computeGainDb({ inputLufs: -20, inputTruePeak: -6, targetLufs: -16, targetPeakDb: -1.5 }),
    4,
  );
  // Peak lebih membatasi daripada loudness: target -16, input TP -2.5 → max +1 dB.
  assert.equal(
    computeGainDb({ inputLufs: -24, inputTruePeak: -2.5, targetLufs: -16, targetPeakDb: -1.5 }),
    1,
  );
  // Boost dibatasi 12 dB.
  assert.equal(
    computeGainDb({
      inputLufs: -32,
      inputTruePeak: -20,
      targetLufs: -16,
      targetPeakDb: -1.5,
      maxBoostDb: 12,
    }),
    12,
  );
  // Lagu keras perlu atenuasi.
  assert.equal(
    computeGainDb({ inputLufs: -8, inputTruePeak: -0.5, targetLufs: -16, targetPeakDb: -1.5 }),
    -8,
  );
  // Sudah sesuai target.
  assert.equal(
    computeGainDb({ inputLufs: -16, inputTruePeak: -8, targetLufs: -16, targetPeakDb: -1.5 }),
    0,
  );
  assert.equal(computeGainDb({ inputLufs: 'x', inputTruePeak: -2 }), null);
  assert.equal(computeGainDb({ inputLufs: -20, inputTruePeak: null }), null);
});

test('parseLoudnormJson: mengambil blok JSON terakhir yang valid dari stderr', () => {
  const parsed = parseLoudnormJson(
    `noise\n{"input_i":"-99.0","input_tp":"-99.0"}\n${LOUDNORM_STDERR}\n{"input_i":"rusak"}`,
  );
  assert.deepEqual(parsed, { inputLufs: -20, inputTruePeak: -6, inputLra: 5 });
  assert.equal(parseLoudnormJson('tidak ada json'), null);
  assert.equal(parseLoudnormJson('{"input_i":"-inf","input_tp":"-inf"}'), null);
});

test('createLoudnessService: analisis, dedupe in-flight, cache memori dan persisten', async (t) => {
  const dataDir = makeTempDir(t);
  const fake = makeFakeSpawn();
  const config = {
    dataDir,
    ffmpegPath: 'ffmpeg-uji',
    loudnessTargetLufs: -16,
    loudnessTargetPeakDb: -1.5,
  };
  const service = createLoudnessService({ config, logger: silentLogger, spawnFn: fake.spawnFn });
  t.after(() => service.shutdown());

  const url = 'http://127.0.0.1:8787/api/stream/vidA?key=rahasia';
  const [entry, concurrent] = await Promise.all([
    service.analyze('vidA', url),
    service.analyze('vidA', url),
  ]);
  assert.equal(entry.gainDb, 4);
  assert.equal(entry.inputLufs, -20);
  assert.equal(entry.inputTruePeak, -6);
  assert.deepEqual(concurrent, entry);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].cmd, 'ffmpeg-uji');
  assert.deepEqual(fake.calls[0].opts, { stdio: ['ignore', 'ignore', 'pipe'] });
  assert.ok(fake.calls[0].args.includes(url));
  assert.ok(fake.calls[0].args.includes('loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json'));

  assert.equal(service.getGainDb('vidA'), 4);
  assert.equal(service.getEntry('vidA').gainDb, 4);
  assert.deepEqual(service.stats(), {
    cached: 1,
    inFlight: 0,
    targetLufs: -16,
    targetPeakDb: -1.5,
  });

  const cacheFile = path.join(dataDir, 'loudness.json');
  assert.equal(service.cacheFile, cacheFile);
  const persisted = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.equal(persisted.version, CACHE_VERSION);
  assert.equal(persisted.targetLufs, -16);
  assert.equal(persisted.targetPeakDb, -1.5);
  assert.equal(persisted.entries.vidA.gainDb, 4);

  // Instance baru membaca cache dan tidak memanggil FFmpeg lagi.
  const service2 = createLoudnessService({ config, logger: silentLogger, spawnFn: fake.spawnFn });
  t.after(() => service2.shutdown());
  assert.equal(service2.getGainDb('vidA'), 4);
  const cached = await service2.analyze('vidA', url);
  assert.equal(cached.gainDb, 4);
  assert.equal(fake.calls.length, 1);
});

test('createLoudnessService: target berubah menginvalidasi cache lama', async (t) => {
  const dataDir = makeTempDir(t);
  const config = { dataDir, loudnessTargetLufs: -16, loudnessTargetPeakDb: -1.5 };
  const first = createLoudnessService({
    config,
    logger: silentLogger,
    spawnFn: makeFakeSpawn().spawnFn,
  });
  t.after(() => first.shutdown());
  await first.analyze('vidA', 'http://127.0.0.1:8787/api/stream/vidA?key=x');

  const changedFake = makeFakeSpawn();
  const changed = createLoudnessService({
    config: { ...config, loudnessTargetLufs: -14 },
    logger: silentLogger,
    spawnFn: changedFake.spawnFn,
  });
  t.after(() => changed.shutdown());
  assert.equal(changed.getEntry('vidA'), null);
  const entry = await changed.analyze('vidA', 'http://127.0.0.1:8787/api/stream/vidA?key=x');
  // Loudness gain = +6 dB, tetapi peak gain = -1.5 - (-6) = +4.5 dB.
  assert.equal(entry.gainDb, 4.5);
  assert.equal(changedFake.calls.length, 1);
});

test('loadConfig: normalisasi loudness aktif default dan dapat dikonfigurasi lewat env', (t) => {
  const dataDir = makeTempDir(t);
  const base = { DATA_DIR: dataDir, APP_SECRET: 'secret-yang-cukup-panjang-uji' };
  const defaults = loadConfig({ ...base }, { loadEnvFile: false });
  assert.equal(defaults.loudnessEnabled, true);
  assert.equal(defaults.loudnessTargetLufs, -16);
  assert.equal(defaults.loudnessTargetPeakDb, -1.5);
  assert.equal(defaults.ffmpegPath, 'ffmpeg');

  const custom = loadConfig(
    {
      ...base,
      LOUDNESS_NORMALIZATION: '0',
      LOUDNESS_TARGET_LUFS: '-14.5',
      LOUDNESS_TARGET_PEAK_DB: '-2',
      FFMPEG_PATH: '/opt/ffmpeg',
    },
    { loadEnvFile: false },
  );
  assert.equal(custom.loudnessEnabled, false);
  assert.equal(custom.loudnessTargetLufs, -14.5);
  assert.equal(custom.loudnessTargetPeakDb, -2);
  assert.equal(custom.ffmpegPath, '/opt/ffmpeg');

  const invalid = loadConfig(
    { ...base, LOUDNESS_TARGET_LUFS: 'bukan-angka', LOUDNESS_TARGET_PEAK_DB: '' },
    { loadEnvFile: false },
  );
  assert.equal(invalid.loudnessTargetLufs, -16);
  assert.equal(invalid.loudnessTargetPeakDb, -1.5);
});

test('createLoudnessService: kegagalan FFmpeg ditolak dan tidak masuk cache', async (t) => {
  const dataDir = makeTempDir(t);
  const config = { dataDir };
  const badOutput = makeFakeSpawn({ stderr: 'tanpa json loudnorm', code: 0 });
  const service = createLoudnessService({
    config,
    logger: silentLogger,
    spawnFn: badOutput.spawnFn,
  });
  t.after(() => service.shutdown());

  await assert.rejects(
    service.analyze('vidGagal', 'http://127.0.0.1:8787/api/stream/vidGagal?key=x'),
    /loudnorm FFmpeg tidak ditemukan/,
  );
  assert.equal(service.getEntry('vidGagal'), null);
  assert.equal(fs.existsSync(path.join(dataDir, 'loudness.json')), false);

  const exitError = makeFakeSpawn({ stderr: '', code: 1, signal: 'SIGTERM' });
  const service2 = createLoudnessService({
    config: { dataDir: makeTempDir(t) },
    logger: silentLogger,
    spawnFn: exitError.spawnFn,
  });
  t.after(() => service2.shutdown());
  await assert.rejects(
    service2.analyze('vidGagal2', 'http://127.0.0.1:8787/api/stream/vidGagal2?key=x'),
    /kode 1/,
  );
});
