// Testa o servidor com um yt-dlp falso (sem rede): node --test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseProgress } = require('./server.js');

const PORT = 3998;
const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-'));
const fake = path.join(fakeDir, 'yt-dlp');
const updates = path.join(fakeDir, 'updates'); // quantas vezes rodou "yt-dlp -U"
const argsLog = path.join(fakeDir, 'args'); // argumentos da última chamada
// imprime progresso como o yt-dlp real e cria "Música ção.mp3", ou falha se o link contém "erro"; com -J, imprime as informações;
// com -U, conta uma atualização; link com "velho" falha como yt-dlp desatualizado até a 2ª atualização
// (a 1ª é a do início do servidor); também confere que o link vem logo depois de "--"
fs.writeFileSync(fake, `#!/bin/sh
[ "$1" = "-U" ] || echo "$*" > "${argsLog}"
if [ "$1" = "-U" ]; then
  n=$(cat "${updates}" 2>/dev/null || echo 0); echo $((n + 1)) > "${updates}"
  echo "Updated yt-dlp to stable@2099.01.01 from yt-dlp/yt-dlp"; exit 0
fi
for a; do last="$a"; prev2="$prev"; prev="$a"; done
[ "$prev2" = "--" ] || exit 9
case "$last" in *erro*) echo "ERROR: [generic] Unsupported URL: $last" >&2; exit 1;; esac
case "$last" in *velho*) [ "$(cat "${updates}")" -ge 2 ] || { echo "ERROR: [youtube] abc: Unable to extract nsig function" >&2; exit 1; };; esac
case " $* " in *" -J "*) echo '{"title":"Clipe","thumbnail":"https://i.ytimg.com/x.jpg","duration":125.4,"channel":"Canal"}'; exit 0;; esac
echo 'FMT|1+2|[300, 100]|[300, 100]'
echo 'PROG|1|150|300|NA|50'
echo 'PROG|1|300|300|NA|NA'
echo 'PROG|2|100|100|NA|NA'
printf 'abc' > "Música ção.mp3"
`, { mode: 0o755 });

let srv;
before(async () => {
  // TMPDIR próprio: os arquivos baixados e nunca buscados somem junto no fim
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, YTDLP: fake, UPDATE_COOLDOWN_MS: 0, TMPDIR: fakeDir } });
  await new Promise(r => srv.stdout.once('data', r));
});
after(() => { srv.kill(); fs.rmSync(fakeDir, { recursive: true, force: true }); });

const base = `http://localhost:${PORT}`;
const post = (body, api = 'download') => fetch(`${base}/api/${api}`, { method: 'POST', body: JSON.stringify(body) });
const lines = async res => (await res.text()).trim().split('\n').map(l => JSON.parse(l));

test('manda o progresso e depois entrega o arquivo uma única vez', async () => {
  // o servidor pode ainda estar na atualização do início: ignora o {stage}
  const msgs = (await lines(await post({ url: 'https://youtu.be/abc', type: 'audio' }))).filter(m => !m.stage);
  assert.deepEqual(msgs.slice(0, -1).map(m => m.p), [0.37, 0.75, 1]);
  assert.deepEqual(msgs[0], { p: 0.37, speed: 50, eta: 5 }); // faltam 250 de 400 bytes a 50 B/s
  assert.match(fs.readFileSync(argsLog, 'utf8'), /--embed-thumbnail .*--embed-metadata/); // MP3 com capa
  const { id, name } = msgs.at(-1);
  assert.equal(name, 'Música ção.mp3');

  const file = await fetch(`${base}/api/file/${id}`);
  assert.equal(await file.text(), 'abc');
  assert.equal(decodeURIComponent(file.headers.get('content-disposition').split("''")[1]), 'Música ção.mp3');
  assert.equal((await fetch(`${base}/api/file/${id}`)).status, 404);
});

test('erro do yt-dlp vira mensagem amigável', async () => {
  const msgs = await lines(await post({ url: 'https://example.com/erro', type: 'video' }));
  assert.deepEqual(msgs, [{ error: 'Esse link não deu. Tenta outro.' }]);
});

test('atualiza o yt-dlp quando ele parece velho e tenta de novo', async () => {
  const msgs = await lines(await post({ url: 'https://youtu.be/velho', type: 'video' }));
  assert.ok(msgs.some(m => m.stage === 'updating'));
  assert.equal(msgs.at(-1).name, 'Música ção.mp3');
  assert.equal(fs.readFileSync(updates, 'utf8').trim(), '2'); // a do início e a desta falha
});

test('prévia: título, miniatura, duração e canal', async () => {
  const res = await post({ url: 'https://youtu.be/abc' }, 'info');
  assert.deepEqual(await res.json(), { title: 'Clipe', thumbnail: 'https://i.ytimg.com/x.jpg', duration: 125, uploader: 'Canal' });
  const bad = await post({ url: 'https://example.com/erro' }, 'info');
  assert.equal(bad.status, 422);
  assert.deepEqual(await bad.json(), { error: 'Esse link não deu. Tenta outro.' });
});

test('login do navegador: só vai para o yt-dlp se for um navegador conhecido', async () => {
  await lines(await post({ url: 'https://youtu.be/abc', type: 'audio', browser: 'firefox' }));
  assert.match(fs.readFileSync(argsLog, 'utf8'), /--cookies-from-browser firefox /);
  await post({ url: 'https://youtu.be/abc', browser: 'chrome' }, 'info');
  assert.match(fs.readFileSync(argsLog, 'utf8'), /--cookies-from-browser chrome .*-J/);
  for (const browser of [undefined, '--exec=rm', 'toString']) {
    await lines(await post({ url: 'https://youtu.be/abc', type: 'video', browser }));
    assert.doesNotMatch(fs.readFileSync(argsLog, 'utf8'), /cookies/);
  }
});

test('rejeita link que não é http', async () => {
  assert.equal((await post({ url: '--exec=rm', type: 'video' })).status, 400);
  assert.equal((await post({ url: '--exec=rm' }, 'info')).status, 400);
});

test('progresso: arquivo único, sem tamanho conhecido e tamanhos desconhecidos', () => {
  let p = parseProgress();
  assert.equal(p('FMT|18|[]|[]'), undefined);
  assert.deepEqual(p('PROG|18|50|200|NA|10'), { p: 0.25, speed: 10, eta: 15 }); // arquivo único: falta o que resta dele
  assert.deepEqual(p('PROG|18|50|NA|100|NA'), { p: 0.5, speed: null, eta: null }); // usa a estimativa quando falta o total
  assert.deepEqual(p('PROG|18|50|NA|NA|10'), { p: null, speed: 10, eta: null });
  assert.equal(p('[download] qualquer outra coisa'), undefined);

  p = parseProgress();
  p('FMT|1+2|[null, null]|[null, null]'); // sem tamanhos: cada parte pesa metade, e não dá pra saber quanto falta
  assert.deepEqual(p('PROG|2|50|100|NA|10'), { p: 0.75, speed: 10, eta: null });
});
