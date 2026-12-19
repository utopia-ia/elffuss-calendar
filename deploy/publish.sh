#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 UtopiaIA
# Publish the static app to the web server. Usage: ELFFUSS_HOST=user@host ELFFUSS_KEY=path deploy/publish.sh
# Ships only what the browser needs; refuses to run with uncommitted changes.
set -eu
cd "$(dirname "$0")/.."
: "${ELFFUSS_HOST:?set ELFFUSS_HOST}" "${ELFFUSS_KEY:?set ELFFUSS_KEY}"
if [ -n "$(git status --porcelain)" ]; then echo "uncommitted changes: commit first" >&2; exit 1; fi
DEST=/var/www/calendar.elffuss.com/site
rsync -rlt --delete --chmod=D755,F644 -e "ssh -i $ELFFUSS_KEY" \
  --include='/index.html' --include='/app.css' --include='/sw.js' --include='/manifest.webmanifest' \
  --include='/LICENSE' --include='/NOTICE' \
  --include='/src/***' --include='/fonts/***' --include='/icons/***' --include='/vendor/***' \
  --exclude='*' ./ "$ELFFUSS_HOST:$DEST/"
echo "published $(git rev-parse --short HEAD) to $DEST"
