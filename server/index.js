import { loadConfig } from './config.js';
import { createApplication } from './app.js';

const config = loadConfig(process.env);

const application = createApplication({ config });

application
  .listen(config.port, config.host)
  .then(() => {
    console.log(`[lavazule-music] v${config.version} mendengarkan di http://${config.host}:${config.port}`);
    const audio = application.components.playback.capabilities();
    const audioInfo = audio.serverAudioAvailable
      ? `aktif (${audio.audioDevice}${audio.audioDeviceSelection === 'auto' ? ', mode auto' : ''})`
      : audio.serverAudioEnabled
        ? `tidak tersedia${audio.audioDeviceError ? ` — ${audio.audioDeviceError}` : ''}`
        : 'nonaktif — mode browser saja (AUDIO_DEVICE=null)';
    console.log(`[lavazule-music] Speaker Server: ${audioInfo}`);
    console.log(
      `[lavazule-music] Passcode: ${config.passcode ? 'AKTIF' : 'nonaktif — hanya cocok untuk LAN tepercaya'}`,
    );
  })
  .catch((err) => {
    if (err?.code === 'EADDRINUSE') {
      console.error(`[lavazule-music] Port ${config.port} sudah dipakai. Set PORT lain di .env.`);
    } else {
      console.error('[lavazule-music] Gagal start:', err);
    }
    process.exit(1);
  });

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n[lavazule-music] ${signal} diterima, menutup...`);
  const force = setTimeout(() => process.exit(0), 4000);
  force.unref?.();
  try {
    await application.stop();
  } catch (err) {
    console.error('[lavazule-music] Error saat menutup:', err.message);
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => {
  console.error('[lavazule-music] unhandledRejection:', err);
});
