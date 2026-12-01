#!/bin/bash
# Runs an ActivityPods app (backend/ + frontend/) in dev mode, from a clone of its repository
set -e

: "${GIT_URL:?}"
GIT_BRANCH=${GIT_BRANCH:-master}
BACKEND_PORT=${BACKEND_PORT:-3000}
FRONTEND_PORT=${FRONTEND_PORT:-4000}
export SEMAPPS_PORT=$BACKEND_PORT FRONTEND_PORT

# The workspace is a volume: the clone and the agent's commits survive a restart
if [ ! -d /workspace/.git ]; then
  git clone --branch "$GIT_BRANCH" "$GIT_URL" /workspace
fi
cd /workspace

cp /opt/atelier/vite.atelier.config.mjs frontend/
for path in frontend/vite.atelier.config.mjs .yarn-cache/; do
  grep -qx "$path" .git/info/exclude || echo "$path" >> .git/info/exclude
done

# yarn 1 does not fall back to IPv4 when IPv6 is unreachable
export NODE_OPTIONS="--dns-result-order=ipv4first $NODE_OPTIONS"
# Kept in the volume, so that an interrupted install resumes where it stopped
export YARN_CACHE_FOLDER=/workspace/.yarn-cache
install() {
  for attempt in 1 2 3 4 5; do
    (cd "$1" && yarn install --frozen-lockfile --network-timeout 600000) && return 0
    echo "yarn install failed in $1 (attempt $attempt)"
    sleep 5
  done
  return 1
}
install backend
install frontend

cd backend
npx tsx node_modules/moleculer/bin/moleculer-runner.js --hot services/*.service.js services/**/*.service.js &
cd ../frontend
npx vite --config vite.atelier.config.mjs &

# If one of them stops, stop the container so that it gets restarted
wait -n
exit 1
