#!/usr/bin/env bash
# Instala o que o app precisa: yt-dlp atualizado (em ./bin) e ffmpeg (para MP3 e juntar vídeo+áudio).
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p bin
curl -fL --progress-bar -o bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp
chmod +x bin/yt-dlp
echo "yt-dlp $(bin/yt-dlp --version)"

command -v ffmpeg >/dev/null || sudo apt-get install -y ffmpeg
echo "Tudo pronto. Rode: npm start"
