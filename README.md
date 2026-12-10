# Baixaria

Cola o link, faz a baixaria. App web local para baixar vídeo (MP4) ou música (MP3) do YouTube, TikTok, Instagram e de [outros sites que o yt-dlp suporta](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

## Rodar

Funciona em Windows, macOS e Linux. Precisa do [Node 18+](https://nodejs.org) (no Linux, também do Python 3).

```sh
npm run setup   # baixa o yt-dlp em ./bin e instala o ffmpeg
npm start       # abre em http://localhost:3000
```

O setup instala o ffmpeg com `winget` (Windows), `brew` (macOS) ou `apt` (Debian/Ubuntu). Se não der, ele mostra o comando pra você rodar.

O yt-dlp se atualiza sozinho toda vez que o app abre, e de novo quando um download falha de um jeito que parece site que mudou (no máximo uma vez por hora). Aí ele tenta baixar outra vez.

## Testes

```sh
npm test   # macOS/Linux
```

Baixe só conteúdo que você tem direito de usar.
