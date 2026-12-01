#!/usr/bin/env bash
# Installs Piper into .venv and downloads the British male voice used by Jarvis.
set -euo pipefail
# An installed app sets JARVIS_HOME: the .venv and the models go there instead of beside the scripts.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "${JARVIS_HOME:-$ROOT}"
VOICE="${JARVIS_VOICE:-en_GB-alan-medium}"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q 'piper-tts[http]'
.venv/bin/python -m piper.download_voices --download-dir voices "$VOICE"
echo "Voice ready: voices/$VOICE.onnx"
