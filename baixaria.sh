#!/bin/sh
# Abre o Baixaria no macOS ou no Linux. Na primeira vez, baixa pra dentro desta pasta o que faltar
# (Node portátil, yt-dlp, ffmpeg); nada é instalado no sistema. Depois abre o navegador.
set -e
cd "$(dirname "$0")"

fetch() { if command -v curl >/dev/null 2>&1; then curl -fsSL "$1"; else wget -qO- "$1"; fi; }
fail() { echo; echo "Deu ruim: $1"; exit 1; }

# usa o Node do sistema se for 18+; senão, um Node portátil em .runtime/node
NODE=node
if ! node -e 'process.exit(+process.versions.node.split(".")[0] < 18)' >/dev/null 2>&1; then
  NODE="$PWD/.runtime/node/bin/node"
  if [ ! -x "$NODE" ]; then
    case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) fail "sistema não suportado: $(uname -s)" ;; esac
    case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) fail "processador não suportado: $(uname -m)" ;; esac
    echo "Baixando o Node portátil…"
    base=https://nodejs.org/dist/latest-v24.x
    line=$(fetch "$base/SHASUMS256.txt" | grep " node-v[0-9.]*-$os-$arch.tar.gz\$") || fail "não achei o Node pra $os-$arch."
    file=${line##* }
    rm -rf .runtime && mkdir -p .runtime/tmp
    fetch "$base/$file" > ".runtime/$file" || fail "o download do Node falhou. Confere a internet."
    # confere se o arquivo chegou inteiro
    sum=$( (sha256sum ".runtime/$file" 2>/dev/null || shasum -a 256 ".runtime/$file") | cut -d' ' -f1)
    [ "$sum" = "${line%% *}" ] || fail "o Node baixado veio corrompido. Tenta de novo."
    tar -xzf ".runtime/$file" -C .runtime/tmp
    mv .runtime/tmp/node-* .runtime/node
    rm -rf .runtime/tmp ".runtime/$file"
  fi
fi

"$NODE" setup.js --if-missing || fail "a instalação parou. Leia a mensagem acima."
exec "$NODE" server.js --open
