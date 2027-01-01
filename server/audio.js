import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const DIGITAL_RE = /\b(hdmi|displayport|display port|spdif|iec958|digital|surround|optical)\b/i;
const ANALOG_RE = /\b(analog|analogue|speaker|speakers|headphone|headphones|line out|line-out|aux|built-in audio)\b/i;

function normalizeId(value) {
  return String(value ?? '').trim();
}

export function makeAudioDevice(id, label, extra = {}) {
  const deviceId = normalizeId(id);
  const deviceLabel = normalizeId(label) || deviceId;
  const haystack = `${deviceId} ${deviceLabel}`;
  const digital = DIGITAL_RE.test(haystack);
  const analog =
    extra.analog !== undefined
      ? Boolean(extra.analog)
      : !digital && (deviceId.startsWith('alsa/') || ANALOG_RE.test(haystack));
  return {
    id: deviceId,
    label: deviceLabel,
    analog,
    ...(extra.configured ? { configured: true } : {}),
  };
}

/**
 * Parse output `mpv --audio-device=help`.
 * Contoh baris:
 *   alsa/plughw:0,0    Built-in Audio Analog Stereo
 *   alsa/plughw:0,3    HDMI 0 (HDMI Audio Output)
 */
export function parseMpvAudioDevices(output) {
  const lines = String(output || '').split(/\r?\n/);
  const devices = [];
  const seen = new Set();
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!inList) {
      if (/^list of (?:detected )?audio devices\s*:/i.test(line)) inList = true;
      continue;
    }
    if (!line) continue;
    if (/^list of /i.test(line)) break;

    // mpv 0.35+ memakai header "List of detected audio devices:" dan ID
    // ber-tanda kutip, mis. 'alsa/plughw:CARD=...,DEV=0' (label).
    const quoted = line.match(/^'([^']+)'(?:\s+\((.*)\))?$/);
    const match = quoted ? [quoted[0], quoted[1], quoted[2] || ''] : line.match(/^(\S+)(?:\s+(.*))?$/);
    if (!match) continue;
    const id = match[1];
    // ID device mpv selalu berformat <driver>/<nama>; lewati "auto" atau pesan log.
    if (!id.includes('/') || id === 'auto' || seen.has(id)) continue;
    seen.add(id);
    const label = (match[2] || id).trim() || id;
    devices.push(makeAudioDevice(id, label));
  }

  return devices;
}

/**
 * Fallback discovery dari /proc/asound jika mpv tidak menampilkan daftar perangkat
 * (mis. format output berbeda atau ALSA belum terdeteksi oleh mpv).
 */
