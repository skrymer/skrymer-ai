#!/usr/bin/env bash
# Runs a plugin's skill evals in a container, on the operator's Claude login. A first argument
# naming a pack under plugins/ runs that pack's evals (core's by default); the rest go to
# `claude plugin eval`, for example `web-e2e --tag msw`. A pack depends on core, and a case may
# load only plugins under the directory the eval targets, so a pack's evals target the repo and
# each case lists both: `plugins: ["../../../core", "../.."]`. Up to three runs go at once, from
# any case, sharing one rate limit; the cost ceiling is checked before each launch, so runs in
# flight can pass it. A `--concurrency` given here overrides it. A case that searches the web needs
# `--allow-tools Write Edit Bash WebSearch WebFetch`, which reaches every case in that run. Needs the container's AppArmor profile loaded once
# per boot: sudo apparmor_parser -r scripts/evals/apparmor-profile
set -euo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
version=$(claude --version | cut -d' ' -f1)
image=skrymer-ai-evals:$version
target=(plugins/core)
if [[ $# -gt 0 && $1 != -* ]]; then
  if [[ ! -d $repo/plugins/$1/evals ]]; then
    echo "evals: plugins/$1 has no evals/ directory." >&2
    exit 1
  fi
  target=(/work --eval-dir "plugins/$1/evals")
  shift
fi
# npm passes a second `--` through, and `claude plugin eval` would end its options there, read
# a filter after it, such as `--case` or `--tag`, as a target, and run the whole suite. This
# script names the target itself, so a `--` never means anything here and is dropped.
args=()
for arg in "$@"; do
  [[ $arg == -- ]] || args+=("$arg")
done
credentials=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json

if [[ ! -f $credentials ]]; then
  echo "evals: no Claude login at $credentials. Run \`claude\` and /login first." >&2
  exit 1
fi

docker build --quiet --build-arg CLAUDE_CODE_VERSION="$version" -t "$image" "$repo/scripts/evals" >/dev/null

# As the operator, so results are theirs and the sandbox's nested user namespace never maps
# root, which needs CAP_SETFCAP.
exec docker run --rm \
  --user "$(id -u):$(id -g)" \
  --security-opt seccomp=unconfined --security-opt apparmor=skrymer-ai-evals --security-opt systempaths=unconfined \
  -v "$repo:/work" \
  -v "$credentials:/home/eval/.claude/.credentials.json" \
  "$image" \
  claude plugin eval "${target[@]}" \
    --ablation none --no-publish --trust-plugin --scaffold \
    --allow-tools Write Edit Bash \
    --model claude-sonnet-5-5 --judge-model claude-opus-5-5 \
    --threshold 0.8 --max-cost-usd 15 --concurrency 3 \
    "${args[@]}"
