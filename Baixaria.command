#!/bin/sh
# Dois cliques no Finder (macOS) abre o Baixaria num Terminal
exec "$(dirname "$0")/baixaria.sh"
