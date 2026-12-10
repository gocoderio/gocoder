#!/usr/bin/env bash
# Deploys the built ./site to Cloudflare Pages with wrangler (installed on demand by npx).
#
#   ./scripts/deploy.sh                      # deploys to the gocoder-app project (gocoder.io)
#   PAGES_PROJECT=my-gocoder ./scripts/deploy.sh   # deploys to your own Pages project
#
# The first time, log in with: npx wrangler login
# Cloudflare keeps earlier deployments, so a bad deploy can be rolled back from the dashboard.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${PAGES_PROJECT:-gocoder-app}
if [ ! -f site/app/wasm/gocoder.wasm.gz ]; then
  echo "No built site yet. Build it first with: ./scripts/build.sh" >&2
  exit 1
fi
# Deploy from inside ./site so wrangler does not also pick up the repo's functions/ folder.
cd site && npx wrangler pages deploy . --project-name="$PROJECT" --branch=main
