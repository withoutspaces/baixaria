// Testa o servidor com um yt-dlp falso (sem rede): node --test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 3998;
const fake = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fake-')), 'yt-dlp');
// cria "Música ção.mp3" ou falha se o link contém "erro"; confere que o link vem depois de "--"
fs.writeFileSync(fake, `#!/bin/sh
for a; do last="$a"; prev2="$prev"; prev="$a"; done
[ "$prev2" = "--" ] || exit 9
case "$last" in *erro*) echo "ERROR: [generic] Unsupported URL: $last" >&2; exit 1;; esac
printf 'abc' > "Música ção.mp3"
`, { mode: 0o755 });

let srv;
before(async () => {
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, YTDLP: fake } });
  await new Promise(r => srv.stdout.once('data', r));
});
after(() => srv.kill());

const post = body => fetch(`http://localhost:${PORT}/api/download`, { method: 'POST', body: JSON.stringify(body) });

test('entrega o arquivo com nome acentuado', async () => {
  const res = await post({ url: 'https://youtu.be/abc', type: 'audio' });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'abc');
  assert.equal(decodeURIComponent(res.headers.get('content-disposition').split("''")[1]), 'Música ção.mp3');
});

test('erro do yt-dlp vira mensagem amigável', async () => {
  const res = await post({ url: 'https://example.com/erro', type: 'video' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'Esse link não deu. Tenta outro.');
});

test('rejeita link que não é http', async () => {
  const res = await post({ url: '--exec=rm', type: 'video' });
  assert.equal(res.status, 400);
});
