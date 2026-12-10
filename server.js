// Servidor local: recebe um link, baixa com yt-dlp e devolve o arquivo ao navegador.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.PORT) || 3000;
const YTDLP = process.env.YTDLP || path.join(__dirname, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'); // env só para testes
const INDEX = fs.readFileSync(path.join(__dirname, 'index.html'));

function ytdlpArgs(url, type) {
  const common = ['--no-playlist', '--no-progress', '--js-runtimes', 'node', '--remote-components', 'ejs:github',
    '-o', '%(title).150B.%(ext)s'];
  const format = type === 'audio'
    ? ['-x', '--audio-format', 'mp3', '--audio-quality', '0']
    // mp4 (h264/aac quando existir) toca em qualquer aparelho
    : ['-f', 'bv*[vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b', '--merge-output-format', 'mp4'];
  return [...common, ...format, '--', url]; // "--" impede que o link seja lido como opção
}

function isValidUrl(s) {
  try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch { return false; }
}

function friendlyError(stderr) {
  const line = stderr.split(/\r?\n/).reverse().find(l => l.startsWith('ERROR')) || '';
  if (/Unsupported URL/i.test(line)) return 'Esse link não deu. Tenta outro.';
  if (/login|cookies|private|rate-limit/i.test(line)) return 'Esse conteúdo é privado ou o site pediu login.';
  if (/unavailable|not available|removed/i.test(line)) return 'Esse vídeo não está disponível.';
  return line ? line.replace(/^ERROR:\s*/, '') : 'Não deu pra baixar. Confere o link e tenta de novo.';
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function handleDownload(req, res) {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 10_000) req.destroy(); });
  req.on('end', () => {
    let url, type;
    try { ({ url, type } = JSON.parse(body)); } catch { return sendJson(res, 400, { error: 'Requisição inválida.' }); }
    url = String(url || '').trim();
    if (!isValidUrl(url)) return sendJson(res, 400, { error: 'Cola um link válido (começando com http).' });
    if (!fs.existsSync(YTDLP)) return sendJson(res, 500, { error: 'yt-dlp não instalado. Rode: npm run setup' });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-'));
    const cleanup = () => fs.rm(dir, { recursive: true, force: true }, () => {});
    const child = spawn(YTDLP, ytdlpArgs(url, type === 'audio' ? 'audio' : 'video'), { cwd: dir });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    // usuário fechou a aba / cancelou: para o download e limpa
    res.on('close', () => { if (!res.writableFinished) child.kill(); cleanup(); });

    child.on('error', err => sendJson(res, 500, { error: 'Falha ao iniciar o yt-dlp: ' + err.message }));
    child.on('close', code => {
      if (res.headersSent || res.destroyed) return;
      const file = code === 0 && fs.readdirSync(dir).find(f => !/\.(part|ytdl)$/.test(f));
      if (!file) {
        console.error(stderr);
        return sendJson(res, 422, { error: friendlyError(stderr) });
      }
      const full = path.join(dir, file);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': fs.statSync(full).size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file)}`,
      });
      fs.createReadStream(full).pipe(res);
    });
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(INDEX);
  }
  if (req.method === 'POST' && req.url === '/api/download') return handleDownload(req, res);
  sendJson(res, 404, { error: 'Não encontrado.' });
});

// só localhost: ninguém da rede usa seu computador para baixar coisas
server.listen(PORT, '127.0.0.1', () => console.log(`Abra http://localhost:${PORT}`));