export function parseAlsaProcDevices(cardsText = '', pcmText = '') {
  const cards = new Map();
  for (const rawLine of String(cardsText || '').split(/\r?\n/)) {
    const match = rawLine.match(/^\s*(\d+)\s+\[([^\]]+)\]:\s*(.*)$/);
    if (!match) continue;
    cards.set(String(Number(match[1])), normalizeId(match[2]));
  }

  const devices = [];
  const seen = new Set();
  for (const rawLine of String(pcmText || '').split(/\r?\n/)) {
    const match = rawLine.match(/^(\d+)-(\d+):\s*(.*)$/);
    if (!match) continue;
    const card = String(Number(match[1]));
    const dev = String(Number(match[2]));
    const parts = match[3].split(/\s+:\s+/);
    if (!parts.some((part) => /^playback\b/i.test(part))) continue;
    const id = `alsa/plughw:${card},${dev}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const pcmLabel = normalizeId(parts[0]);
    const cardName = cards.get(card) || '';
    const label = pcmLabel || cardName || id;
    devices.push(makeAudioDevice(id, label));
  }

  return devices;
}

/**
 * Deteksi perangkat audio server. Utamakan daftar dari mpv, lalu fallback ke
 * /proc/asound. Hasilnya sinkron agar mudah dipakai saat startup dan API.
 */
export function discoverAudioDevices(config, deps = {}) {
  const spawnSyncFn = deps.spawnSync || spawnSync;
  const existsSync = deps.existsSync || fs.existsSync;
  const readFileSync = deps.readFileSync || ((file) => fs.readFileSync(file, 'utf8'));
  const mpvPath = config?.mpvPath || 'mpv';

  let mpvAvailable = false;
  let output = '';
  try {
    const result = spawnSyncFn(mpvPath, ['--audio-device=help'], {
      encoding: 'utf8',
      // Beri ruang untuk cold-start STB yang sedang berat saat boot.
      timeout: deps.timeoutMs || 10000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result) {
      output = `${result.stdout || ''}\n${result.stderr || ''}`;
      if (!result.error && result.status === 0) {
        mpvAvailable = true;
      } else if (result.error?.code !== 'ENOENT') {
        // Timeout/exit non-zero: pastikan binary memang bisa dijalankan.
        const version = spawnSyncFn(mpvPath, ['--version'], {
          timeout: deps.versionTimeoutMs || 5000,
          stdio: 'ignore',
        });
        mpvAvailable = Boolean(version && !version.error && version.status === 0);
      }
    }
  } catch {
    mpvAvailable = false;
  }

  if (!mpvAvailable) return { mpvAvailable: false, devices: [] };

  let devices = parseMpvAudioDevices(output);
  if (!devices.length) {
    const procDir = deps.procAsoundDir || '/proc/asound';
    const cardsFile = `${procDir}/cards`;
    const pcmFile = `${procDir}/pcm`;
    try {
      if (existsSync(pcmFile)) {
        const cardsText = existsSync(cardsFile) ? readFileSync(cardsFile) : '';
        const pcmText = readFileSync(pcmFile);
        devices = parseAlsaProcDevices(cardsText, pcmText);
      }
    } catch {
      devices = [];
    }
  }

  return { mpvAvailable: true, devices };
}

/** Pilih kandidat analog pertama; jika tidak ada, perangkat pertama. */
export function pickAutoAudioDevice(devices = []) {
  if (!Array.isArray(devices) || !devices.length) return null;
  return devices.find((device) => device && device.analog) || devices[0] || null;
}

function defaultHasAlsaAccess(config) {
  if (config?.forceServerAudio || config?.forceStb) return true;
  try {
    return fs.existsSync('/dev/snd');
  } catch {
    return false;
  }
}

function normalizeDevices(rawDevices) {
  const devices = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawDevices) ? rawDevices : []) {
    if (!raw) continue;
    const id = normalizeId(typeof raw === 'string' ? raw : raw.id);
    if (!id || id === 'auto' || id === 'null' || seen.has(id)) continue;
    seen.add(id);
    devices.push(makeAudioDevice(id, typeof raw === 'string' ? id : raw.label, raw));
  }
  return devices;
}

function cloneState(state) {
  return {
    ...state,
    devices: state.devices.map((d) => ({ ...d })),
  };
}

function publicCapabilities(state) {
  return {
    serverAudioEnabled: state.enabled,
    serverAudioAvailable: state.available,
    // Alias lama untuk kompatibilitas klien/healthcheck sebelumnya.
    stbAvailable: state.available,
    audioDevice: state.effectiveDevice,
    audioDeviceSelection: state.selection,
    audioDevices: state.devices.map((d) => ({ ...d })),
    audioDeviceError: state.error,
  };
}

/**
 * Adapter statis untuk pengujian lama / pemakaian yang hanya memasok mpv.
 * Tidak melakukan discovery dan tidak mengizinkan ganti perangkat.
 */
export function createStaticAudioAdapter({ config, available = false } = {}) {
  const device = normalizeId(config?.audioDevice) || 'null';
  const state = {
    enabled: Boolean(available),
    available: Boolean(available),
    mpvAvailable: Boolean(available),
    selection: device,
    effectiveDevice: available ? device : 'null',
    autoDevice: null,
    devices: [],
    error: null,
  };
  return {
    getState: () => cloneState(state),
    capabilities: () => publicCapabilities(state),
    refresh: () => ({ state: cloneState(state), previous: cloneState(state) }),
    select() {
      throw new Error('Pengaturan perangkat audio tidak tersedia pada mode ini.');
    },
  };
}

/**
 * Mengelola output audio server: discovery, pilihan perangkat (auto/eksplisit),
 * validasi akses ALSA, dan persistensi pilihan ke settings.json.
 */
export function createAudioManager({
  config,
  store,
  logger = console,
  discover = (cfg) => discoverAudioDevices(cfg),
  hasAlsaAccess = () => defaultHasAlsaAccess(config),
  now = Date.now,
  retryIntervalMs = 5000,
} = {}) {
  const envDevice = normalizeId(config?.audioDevice) || 'null';
  const enabled = envDevice !== 'null';

  function readSavedSelection() {
    let saved;
    try {
      saved = store?.getSettings?.()?.audioDevice;
    } catch {
      saved = undefined;
    }
    const value = normalizeId(saved);
    return value && value !== 'null' ? value : '';
  }

  function runDiscovery() {
    try {
      return discover(config) || { mpvAvailable: false, devices: [] };
    } catch (err) {
      logger.warn?.(`[audio] gagal mendeteksi perangkat audio: ${err.message}`);
      return { mpvAvailable: false, devices: [] };
    }
  }

  function buildState(discovery) {
    if (!enabled) {
      return {
        enabled: false,
        available: false,
        mpvAvailable: false,
        selection: 'null',
        effectiveDevice: 'null',
        autoDevice: null,
        devices: [],
        error: null,
      };
    }

    const mpvAvailable = Boolean(discovery?.mpvAvailable);
    let devices = normalizeDevices(discovery?.devices);
    const saved = readSavedSelection();
    const selection = saved || envDevice || 'auto';

    if (!mpvAvailable) {
      return {
        enabled: true,
        available: false,
        mpvAvailable: false,
        selection,
        effectiveDevice: 'null',
        autoDevice: null,
        devices: [],
        error: 'mpv tidak ditemukan di server. Pasang mpv atau atur MPV_PATH.',
      };
    }

    // Perangkat eksplisit dari konfigurasi tetap dihormati meskipun tidak
    // tercantum di output discovery (mis. path khusus / FORCE_SERVER_AUDIO).
    if (envDevice !== 'auto' && envDevice !== 'null' && !devices.some((d) => d.id === envDevice)) {
      devices = [...devices, makeAudioDevice(envDevice, envDevice, { configured: true })];
    }

    // Pilihan tersimpan yang perangkatnya sudah hilang tidak boleh diam-diam
    // pindah ke speaker lain; tampilkan error dan biarkan pengguna memilih ulang.
    if (saved && saved !== 'auto' && !devices.some((d) => d.id === saved)) {
      return {
        enabled: true,
        available: false,
        mpvAvailable: true,
        selection: saved,
        effectiveDevice: 'null',
        autoDevice: pickAutoAudioDevice(devices)?.id || null,
        devices,
        error: `Perangkat audio tersimpan "${saved}" tidak ditemukan di server. Pilih perangkat lain di Pengaturan.`,
      };
    }

    let effectiveDevice = null;
    if (selection === 'auto') {
      effectiveDevice = pickAutoAudioDevice(devices)?.id || null;
    } else {
      effectiveDevice = selection;
    }

    if (!effectiveDevice) {
      return {
        enabled: true,
        available: false,
        mpvAvailable: true,
        selection,
        effectiveDevice: 'null',
        autoDevice: null,
        devices,
        error: 'Tidak ada perangkat audio yang terdeteksi di server.',
      };
    }

    if (effectiveDevice.startsWith('alsa/') && !hasAlsaAccess()) {
      return {
        enabled: true,
        available: false,
        mpvAvailable: true,
        selection,
        effectiveDevice,
        autoDevice: pickAutoAudioDevice(devices)?.id || null,
        devices,
        error:
          'Perangkat audio ALSA tidak dapat diakses: /dev/snd tidak ditemukan. Di Docker, mount /dev/snd dan sesuaikan AUDIO_GID (docker-compose.stb.yml).',
      };
    }

    return {
      enabled: true,
      available: true,
      mpvAvailable: true,
      selection,
      effectiveDevice,
      autoDevice: pickAutoAudioDevice(devices)?.id || null,
      devices,
      error: null,
    };
  }

  let lastDiscoveryAt = now();
  let state = buildState(enabled ? runDiscovery() : { mpvAvailable: false, devices: [] });

  /**
   * Deteksi ulang otomatis bila startup dingin membuat mpv sempat timeout atau
   * perangkat belum muncul. Dibatasi cooldown agar tidak memicu spawn berulang
   * ketika mpv memang tidak terpasang.
   */
  function maybeRecover() {
    if (!enabled || state.available) return;
    const noMpv = !state.mpvAvailable;
    const noDevices = state.mpvAvailable && state.devices.length === 0;
    if (!noMpv && !noDevices) return;
    if (now() - lastDiscoveryAt < retryIntervalMs) return;
    lastDiscoveryAt = now();
    const previous = state;
    const next = buildState(runDiscovery());
    state = next;
    if (!previous.available && next.available) {
      logger.log?.(`[audio] Speaker Server pulih otomatis (${next.effectiveDevice}).`);
    }
  }

  function getState() {
    maybeRecover();
    return cloneState(state);
  }

  function capabilities() {
    maybeRecover();
    return publicCapabilities(state);
  }

  function refresh() {
    const previous = cloneState(state);
    lastDiscoveryAt = now();
    state = buildState(enabled ? runDiscovery() : { mpvAvailable: false, devices: [] });
    return { state: cloneState(state), previous };
  }

  function select(rawSelection) {
    const requested = normalizeId(rawSelection);
    if (!enabled) {
      throw new Error(
        'Output Speaker Server dinonaktifkan (AUDIO_DEVICE=null). Atur AUDIO_DEVICE=auto atau nama perangkat untuk mengaktifkannya.',
      );
    }
    if (!requested || requested === 'null') {
      throw new Error('Pilihan perangkat audio tidak valid.');
    }

    const discovery = runDiscovery();
    const current = buildState(discovery);
    if (!current.mpvAvailable) {
      throw new Error(current.error || 'mpv tidak tersedia di server.');
    }

    let candidate;
    if (requested === 'auto') {
      candidate = pickAutoAudioDevice(current.devices);
      if (!candidate) throw new Error('Tidak ada perangkat audio yang terdeteksi di server.');
    } else {
      candidate = current.devices.find((d) => d.id === requested);
      if (!candidate) throw new Error('Perangkat audio tidak ditemukan di server.');
    }

    if (candidate.id.startsWith('alsa/') && !hasAlsaAccess()) {
      throw new Error(
        'Perangkat audio ALSA tidak dapat diakses: /dev/snd tidak ditemukan. Di Docker, mount /dev/snd dan sesuaikan AUDIO_GID.',
      );
    }

    const previous = getState();
    store?.updateSettings?.({ audioDevice: requested });
    state = buildState(discovery);
    if (!state.available) {
      // Mis. perangkat menghilang tepat setelah validasi; kembalikan error yang jelas.
      throw new Error(state.error || 'Perangkat audio tidak dapat digunakan.');
    }
    logger.log?.(`[audio] Perangkat audio server dipilih: ${requested}`);
    return { state: getState(), previous };
  }

  return {
    enabled,
    getState,
    capabilities,
    refresh,
    select,
  };
}
