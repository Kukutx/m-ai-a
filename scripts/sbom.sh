#!/usr/bin/env bash
# The SBOMs (software bill of materials) of a release, in CycloneDX JSON, made by Syft
# (https://oss.anchore.com/docs/reference/syft/cli/), a single binary pinned here by version and SHA-256. The Release
# workflow attaches them to each GitHub release; the security workflow makes the source one on every PR, so a broken
# step shows before a release does.
#
#   scripts/sbom.sh source <out.json> [version]          the code's dependencies, from the lockfile
#   scripts/sbom.sh image <image@digest> <platform> <out.json> [version]
#                                                        one platform of the pushed image (linux/amd64, linux/arm64)
#
# Linux x86-64 (the GitHub runners). Syft is downloaded once into $SYFT_DIR (default: under $RUNNER_TEMP, else a new
# temporary folder), and its archive checked against the hash on every run.
set -euo pipefail
cd "$(dirname "$0")/.."

# Updated by hand like an action's pin: a release at least 7 days old (.github/dependabot.yml), with its hash from the
# release's checksums file.
SYFT_VERSION="1.57.2"
SYFT_SHA256="ad92bd3ec1b94a3df01d4d0aec199afa9c42b72e86da436ff5f837914d32706b" # syft_1.57.2_linux_amd64.tar.gz

# A folder of this job's own: $SYFT_DIR, else under $RUNNER_TEMP, else a new temporary one.
if [ -n "${SYFT_DIR:-}" ]; then dir="$SYFT_DIR"; elif [ -n "${RUNNER_TEMP:-}" ]; then dir="$RUNNER_TEMP/syft-$SYFT_VERSION"; else dir="$(mktemp -d)"; fi
mkdir -p "$dir"
tgz="$dir/syft_${SYFT_VERSION}_linux_amd64.tar.gz"
[ -f "$tgz" ] || curl -sSfL -o "$tgz" "https://github.com/anchore/syft/releases/download/v${SYFT_VERSION}/$(basename "$tgz")"
# The archive is checked on every run and Syft taken from it, so nothing left in the folder runs unchecked.
echo "$SYFT_SHA256  $tgz" | sha256sum -c - >/dev/null
tar xzf "$tgz" -C "$dir" syft
syft="$dir/syft"

version="$(node -p "require('./package.json').version" 2>/dev/null || echo unknown)"

# The SBOM is CycloneDX, names this project and lists packages; else the step fails rather than attach a wrong file.
check() {
  local file="$1" min="$2"
  jq -e --argjson min "$min" '.bomFormat == "CycloneDX" and (.specVersion | type == "string") and ((.components // []) | length) >= $min' "$file" >/dev/null ||
    { echo "::error::$file is not a CycloneDX SBOM with at least $min components."; exit 1; }
  echo "$file: CycloneDX $(jq -r .specVersion "$file"), $(jq '.components | length' "$file") components"
}

case "${1:-}" in
  source)
    out="$2"
    mkdir -p "$(dirname "$out")"
    # A checkout without node_modules: the lockfile names every dependency of every package of the workspace.
    "$syft" scan "dir:." --source-name m-ai-a --source-version "${3:-$version}" -q -o "cyclonedx-json=$out"
    check "$out" 100
    jq -e '[.components[] | select(.name == "hono")] | length > 0' "$out" >/dev/null || { echo "::error::$out does not list hono: was pnpm-lock.yaml read?"; exit 1; }
    ;;
  image)
    image="$2" platform="$3" out="$4"
    mkdir -p "$(dirname "$out")"
    # Straight from the registry (no Docker), the image as pushed (by digest), one platform.
    "$syft" scan "$image" --from registry --platform "$platform" --source-name m-ai-a --source-version "${5:-$version}" -q -o "cyclonedx-json=$out"
    check "$out" 100
    ;;
  *)
    echo "usage: scripts/sbom.sh source <out.json> [version] | image <image@digest> <platform> <out.json> [version]" >&2
    exit 2
    ;;
esac
