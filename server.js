// Servidor local: recebe um link, baixa com yt-dlp mandando o progresso, e depois entrega o arquivo.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.PORT) || 3000;
const YTDLP = process.env.YTDLP || path.join(__dirname, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'); // env só para testes
const INDEX = fs.readFileSync(path.join(__dirname, 'index.html'));
const FILE_TTL = 10 * 60_000; // arquivo pronto e nunca buscado é apagado depois disso
const ready = new Map(); // id -> { dir, file }

function ytdlpArgs(url, type) {
  const common = ['--no-playlist', '--js-runtimes', 'node', '--remote-components', 'ejs:github',
    '-o', '%(title).150B.%(ext)s',
    // progresso legível por máquina, uma linha por atualização (ver parseProgress)
    '--newline', '--progress', '--no-simulate',
    '--print', 'before_dl:FMT|%(format_id)s|%(requested_formats.:.filesize)j|%(requested_formats.:.filesize_approx)j',
    '--progress-template', 'download:PROG|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s'];
  const format = type === 'audio'
    // capa (em jpg, que todo player entende), título e artista dentro do MP3
    ? ['-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-thumbnail', '--convert-thumbnails', 'jpg', '--embed-metadata']
    // mp4 (h264/aac quando existir) toca em qualquer aparelho
    : ['-f', 'bv*[vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b', '--merge-output-format', 'mp4', '--embed-metadata'];
  return [...common, ...format, '--', url]; // "--" impede que o link seja lido como opção
}

// Lê as linhas FMT/PROG e devolve { p, speed, eta } (undefined para linhas que não são de progresso).
// p: progresso total 0..1, ou null se o site não informa o tamanho. Vídeo e áudio separados pesam pelo tamanho de cada um.
// speed: bytes/s; eta: segundos até acabar tudo (null quando não dá pra saber).
function parseProgress() {
  let ids = [], weights = [], totalBytes = null;
  return line => {
    const [tag, ...f] = line.trim().split('|');
    if (tag === 'FMT') {
      ids = f[0].split('+');
      const parse = s => { try { return JSON.parse(s); } catch { return []; } };
      const exact = parse(f[1]), approx = parse(f[2]);
      const sizes = ids.map((_, i) => exact[i] ?? approx[i]);
      const known = sizes.every(n => typeof n === 'number' && n > 0);
      totalBytes = known ? sizes.reduce((a, b) => a + b, 0) : null;
      weights = known ? sizes.map(n => n / totalBytes) : ids.map(() => 1 / ids.length);
      return undefined;
    }
    if (tag !== 'PROG') return undefined;
    const [fid, done, total, estimate, rawSpeed] = [f[0], ...f.slice(1).map(Number)];
    const speed = rawSpeed > 0 ? Math.round(rawSpeed) : null;
    const size = total || estimate;
    if (!size || isNaN(done)) return { p: null, speed, eta: null };
    const i = Math.max(0, ids.indexOf(fid));
    const before = weights.slice(0, i).reduce((a, b) => a + b, 0);
    const p = Math.min(1, before + (weights[i] ?? 1) * Math.min(1, done / size));
    // falta: pelo tamanho total quando conhecido; sem ele, só dá pra saber quando é um arquivo só
    const rest = totalBytes ? (1 - p) * totalBytes : ids.length <= 1 ? size - done : null;
    return { p, speed, eta: speed && rest !== null ? Math.max(0, Math.round(rest / speed)) : null };
  };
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

const removeDir = dir => fs.rm(dir, { recursive: true, force: true }, () => {});

// POST /api/download: responde em NDJSON ({p}, ..., e por fim {id, name} ou {error}) enquanto baixa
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
    const child = spawn(YTDLP, ytdlpArgs(url, type === 'audio' ? 'audio' : 'video'), { cwd: dir });
    const send = obj => res.write(JSON.stringify(obj) + '\n');
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });

    const progress = parseProgress();
    let lastP, lastAt = 0, buf = '', stderr = '', finished = false;
    child.stdout.on('data', d => {
      const lines = (buf + d).split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) {
        const s = progress(line);
        if (!s) continue;
        const p = s.p === null ? null : Math.floor(s.p * 100) / 100;
        // manda quando o % muda, ou a cada segundo pra velocidade e tempo não congelarem
        if (p === lastP && Date.now() - lastAt < 1000) continue;
        lastP = p; lastAt = Date.now();
        send({ p, speed: s.speed, eta: s.eta });
      }
    });
    child.stderr.on('data', d => { stderr += d; });
    // usuário fechou a aba / cancelou antes de terminar: para o download e limpa
    res.on('close', () => { if (!finished) { child.kill(); removeDir(dir); } });

    const fail = msg => { finished = true; send({ error: msg }); res.end(); removeDir(dir); };
    child.on('error', err => fail('Falha ao iniciar o yt-dlp: ' + err.message));
    child.on('close', code => {
      if (finished || res.destroyed) return;
      const file = code === 0 && fs.readdirSync(dir).find(f => !/\.(part|ytdl)$/.test(f));
      if (!file) { console.error(stderr); return fail(friendlyError(stderr)); }
      const id = crypto.randomUUID();
      ready.set(id, { dir, file });
      setTimeout(() => { if (ready.delete(id)) removeDir(dir); }, FILE_TTL).unref();
      finished = true;
      send({ id, name: file });
      res.end();
    });
  });
}

// GET /api/file/<id>: entrega o arquivo pronto uma vez e apaga
function handleFile(id, res) {
  const job = ready.get(id);
  if (!job) return sendJson(res, 404, { error: 'Esse arquivo já foi entregue ou expirou. Baixa de novo.' });
  ready.delete(id);
  const full = path.join(job.dir, job.file);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': fs.statSync(full).size,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(job.file)}`,
  });
  res.on('close', () => removeDir(job.dir));
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(INDEX);
  }
  if (req.method === 'POST' && req.url === '/api/download') return handleDownload(req, res);
  const m = req.method === 'GET' && req.url.match(/^\/api\/file\/([\w-]{36})$/);
  if (m) return handleFile(m[1], res);
  sendJson(res, 404, { error: 'Não encontrado.' });
});

if (require.main === module) {
  // só localhost: ninguém da rede usa seu computador para baixar coisas
  server.listen(PORT, '127.0.0.1', () => console.log(`Abra http://localhost:${PORT}`));
}
module.exports = { parseProgress };
