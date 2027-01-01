// Jembatan antara tombol UI (OutputMenu / banner gesture) dan elemen <audio>
// yang dikelola DeviceAudio. Dipisah agar play() bisa dipanggil langsung di
// dalam gesture klik pengguna (kebijakan autoplay browser).

let controller = null;

export function setDeviceController(next) {
  controller = next;
  return () => {
    if (controller === next) controller = null;
  };
}

/** Panggil sinkron di dalam handler klik "Perangkat ini" untuk memulai audio. */
export function primeDeviceAudio() {
  try {
    return controller?.prime?.();
  } catch {
    return false;
  }
}

/** Dipanggil dari tombol banner "Aktifkan audio" (user gesture). */
export function resumeDeviceAudio() {
  try {
    return controller?.resume?.();
  } catch {
    return false;
  }
}
