// Testa o servidor com um yt-dlp falso (sem rede): node --test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseProgress } = require('./server.js');

const PORT = 3998;
const fake = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fake-')), 'yt-dlp');
// imprime progresso como o yt-dlp real e cria "Música ção.mp3", ou falha se o link contém "erro";
// também confere que o link vem logo depois de "--"
fs.writeFileSync(fake, `#!/bin/sh
for a; do last="$a"; prev2="$prev"; prev="$a"; done
[ "$prev2" = "--" ] || exit 9
case "$last" in *erro*) echo "ERROR: [generic] Unsupported URL: $last" >&2; exit 1;; esac
echo 'FMT|1+2|[300, 100]|[300, 100]'
echo 'PROG|1|150|300|NA'
echo 'PROG|1|300|300|NA'
echo 'PROG|2|100|100|NA'
printf 'abc' > "Música ção.mp3"
`, { mode: 0o755 });

let srv;
before(async () => {
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, YTDLP: fake } });
  await new Promise(r => srv.stdout.once('data', r));
});
after(() => srv.kill());

const base = `http://localhost:${PORT}`;
const post = body => fetch(`${base}/api/download`, { method: 'POST', body: JSON.stringify(body) });
const lines = async res => (await res.text()).trim().split('\n').map(l => JSON.parse(l));

test('manda o progresso e depois entrega o arquivo uma única vez', async () => {
  const msgs = await lines(await post({ url: 'https://youtu.be/abc', type: 'audio' }));
  assert.deepEqual(msgs.slice(0, -1).map(m => m.p), [0.37, 0.75, 1]);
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

test('rejeita link que não é http', async () => {
  assert.equal((await post({ url: '--exec=rm', type: 'video' })).status, 400);
});

test('progresso: arquivo único, sem tamanho conhecido e tamanhos desconhecidos', () => {
  let p = parseProgress();
  assert.equal(p('FMT|18|[]|[]'), undefined);
  assert.equal(p('PROG|18|50|200|NA'), 0.25);
  assert.equal(p('PROG|18|50|NA|100'), 0.5); // usa a estimativa quando falta o total
  assert.equal(p('PROG|18|50|NA|NA'), null);
  assert.equal(p('[download] qualquer outra coisa'), undefined);

  p = parseProgress();
  p('FMT|1+2|[null, null]|[null, null]'); // sem tamanhos: cada parte pesa metade
  assert.equal(p('PROG|2|50|100|NA'), 0.75);
});
