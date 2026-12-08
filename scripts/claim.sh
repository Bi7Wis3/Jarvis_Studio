#!/usr/bin/env bash
# Usage: scripts/claim.sh <session> "<files or area>" "<what>" [status]   (no arguments: show the board)
# The board is .sessions/board.md, shared by every Claude session working in this checkout (not committed).
board="$(git rev-parse --show-toplevel)/.sessions/board.md"
if [ $# -eq 0 ]; then cat "$board"; exit 0; fi
printf '%s | %s | %s | %s | %s\n' "$(date '+%F %H:%M')" "$1" "$2" "$3" "${4:-working}" >> "$board"
