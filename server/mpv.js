import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeGainDb(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(12, Math.max(-30, n)) * 100) / 100;
}

export function detectMpv(config) {
  try {
    const r = spawnSync(config.mpvPath || 'mpv', ['--version'], {
      timeout: 2500,
      stdio: 'ignore',
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

/**
 * Output "Speaker Server" memakai mpv (ALSA langsung tanpa PulseAudio/PipeWire
 * bila device berawalan `alsa/`). Audio diambil lewat stream proxy internal.
 * Nama lama isStbAvailable dipertahankan sebagai alias kompatibilitas.
 */
export function isServerAudioAvailable(config) {
  if (!config || !config.audioDevice || config.audioDevice === 'null') return false;
  const hasMpv = detectMpv(config);
  if (!hasMpv) return false;
  const device = String(config.audioDevice);
  if (device.startsWith('alsa/')) {
    if (config.forceServerAudio || config.forceStb) return true;
    try {
      return fs.existsSync('/dev/snd');
    } catch {
      return false;
    }
  }
  return true;
}

export const isStbAvailable = isServerAudioAvailable;

export class MpvOutput extends EventEmitter {
  constructor({ config, logger = console }) {
    super();
    this.config = config;
    this.logger = logger;
    this.proc = null;
    this.socket = null;
    this.socketPath = path.join(os.tmpdir(), `lavazule-music-mpv-${process.pid}.sock`);
    this.buffer = '';
    this.connected = false;
    this.starting = null;
    this.shuttingDown = false;
    this.position = 0;
    this.duration = 0;
    this.paused = true;
    this.idle = true;
    this.volume = 70;
    this.gainDb = 0;
    this.lastStderr = '';
    this.device = config?.audioDevice || 'null';
  }

  _mpvArgs() {
    const device = this.device || 'null';
    const args = [
      '--no-video',
      '--no-terminal',
      '--really-quiet',
      '--idle=yes',
      '--audio-display=no',
      '--force-window=no',
      '--no-input-default-bindings',
      '--gapless-audio=no',
      '--cache=yes',
      '--cache-secs=20',
      '--demuxer-max-bytes=16MiB',
      '--input-ipc-server=' + this.socketPath,
      `--volume=${Math.round(this.volume)}`,
    ];
    if (device === 'null') {
      args.push('--ao=null');
    } else if (device.startsWith('alsa/')) {
      args.push('--ao=alsa', `--audio-device=${device}`);
    } else {
      args.push(`--audio-device=${device}`);
    }
    return args;
  }

  async ensureStarted() {
    if (this.socket && this.connected && this.proc && this.proc.exitCode === null) return;
    if (this.starting) return this.starting;
    this.starting = this._start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async _start() {
    this.shuttingDown = false;
    try {
      fs.rmSync(this.socketPath, { force: true });
    } catch {
      // abaikan
    }
    let proc;
    try {
      proc = spawn(this.config.mpvPath || 'mpv', this._mpvArgs(), {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (err) {
      throw new Error(`Gagal menjalankan mpv: ${err.message}`);
    }
    this.proc = proc;
    this.lastStderr = '';
    let spawnError = null;
    proc.on('error', (err) => {
      spawnError = err;
      this.logger.error?.(`[mpv] process error: ${err.message}`);
    });
    proc.stderr?.on('data', (d) => {
      if (this.lastStderr.length < 4000) this.lastStderr += d.toString();
    });
    proc.on('exit', (code, signal) => {
      if (this.proc === proc) {
        this.proc = null;
        this.connected = false;
        this.socket = null;
        this.idle = true;
        try {
          fs.rmSync(this.socketPath, { force: true });
        } catch {
          // abaikan
        }
      }
      if (!this.shuttingDown && (code !== 0 || signal)) {
        const tail = this.lastStderr.trim().split('\n').filter(Boolean).slice(-2).join(' | ');
        this.emit(
          'mpvError',
          `Proses mpv berhenti (${signal || `exit ${code}`})${tail ? `: ${tail}` : ''}`,
        );
      }
    });

    // Tunggu socket IPC siap
    let socket = null;
    let lastErr = null;
    for (let i = 0; i < 60; i += 1) {
      if (spawnError) break;
      if (proc.exitCode !== null) break;
      try {
        socket = await this._connectSocket();
        break;
      } catch (err) {
        lastErr = err;
        await sleep(100);
      }
    }
    if (!socket) {
      const detail =
        spawnError?.code === 'ENOENT'
          ? 'mpv tidak ditemukan. Install mpv atau atur MPV_PATH.'
          : lastErr?.message || this.lastStderr.trim().split('\n').pop() || 'socket IPC tidak siap';
      try {
        proc.kill('SIGKILL');
      } catch {
        // abaikan
      }
      this.proc = null;
      throw new Error(`Gagal memulai mpv: ${detail}`);
    }
    this.socket = socket;
    this.connected = true;
    this.buffer = '';
    this.position = 0;
    this.duration = 0;
    this.idle = true;
    this.paused = true;

    socket.setEncoding('utf8');
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => {
      if (!this.shuttingDown) this.logger.warn?.(`[mpv] socket error: ${err.message}`);
    });
    socket.on('close', () => {
      this.connected = false;
      if (this.socket === socket) this.socket = null;
    });

    // Observasi properti yang dibutuhkan
    this._write({ command: ['observe_property', 1, 'time-pos'] });
    this._write({ command: ['observe_property', 2, 'duration'] });
    this._write({ command: ['observe_property', 3, 'pause'] });
    this._write({ command: ['observe_property', 4, 'idle-active'] });
  }

  _connectSocket() {
    return new Promise((resolve, reject) => {
      const s = net.createConnection(this.socketPath);
      const timer = setTimeout(() => {
        s.destroy();
        reject(new Error('timeout koneksi IPC mpv'));
      }, 1000);
      s.once('connect', () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once('error', (err) => {
        clearTimeout(timer);
        s.destroy();
        reject(err);
      });
    });
  }

  _write(obj) {
    if (!this.socket || !this.connected) return false;
    try {
      this.socket.write(`${JSON.stringify(obj)}\n`);
      return true;
    } catch (err) {
      this.logger.warn?.(`[mpv] gagal menulis IPC: ${err.message}`);
      return false;
    }
  }

  _onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      this._handleMessage(msg);
    }
  }

  _handleMessage(msg) {
    const { event, name, data } = msg || {};
    if (event === 'property-change') {
      if (name === 'time-pos' && typeof data === 'number' && Number.isFinite(data)) {
        this.position = Math.max(0, data);
      } else if (name === 'duration' && typeof data === 'number' && Number.isFinite(data)) {
        this.duration = Math.max(0, data);
      } else if (name === 'pause' && typeof data === 'boolean') {
        this.paused = data;
      } else if (name === 'idle-active' && typeof data === 'boolean') {
        this.idle = data;
        if (data) {
          this.position = 0;
          this.duration = 0;
        }
      }
      return;
    }
    if (event === 'file-loaded') {
      this.idle = false;
      this.emit('fileLoaded');
      return;
    }
    if (event === 'end-file') {
      if (msg.reason === 'eof') {
        this.emit('ended');
      } else if (msg.reason === 'error') {
        const detail = msg.error || msg.file_error || 'kesalahan pemutaran';
        this.emit('mpvError', `mpv gagal memutar audio (${detail})`);
      }
      return;
    }
    if (event === 'playback-restart') {
      this.emit('playing');
    }
  }

  _gainFilter(gainDb = this.gainDb) {
    const gain = normalizeGainDb(gainDb);
    if (Math.abs(gain) < 0.01) return '';
    return `lavfi=[volume=${gain.toFixed(2)}dB]`;
  }

  setAudioGain(gainDb) {
    const next = normalizeGainDb(gainDb);
    if (typeof gainDb === 'undefined' || gainDb === null) return false;
    if (Math.abs(next - this.gainDb) < 0.005) return false;
    this.gainDb = next;
    return this._write({ command: ['set_property', 'af', this._gainFilter(next)] });
  }

  async load(url, { paused = false, startPosition = 0, volume, gainDb = 0 } = {}) {
    await this.ensureStarted();
    this.position = Math.max(0, Number(startPosition) || 0);
    this.duration = 0;
    this.idle = false;
    this.paused = Boolean(paused);
    this.gainDb = normalizeGainDb(gainDb);
    if (volume !== undefined) this.volume = Math.round(volume);
    this._write({ command: ['set_property', 'volume', Math.round(this.volume)] });
    this._write({ command: ['set_property', 'af', this._gainFilter()] });
    this._write({ command: ['set_property', 'pause', Boolean(paused)] });
    const ok = this._write({ command: ['loadfile', url, 'replace'] });
    if (!ok) throw new Error('Koneksi IPC mpv terputus');
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    return this._write({ command: ['set_property', 'pause', Boolean(paused)] });
  }

  seek(seconds) {
    const pos = Math.max(0, Number(seconds) || 0);
    this.position = pos;
    return this._write({ command: ['seek', pos, 'absolute'] });
  }

  setVolume(volume) {
    const v = Math.min(100, Math.max(0, Math.round(Number(volume) || 0)));
    this.volume = v;
    return this._write({ command: ['set_property', 'volume', v] });
  }

  stop() {
    this.idle = true;
    this.position = 0;
    this.duration = 0;
    return this._write({ command: ['stop'] });
  }

  getPosition() {
    return this.position;
  }

  getDuration() {
    return this.duration;
  }

  isIdle() {
    return this.idle;
  }

  _waitForExit(proc, timeoutMs) {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer = null;
      const done = (exited) => {
        if (timer) clearTimeout(timer);
        proc.off('exit', onExit);
        resolve(exited);
      };
      const onExit = () => done(true);
      timer = setTimeout(() => done(false), timeoutMs);
      proc.once('exit', onExit);
    });
  }

  /**
   * Hentikan proses mpv yang sedang berjalan tanpa memicu event error.
   * Dipakai saat shutdown dan saat berpindah perangkat audio.
   */
  async _terminateProcess() {
    this.shuttingDown = true;
    if (this.starting) {
      try {
        await this.starting;
      } catch {
        // abaikan; proses mungkin gagal start
      }
    }
    const proc = this.proc;
    try {
      this._write({ command: ['quit'] });
    } catch {
      // abaikan
    }
    try {
      this.socket?.end();
    } catch {
      // abaikan
    }
    if (proc && proc.exitCode === null) {
      const exited = await this._waitForExit(proc, 400);
      if (!exited && proc.exitCode === null) {
        try {
          proc.kill('SIGTERM');
        } catch {
          // abaikan
        }
        const terminated = await this._waitForExit(proc, 500);
        if (!terminated && proc.exitCode === null) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // abaikan
          }
          await this._waitForExit(proc, 250);
        }
      }
    }
    if (this.proc === proc) {
      this.proc = null;
      this.socket = null;
      this.connected = false;
      this.idle = true;
      try {
        fs.rmSync(this.socketPath, { force: true });
      } catch {
        // abaikan
      }
    }
  }

  /**
   * Ganti perangkat audio. Jika mpv sedang berjalan, proses dihentikan dan
   * proses baru dengan `--audio-device` baru akan dibuat pada load berikutnya.
   * @returns {Promise<boolean>} true bila perangkat berubah.
   */
  async setAudioDevice(device) {
    const next = String(device ?? '').trim() || 'null';
    if (this.device === next) return false;
    this.device = next;
    await this._terminateProcess();
    return true;
  }

  async shutdown() {
    await this._terminateProcess();
  }
}
