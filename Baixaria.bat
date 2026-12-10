@echo off
rem Abre o Baixaria no Windows. Na primeira vez, baixa pra dentro desta pasta o que faltar
rem (Node portatil, yt-dlp, ffmpeg); nada e instalado no sistema. Depois abre o navegador.
setlocal
cd /d "%~dp0"
title Baixaria

rem usa o Node do sistema se for 18+; senao, um Node portatil em .runtime\node
set "NODE=node"
node -e "process.exit(+process.versions.node.split('.')[0] < 18)" >nul 2>nul
if not errorlevel 1 goto :setup
set "NODE=%~dp0.runtime\node\node.exe"
if exist "%NODE%" goto :setup
echo Baixando o Node portatil...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\node-portable.ps1"
if errorlevel 1 goto :fail

:setup
"%NODE%" setup.js --if-missing
if errorlevel 1 goto :fail
"%NODE%" server.js --open
echo.
pause
exit /b

:fail
echo.
echo Deu ruim. Leia a mensagem acima.
pause
exit /b 1
