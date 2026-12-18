#!/usr/bin/env bash
set -euo pipefail
: "${EXPO_PUBLIC_SUPABASE_URL:?missing Supabase URL}"
: "${EXPO_PUBLIC_SUPABASE_ANON_KEY:?missing publishable key}"
unset HB_DEMO_PASSWORD OPENROUTER_API_KEY
export CI=1 EXPO_NO_TELEMETRY=1 HB_LOCAL_LLM=0
npm ci --include=dev --no-audit --no-fund
./node_modules/.bin/expo export --platform web --max-workers 2
python -m pip install -r requirements.txt
python setup_models.py
