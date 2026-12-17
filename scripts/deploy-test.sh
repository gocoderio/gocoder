#!/usr/bin/env bash
# Puts the newest commit of the branch "test" on https://test.gocoder.io/app/: gets it from GitHub,
# builds it, runs the Go tests, and deploys. If a step fails, the site stays as it is.
#
#   ./scripts/deploy-test.sh
#
# The Cloudflare project does not build pushes by itself: its automatic deployments are paused.
# For gocoder.io, use deploy.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(git branch --show-current)" != test ] || ! git diff --quiet HEAD; then
  echo "This needs the branch test, without uncommitted changes." >&2
  exit 1
fi
git pull --ff-only origin test
if [ -n "$(git log origin/test..HEAD --oneline)" ]; then
  echo "There are commits here that are not on GitHub. Push them first." >&2
  exit 1
fi
git submodule update --init --recursive
./scripts/build.sh
go test -count=1 .

VERSION=$(grep -o "^const GOCODER_VERSION = '[^']*'" site/app/index.html | cut -d"'" -f2)
echo "Deploying $(git rev-parse --short HEAD), version $VERSION, to test.gocoder.io"
# The project's production branch is "test": with another one, this would only make a preview.
(cd site && npx --yes wrangler@4 pages deploy . --project-name=gocoder-loop --branch=test)

for _ in $(seq 1 30); do
  # The whole page first: grep -q would stop curl once it finds the version, which counts as a failure here.
  PAGE=$(curl -fsS "https://test.gocoder.io/app/?$(date +%s)") || PAGE=
  if [[ "$PAGE" == *"'$VERSION'"* ]]; then
    echo "https://test.gocoder.io/app/ has version $VERSION"
    exit 0
  fi
  sleep 2
done
echo "Deployed, but test.gocoder.io does not show version $VERSION after a minute." >&2
exit 1
