// Servidor local: recebe um link, baixa com yt-dlp mandando o progresso, e depois entrega o arquivo.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.PORT) || 3000;
const BIN = path.join(__dirname, 'bin');
const EXE = process.platform === 'win32' ? '.exe' : '';
const YTDLP = process.env.YTDLP || path.join(BIN, 'yt-dlp' + EXE); // env só para testes
// ffmpeg que o setup baixou pra ./bin, quando o sistema não tinha um
const FFMPEG_DIR = fs.existsSync(path.join(BIN, 'ffmpeg' + EXE)) ? BIN : null;
const INDEX = fs.readFileSync(path.join(__dirname, 'index.html'));
const FILE_TTL = 10 * 60_000; // arquivo pronto e nunca buscado é apagado depois disso
const ready = new Map(); // id -> { dir, file }
// depois de atualizar, só tenta de novo por causa de um erro passado esse tempo (env só para testes)
const UPDATE_COOLDOWN = Number(process.env.UPDATE_COOLDOWN_MS ?? 60 * 60_000);

// navegadores de onde o yt-dlp sabe ler o login (cookies); só é usado se a pessoa escolher um
const BROWSERS = { firefox: 'Firefox', chrome: 'Chrome', edge: 'Edge', brave: 'Brave', safari: 'Safari', chromium: 'Chromium', opera: 'Opera', vivaldi: 'Vivaldi' };
const browserOf = b => (Object.hasOwn(BROWSERS, b) ? b : null);

// opções de toda chamada ao yt-dlp ("--" antes do link impede que ele seja lido como opção)
// o YouTube exige rodar JavaScript: usa este mesmo Node, que pode ser o portátil e não estar no PATH
const baseArgs = browser => ['--no-playlist', '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github',
  ...(FFMPEG_DIR ? ['--ffmpeg-location', FFMPEG_DIR] : []),
  ...(browser ? ['--cookies-from-browser', browser] : [])];

function infoArgs(url, browser) {
  return [...baseArgs(browser), '-J', '--', url];
}

