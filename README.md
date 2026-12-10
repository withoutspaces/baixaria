# Baixaria

Cola o link, faz a baixaria. App web local para baixar vídeo (MP4) ou música (MP3) do YouTube, TikTok, Instagram e de [outros sites que o yt-dlp suporta](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

## Rodar

Precisa de Linux/macOS com Node 18+ e Python 3.

```sh
./setup.sh   # baixa o yt-dlp em ./bin e instala o ffmpeg
npm start    # abre em http://localhost:3000
```

Quando um site parar de funcionar, rode `./setup.sh` de novo pra atualizar o yt-dlp.

## Testes

```sh
npm test
```

Baixe só conteúdo que você tem direito de usar.
