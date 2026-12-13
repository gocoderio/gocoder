#!/usr/bin/env bash
# Deploys the built ./site to Cloudflare Pages with wrangler (installed on demand by npx).
#
#   ./scripts/deploy.sh test                 # deploys to the gocoder-test project (test.gocoder.io)
#   ./scripts/deploy.sh                      # deploys to the gocoder-app project (gocoder.io)
#   PAGES_PROJECT=my-gocoder ./scripts/deploy.sh   # deploys to your own Pages project
#
# The first time, log in with: npx wrangler@4 login
# Try a build on test.gocoder.io first, then deploy the same ./site to gocoder.io without building again.
# Cloudflare keeps earlier deployments, so a bad deploy can be rolled back from the dashboard.
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-}" in
  "") PROJECT=${PAGES_PROJECT:-gocoder-app} ;;
  test) PROJECT=gocoder-test ;;
  *)
    echo "Usage: ./scripts/deploy.sh [test]" >&2
    exit 1
    ;;
esac
if [ ! -f site/app/wasm/gocoder.wasm.gz ]; then
  echo "No built site yet. Build it first with: ./scripts/build.sh" >&2
  exit 1
fi
# Deploy from inside ./site so wrangler does not also pick up the repo's functions/ folder.
# wrangler@4 is pinned so an older wrangler installed nearby is not used by mistake.
echo "Deploying $(grep -o "^const GOCODER_VERSION = '[^']*'" site/app/index.html | cut -d"'" -f2) to the project $PROJECT"
cd site && npx --yes wrangler@4 pages deploy . --project-name="$PROJECT" --branch=main
