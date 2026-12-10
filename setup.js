// Instala o que o app precisa, em Windows, macOS ou Linux: node setup.js (ou npm run setup)
// 1. yt-dlp atualizado em ./bin   2. ffmpeg (para MP3 e para juntar vídeo + áudio)
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { platform } = process;
const ASSETS = { win32: 'yt-dlp.exe', darwin: 'yt-dlp_macos', linux: 'yt-dlp' }; // linux: zipapp, usa o python3 do sistema
const FFMPEG_INSTALL = {
  win32: ['winget', ['install', '--id', 'Gyan.FFmpeg', '-e', '--accept-source-agreements', '--accept-package-agreements']],
  darwin: ['brew', ['install', 'ffmpeg']],
  linux: ['sudo', ['apt-get', 'install', '-y', 'ffmpeg']],
};
const YTDLP = path.join(__dirname, 'bin', platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'); // mesmo caminho do server.js

const has = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

async function main() {
  if (!ASSETS[platform]) throw new Error(`Sistema não suportado: ${platform}`);

  console.log('Baixando o yt-dlp…');
  const res = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ASSETS[platform]}`);
  if (!res.ok) throw new Error(`Falha ao baixar o yt-dlp (HTTP ${res.status})`);
  fs.mkdirSync(path.dirname(YTDLP), { recursive: true });
  fs.writeFileSync(YTDLP, Buffer.from(await res.arrayBuffer()), { mode: 0o755 });
  const v = spawnSync(YTDLP, ['--version'], { encoding: 'utf8' });
  if (v.status !== 0) throw new Error('O yt-dlp baixado não rodou. ' + (platform === 'linux' ? 'Instale o python3.' : (v.error?.message || v.stderr)));
  console.log('yt-dlp', v.stdout.trim());

  if (has('ffmpeg', ['-version'])) return console.log('ffmpeg já instalado.\nTudo pronto. Rode: npm start');
  const [cmd, args] = FFMPEG_INSTALL[platform];
  console.log(`Instalando o ffmpeg: ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\nNão deu pra instalar o ffmpeg sozinho. Instale manualmente:\n  ${cmd} ${args.join(' ')}\n` +
      (platform === 'darwin' ? '(precisa do Homebrew: https://brew.sh)\n' : ''));
    process.exit(1);
  }
  // no Windows o PATH novo só vale em um terminal novo
  console.log(platform === 'win32' ? '\nTudo pronto. Feche e abra o terminal, depois rode: npm start' : '\nTudo pronto. Rode: npm start');
}

main().catch(err => { console.error(err.message); process.exit(1); });
