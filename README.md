# Baixaria

Cola o link, faz a baixaria. App web local para baixar vídeo (MP4) ou música (MP3) do YouTube, TikTok, Instagram e de [outros sites que o yt-dlp suporta](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

## Usar (sem instalar nada)

1. Baixe o projeto: botão verde **Code → Download ZIP** aqui no GitHub, e descompacte.
2. Abra a pasta e dê dois cliques no atalho do seu sistema:
   - **Windows:** `Baixaria.bat`
   - **macOS:** `Baixaria.command`
   - **Linux:** rode `./baixaria.sh` no terminal
3. Na primeira vez ele baixa o que precisa (uns 150 MB, alguns minutos). Depois abre o navegador sozinho.

Deixe a janela preta aberta enquanto usa. Pra fechar o app, feche a janela.

Tudo fica dentro da pasta: um Node portátil (só se você não tiver o Node 18+), o yt-dlp e o ffmpeg. Nada é instalado no sistema e nada pede senha. Pra desinstalar, apague a pasta.

**Avisos na primeira vez**
- **Windows:** se aparecer "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**.
- **macOS:** se disser que o app não pode ser aberto, vá em **Ajustes do Sistema → Privacidade e Segurança** e clique em **Abrir Mesmo Assim** perto da mensagem sobre o `Baixaria.command`.

## Rodar pelo terminal

Se você já tem o [Node 18+](https://nodejs.org):

```sh
npm run setup   # baixa o yt-dlp e, se o sistema não tiver, o ffmpeg em ./bin
npm start       # abre em http://localhost:3000
```

O yt-dlp se atualiza sozinho toda vez que o app abre, e de novo quando um download falha de um jeito que parece site que mudou (no máximo uma vez por hora). Aí ele tenta baixar outra vez.

## Testes

```sh
npm test   # macOS/Linux
```

Baixe só conteúdo que você tem direito de usar.
