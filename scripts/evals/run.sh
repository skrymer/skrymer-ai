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
evals=plugins/core/evals
if [[ $# -gt 0 && $1 != -* ]]; then
  if [[ ! -d $repo/plugins/$1/evals ]]; then
    echo "evals: plugins/$1 has no evals/ directory." >&2
    exit 1
  fi
  evals=plugins/$1/evals
  target=(/work --eval-dir "$evals")
  shift
fi
# npm passes a second `--` through, and `claude plugin eval` would end its options there, read
# a filter after it, such as `--case` or `--tag`, as a target, and run the whole suite. This
# script names the target itself, so a `--` never means anything here and is dropped.
args=()
for arg in "$@"; do
  [[ $arg == -- ]] || args+=("$arg")
  # The container's results folders are empty mounts, so a file written there would be lost with it.
  if [[ $arg == --output-dir* || $arg == *evals/results* ]]; then
    echo "evals: $arg: the runner picks the results folder. Write a --report or --json outside evals/results/." >&2
    exit 1
  fi
done
credentials=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json

if [[ ! -f $credentials ]]; then
  echo "evals: no Claude login at $credentials. Run \`claude\` and /login first." >&2
  exit 1
fi

# The runs are kept on the repo's own disk: one of nine cases takes some 20 MB. The image is built once and takes
# a few GB, on Docker's disk, which is mostly the same one.
room=500
docker image inspect "$image" >/dev/null 2>&1 || room=5000
node "$repo/scripts/free-space.mjs" "$repo" "$room" 20000 || { echo "evals: not started, for want of room." >&2; exit 1; }

docker build --quiet --build-arg CLAUDE_CODE_VERSION="$version" -t "$image" "$repo/scripts/evals" >/dev/null

# Each run's workspace and trace stay on the host, beside the result. `npm test` globs skip a dot
# folder, so a test an agent wrote in a workspace never runs. Made here, as Docker would make it as root.
results=$evals/results/$(date -u +%Y-%m-%dT%H-%M-%SZ)
mkdir -p "$repo/$evals/results"
mkdir "$repo/$results" "$repo/$results/.runs"
# A kept run holds a symlink that dangles outside its own container, and the eval refuses a case when
# one is under the eval dir. So the container sees every results folder empty, and writes this one's
# result through a mount of its own. A pack with no results yet is hidden too: its evals may start
# while these run.
hidden=()
for dir in "$repo"/plugins/*/evals; do
  mkdir -p "$dir/results"
  hidden+=(--tmpfs "/work${dir#"$repo"}/results")
done

# The eval locks each run's folder, and `claude plugin install` from this checkout copies the plugin
# whole and stops at a locked one. Its .claude.json names the operator's account, and nothing reads it again.
unlock() {
  chmod -R u+rwx "$repo/$results/.runs"
  rm -f "$repo/$results"/.runs/*/config/.claude.json
}
trap unlock EXIT

# As the operator, so results are theirs and the sandbox's nested user namespace never maps
# root, which needs CAP_SETFCAP. The sandbox stops an agent reading the other runs under /evaltmp, but
# not at a second path, so /evalresults/.runs is empty too.
docker run --rm \
  --user "$(id -u):$(id -g)" \
  --security-opt seccomp=unconfined --security-opt apparmor=skrymer-ai-evals --security-opt systempaths=unconfined \
  -v "$repo:/work" \
  "${hidden[@]}" \
  -v "$repo/$results:/evalresults" --tmpfs /evalresults/.runs \
  -v "$repo/$results/.runs:/evaltmp" \
  -v "$credentials:/home/eval/.claude/.credentials.json" \
  "$image" \
  claude plugin eval "${target[@]}" \
    --ablation none --no-publish --trust-plugin --scaffold \
    --allow-tools Write Edit Bash \
    --model claude-sonnet-5-5 --judge-model claude-opus-5-5 \
    --keep-temp --output-dir /evalresults \
    --threshold 0.8 --max-cost-usd 15 --concurrency 3 \
    "${args[@]}"