function ytdlpArgs(url, type, browser) {
  const common = [...baseArgs(browser), '-o', '%(title).150B.%(ext)s',
    // progresso legível por máquina, uma linha por atualização (ver parseProgress)
    '--newline', '--progress', '--no-simulate',
    '--print', 'before_dl:FMT|%(format_id)s|%(requested_formats.:.filesize)j|%(requested_formats.:.filesize_approx)j',
    '--progress-template', 'download:PROG|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s'];
  const format = type === 'audio'
    // capa (em jpg, que todo player entende), título e artista dentro do MP3
    ? ['-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-thumbnail', '--convert-thumbnails', 'jpg', '--embed-metadata']
    // mp4 (h264/aac quando existir) toca em qualquer aparelho
    : ['-f', 'bv*[vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b', '--merge-output-format', 'mp4', '--embed-metadata'];
  return [...common, ...format, '--', url];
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

const errorLine = stderr => stderr.split(/\r?\n/).reverse().find(l => l.startsWith('ERROR')) || '';
const ERR_LINK = /Unsupported URL|HTTP Error 404/i;
const ERR_LOGIN = /login|cookies|private|rate-limit/i;
const ERR_GONE = /unavailable|not available|removed/i;
const ERR_NETWORK = /urlopen error|timed out|getaddrinfo|Network is unreachable|Temporary failure|Connection (reset|refused)/i;

function friendlyError(stderr, browser) {
  const line = errorLine(stderr);
  // o próprio yt-dlp não conseguiu abrir os cookies do navegador escolhido
  if (browser && /cookies database|decrypt|keyring|cookie/i.test(line) && !/--cookies/.test(line))
    return `Não consegui ler o login do ${BROWSERS[browser]}. Fecha o navegador e tenta de novo, ou escolhe o Firefox nas opções.`;
  if (ERR_LINK.test(line)) return 'Esse link não deu. Tenta outro.';
  if (ERR_LOGIN.test(line)) return browser
    ? `Esse conteúdo é privado ou pediu login, e nem com o login do ${BROWSERS[browser]} deu. Você está logado nele?`
    : 'Esse conteúdo é privado ou o site pediu login. Dá pra usar o login do seu navegador nas opções.';
  if (ERR_GONE.test(line)) return 'Esse vídeo não está disponível.';
  return line ? line.replace(/^ERROR:\s*/, '') : 'Não deu pra baixar. Confere o link e tenta de novo.';
}

// erro que não é do link, do login nem da rede: costuma ser o site que mudou e o yt-dlp que ficou velho
function looksOutdated(stderr) {
  const line = errorLine(stderr);
  return /^ERROR: \[/.test(line) && ![ERR_LINK, ERR_LOGIN, ERR_GONE, ERR_NETWORK].some(re => re.test(line));
}

// atualiza o yt-dlp (yt-dlp -U); downloads novos esperam terminar. Resolve true se mudou de versão.
let updating = null, lastUpdate = 0;
function updateYtdlp() {
  if (updating) return updating;
  lastUpdate = Date.now();
  let out = '';
  const run = runYtdlp(['-U'], {}, line => { out += line + '\n'; });
  updating = run.done.then(({ code, stderr }) => {
    updating = null;
    const changed = code === 0 && /Updated yt-dlp to/i.test(out);
    console.log(changed ? 'yt-dlp atualizado.' : code === 0 ? 'yt-dlp já está na última versão.' : 'Não deu pra atualizar o yt-dlp: ' + (errorLine(stderr || out) || out.trim()));
    return changed;
  });
  return updating;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const removeDir = dir => fs.rm(dir, { recursive: true, force: true }, () => {});

// lê o corpo JSON e confere o link; devolve os campos ou responde 400/500 e devolve null
function readRequest(req, res) {
  return new Promise(resolve => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 10_000) req.destroy(); });
    req.on('close', () => resolve(null)); // corpo grande demais ou conexão caiu (depois do end, não faz nada)
    req.on('end', () => {
      let data;
      try { data = JSON.parse(body); } catch { sendJson(res, 400, { error: 'Requisição inválida.' }); return resolve(null); }
      const url = String(data?.url || '').trim();
      if (!isValidUrl(url)) { sendJson(res, 400, { error: 'Cola um link válido (começando com http).' }); return resolve(null); }
      if (!fs.existsSync(YTDLP)) { sendJson(res, 500, { error: 'yt-dlp não instalado. Rode: npm run setup' }); return resolve(null); }
      resolve({ url, type: data.type === 'audio' ? 'audio' : 'video', browser: browserOf(data.browser) });
    });
  });
}

// roda o yt-dlp chamando onLine para cada linha do stdout; done resolve com { code, stderr }
function runYtdlp(args, options, onLine = () => {}) {
  const child = spawn(YTDLP, args, options);
  let buf = '', stderr = '';
  child.stdout.on('data', d => {
    const lines = (buf + d).split(/\r?\n/);
    buf = lines.pop();
    lines.forEach(onLine);
  });
  child.stderr.on('data', d => { stderr += d; });
  const done = new Promise(resolve => {
    child.on('error', err => resolve({ code: -1, stderr: 'ERROR: Falha ao iniciar o yt-dlp: ' + err.message }));
    child.on('close', code => { if (buf) onLine(buf); resolve({ code, stderr }); });
  });
  return { child, done };
}

// POST /api/info: título, miniatura e duração, para conferir o link antes de baixar
async function handleInfo(req, res) {
  const opts = await readRequest(req, res);
  if (!opts) return;
  await updating;
  if (res.destroyed) return;
  let json = '';
  const run = runYtdlp(infoArgs(opts.url, opts.browser), {}, line => { json += line; });
  res.on('close', () => run.child.kill()); // a página trocou de link: não precisa mais
  const { code, stderr } = await run.done;
  if (res.destroyed) return;
  let info;
  try { info = code === 0 && JSON.parse(json); } catch {}
  if (!info) return sendJson(res, 422, { error: friendlyError(stderr, opts.browser) });
  sendJson(res, 200, {
    title: info.title || null,
    thumbnail: info.thumbnail || info.thumbnails?.at(-1)?.url || null,
    duration: typeof info.duration === 'number' ? Math.round(info.duration) : null,
    uploader: info.uploader || info.channel || null,
  });
}

