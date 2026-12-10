// Deixa o app pronto pra rodar em Windows, macOS ou Linux, sem instalar nada no sistema e sem pedir senha:
// 1. yt-dlp (versão executável, não precisa de Python) em ./bin
// 2. ffmpeg e ffprobe em ./bin, se o sistema ainda não tiver (pra MP3 e pra juntar vídeo + áudio)
// node setup.js             baixa o yt-dlp mais novo e o ffmpeg se faltar
// node setup.js --if-missing  só baixa o que estiver faltando (usado pelos atalhos Baixaria.bat / baixaria.sh)
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { platform, arch } = process;
const BIN = path.join(__dirname, 'bin');
const exe = name => path.join(BIN, platform === 'win32' ? `${name}.exe` : name);
const YTDLP = exe('yt-dlp'); // mesmo caminho do server.js

const YTDLP_ASSET = {
  win32: 'yt-dlp.exe',
  darwin: 'yt-dlp_macos',
  linux: arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux',
}[platform];

// builds estáticos do ffmpeg: arquivo compactado e onde ffmpeg/ffprobe estão dentro dele
const FFBUILDS = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest';
const MACOS = `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${arch === 'arm64' ? 'arm64' : 'amd64'}/release`;
const FFMPEG = {
  win32: [{ url: `${FFBUILDS}/ffmpeg-master-latest-win${arch === 'arm64' ? 'arm' : ''}64-gpl.zip`, inside: 'bin' }],
  linux: [{ url: `${FFBUILDS}/ffmpeg-master-latest-linux${arch === 'arm64' ? 'arm' : ''}64-gpl.tar.xz`, inside: 'bin' }],
  darwin: [{ url: `${MACOS}/ffmpeg.zip`, inside: '' }, { url: `${MACOS}/ffprobe.zip`, inside: '' }],
}[platform];

const runs = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const hasFfmpeg = () => fs.existsSync(exe('ffmpeg')) || (runs('ffmpeg', ['-version']) && runs('ffprobe', ['-version']));

// fetch com algumas tentativas: servidores de download às vezes falham de primeira
async function download(url, file) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (err) {
      if (i === 4) throw new Error(`Falha ao baixar ${url} (${err.message}). Confere a internet e tenta de novo.`);
      await new Promise(r => setTimeout(r, 1500 * i));
    }
  }
}

async function installYtdlp() {
  console.log('Baixando o yt-dlp…');
  const tmp = YTDLP + '.download';
  await download(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YTDLP_ASSET}`, tmp);
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, YTDLP);
  const v = spawnSync(YTDLP, ['--version'], { encoding: 'utf8' });
  if (v.status !== 0) throw new Error('O yt-dlp baixado não rodou: ' + (v.error?.message || v.stderr));
  console.log('yt-dlp', v.stdout.trim());
}

async function installFfmpeg() {
  console.log('Baixando o ffmpeg (uns 100 MB, pode demorar)…');
  const work = fs.mkdtempSync(path.join(BIN, 'ffmpeg-'));
  try {
    for (const [i, { url, inside }] of FFMPEG.entries()) {
      const archive = path.join(work, `${i}${url.endsWith('.zip') ? '.zip' : '.tar.xz'}`);
      await download(url, archive);
      const out = path.join(work, String(i));
      fs.mkdirSync(out);
      // tar abre .zip no Windows 10+ e no macOS, e .tar.xz no Linux
      const r = spawnSync('tar', ['-xf', archive, '-C', out], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error('Não deu pra descompactar o ffmpeg' + (r.error ? `: ${r.error.message}` : '.'));
      // o .zip/.tar.xz do Windows e do Linux tem uma pasta com o nome do build antes de bin/
      const top = inside ? fs.readdirSync(out).map(d => path.join(out, d, inside)).find(d => fs.existsSync(d)) : out;
      for (const name of ['ffmpeg', 'ffprobe']) {
        const file = path.join(top || out, platform === 'win32' ? `${name}.exe` : name);
        if (fs.existsSync(file)) { fs.renameSync(file, exe(name)); fs.chmodSync(exe(name), 0o755); }
      }
    }
    if (!fs.existsSync(exe('ffmpeg')) || !fs.existsSync(exe('ffprobe'))) throw new Error('O ffmpeg baixado veio incompleto.');
    const v = spawnSync(exe('ffmpeg'), ['-version'], { encoding: 'utf8' });
    if (v.status !== 0) throw new Error('O ffmpeg baixado não rodou: ' + (v.error?.message || v.stderr));
    console.log(v.stdout.split('\n')[0]);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function main() {
  if (!YTDLP_ASSET) throw new Error(`Sistema não suportado: ${platform}`);
  fs.mkdirSync(BIN, { recursive: true });
  const onlyMissing = process.argv.includes('--if-missing');
  if (!onlyMissing || !fs.existsSync(YTDLP)) await installYtdlp();
  if (hasFfmpeg()) { if (!onlyMissing) console.log('ffmpeg já está aqui.'); }
  else await installFfmpeg();
  if (!onlyMissing) console.log('\nTudo pronto. Rode: npm start');
}

main().catch(err => { console.error('\n' + err.message); process.exit(1); });
