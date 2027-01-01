import { sendAction } from '../store/appStore.js';
import { resumeDeviceAudio } from './deviceAudio.js';

/**
 * Toggle play/pause. Saat output aktif adalah "Perangkat ini" dan audio sedang
 * berhenti (bukan di akhir lagu), panggil resumeDeviceAudio() sinkron di dalam
 * gesture klik supaya browser mengizinkan audio.play().
 */
export function togglePlayback(playback, connectionId) {
  if (!playback?.currentTrack) return;
  const selfDevice =
    playback.output?.type === 'device' && playback.output.clientId === connectionId;
  const atEnd =
    playback.duration > 0 && playback.position >= playback.duration - 0.35;
  if (!playback.isPlaying && selfDevice && !atEnd) {
    resumeDeviceAudio();
  }
  sendAction('toggle');
}

export function seekPlayback(position) {
  if (Number.isFinite(position)) sendAction('seek', { position });
}