// POST /api/download: responde em NDJSON enquanto baixa: {p, speed, eta} a cada avanço, {stage: 'updating'}
// enquanto o yt-dlp se atualiza, e por fim {id, name} ou {error}
async function handleDownload(req, res) {
  const opts = await readRequest(req, res);
  if (!opts) return;
  const send = obj => res.write(JSON.stringify(obj) + '\n');
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  // usuário fechou a aba / desistiu antes de terminar: para o download (a pasta é apagada abaixo)
  let child = null;
  res.on('close', () => child?.kill());

  for (let attempt = 1; ; attempt++) {
    if (updating) { send({ stage: 'updating' }); await updating; }
    if (res.destroyed) return;
    const { dir, file, stderr } = await download(opts, c => { child = c; }, send);
    child = null;
    if (res.destroyed) return removeDir(dir);
    if (file) {
      const id = crypto.randomUUID();
      ready.set(id, { dir, file });
      setTimeout(() => { if (ready.delete(id)) removeDir(dir); }, FILE_TTL).unref();
      send({ id, name: file });
      return res.end();
    }
    removeDir(dir);
    // o site pode ter mudado: atualiza o yt-dlp e tenta mais uma vez
    if (attempt === 1 && looksOutdated(stderr) && Date.now() - lastUpdate >= UPDATE_COOLDOWN) {
      send({ stage: 'updating' });
      if (await updateYtdlp()) continue;
    }
    console.error(stderr);
    send({ error: friendlyError(stderr, opts.browser) });
    return res.end();
  }
}

// uma tentativa de download numa pasta nova; devolve { dir, file } ou { dir, stderr }
async function download({ url, type, browser }, onSpawn, send) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-'));
  const progress = parseProgress();
  let lastP, lastAt = 0;
  const run = runYtdlp(ytdlpArgs(url, type, browser), { cwd: dir }, line => {
    const s = progress(line);
    if (!s) return;
    const p = s.p === null ? null : Math.floor(s.p * 100) / 100;
    // manda quando o % muda, ou a cada segundo pra velocidade e tempo não congelarem
    if (p === lastP && Date.now() - lastAt < 1000) return;
    lastP = p; lastAt = Date.now();
    send({ p, speed: s.speed, eta: s.eta });
  });
  onSpawn(run.child);
  const { code, stderr } = await run.done;
  const file = code === 0 && fs.readdirSync(dir).find(f => !/\.(part|ytdl)$/.test(f));
  return file ? { dir, file } : { dir, stderr };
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
  if (req.method === 'POST' && req.url === '/api/info') return handleInfo(req, res);
  const m = req.method === 'GET' && req.url.match(/^\/api\/file\/([\w-]{36})$/);
  if (m) return handleFile(m[1], res);
  sendJson(res, 404, { error: 'Não encontrado.' });
});

// abre o navegador padrão (node server.js --open, usado pelos atalhos de dois cliques)
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] // '' vira o título vazio que o start espera
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

if (require.main === module) {
  const url = `http://localhost:${PORT}`;
  const open = process.argv.includes('--open');
  // porta ocupada: se for o próprio Baixaria aberto em outra janela, só abre o navegador nele
  server.on('error', async err => {
    if (err.code !== 'EADDRINUSE') throw err;
    const mine = await fetch(url).then(r => r.text()).then(t => t.includes('Baixaria'), () => false);
    if (mine) {
      console.log(`O Baixaria já está aberto em ${url}`);
      if (open) openBrowser(url);
      process.exit(0);
    }
    console.error(`A porta ${PORT} está ocupada por outro programa. Feche ele, ou rode com outra porta: PORT=3001 npm start`);
    process.exit(1);
  });
  // só localhost: ninguém da rede usa seu computador para baixar coisas
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Baixaria aberto em ${url}\nDeixe esta janela aberta enquanto usa. Pra fechar o app, feche a janela (ou Ctrl+C).`);
    if (open) openBrowser(url);
  });
  if (fs.existsSync(YTDLP)) updateYtdlp(); // sites mudam o tempo todo: começa sempre com o yt-dlp em dia
}
module.exports = { parseProgress };
