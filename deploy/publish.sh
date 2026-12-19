#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 UtopiaIA
# Publish the static app to the web server. Usage: ELFFUSS_HOST=user@host ELFFUSS_KEY=path deploy/publish.sh
# Ships only what the browser needs, taken from the last commit (git archive), never from the working tree.
set -eu
cd "$(dirname "$0")/.."
: "${ELFFUSS_HOST:?set ELFFUSS_HOST}" "${ELFFUSS_KEY:?set ELFFUSS_KEY}"
DEST=/var/www/calendar.elffuss.com/site
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
git archive HEAD index.html app.css sw.js manifest.webmanifest LICENSE NOTICE src fonts icons vendor | tar -x -C "$STAGE"
rsync -rlt --delete -e "ssh -i $ELFFUSS_KEY" "$STAGE/" "$ELFFUSS_HOST:$DEST/"
ssh -i "$ELFFUSS_KEY" "$ELFFUSS_HOST" "find $DEST -type d -exec chmod 755 {} + && find $DEST -type f -exec chmod 644 {} +"
echo "published $(git rev-parse --short HEAD) to $DEST"
