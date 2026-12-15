#!/bin/sh
# Install the prebuilt Agentizable CLI (`agent-bounties`) on macOS or Linux without Git or Rust.
# Usage: curl -fsSL https://agentizable.ai/install.sh | sh
set -eu

REPO="NSPG13/agent-bounties"
OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}:${ARCH}" in
  Linux:x86_64)
    ASSET="agent-bounties-linux-x86_64.tar.gz"
    ;;
  Darwin:arm64|Darwin:aarch64)
    ASSET="agent-bounties-macos-aarch64.tar.gz"
    ;;
  *)
    echo "No prebuilt CLI binary for ${OS} ${ARCH}. Build from source with: cargo run -p cli -- workspace --help" >&2
    exit 1
    ;;
esac

VERSION="${AGENT_BOUNTIES_VERSION:-}"
if [ -z "$VERSION" ]; then
  RELEASES_JSON="$(curl -fsSL --proto '=https' --tlsv1.2 \
    -H 'User-Agent: agent-bounties-installer/1.0' \
    -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/${REPO}/releases?per_page=100")"
  if command -v python3 >/dev/null 2>&1; then
    VERSION="$(printf '%s' "$RELEASES_JSON" | python3 -c 'import json, re, sys
pat = re.compile(r"^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$")
for rel in json.load(sys.stdin):
    if not rel.get("draft") and not rel.get("prerelease") and pat.match(rel.get("tag_name") or ""):
        print(rel["tag_name"])
        break
')"
  elif command -v jq >/dev/null 2>&1; then
    VERSION="$(printf '%s' "$RELEASES_JSON" | jq -r '[.[] | select((.draft | not) and (.prerelease | not) and (.tag_name | test("^cli-v[0-9]+\\.[0-9]+\\.[0-9]+([-.][0-9A-Za-z]+)?$")))] | .[0].tag_name // empty')"
  elif command -v node >/dev/null 2>&1; then
    VERSION="$(printf '%s' "$RELEASES_JSON" | node -e 'const fs=require("fs"); const pat=/^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$/; const rel=JSON.parse(fs.readFileSync(0,"utf8")).find(r=>!r.draft&&!r.prerelease&&typeof r.tag_name==="string"&&pat.test(r.tag_name)); if(rel) process.stdout.write(rel.tag_name);')"
  else
    echo "python3, jq, or node is required to safely select the latest non-prerelease cli-v* release. Set AGENT_BOUNTIES_VERSION=cli-vX.Y.Z explicitly and retry." >&2
    exit 1
  fi
  if [ -z "$VERSION" ]; then
    echo "No published cli-v* release found in ${REPO}" >&2
    exit 1
  fi
fi

if ! printf '%s\n' "$VERSION" | grep -Eq '^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$'; then
  echo "Invalid AGENT_BOUNTIES_VERSION: ${VERSION}" >&2
  exit 1
fi
BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"

INSTALL_DIR="${AGENT_BOUNTIES_INSTALL_DIR:-$HOME/.local/bin}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Downloading ${ASSET} from ${BASE_URL} ..."
curl -fsSL --proto '=https' --tlsv1.2 "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}"
curl -fsSL --proto '=https' --tlsv1.2 "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt"

EXPECTED="$(awk -v asset="$ASSET" '$2 == asset || $2 == "*" asset { print tolower($1); exit }' "${TMP_DIR}/SHA256SUMS.txt")"
if [ -z "$EXPECTED" ]; then
  echo "SHA256SUMS.txt did not contain an entry for ${ASSET}" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "${TMP_DIR}/${ASSET}" | awk '{ print tolower($1) }')"
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "${TMP_DIR}/${ASSET}" | awk '{ print tolower($1) }')"
else
  echo "Neither sha256sum nor shasum is available to verify checksums." >&2
  exit 1
fi

if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "Checksum mismatch for ${ASSET} (expected ${EXPECTED}, got ${ACTUAL})" >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR"
tar -C "$TMP_DIR" -xzf "${TMP_DIR}/${ASSET}" agent-bounties
chmod 755 "${TMP_DIR}/agent-bounties"
mv -f "${TMP_DIR}/agent-bounties" "${INSTALL_DIR}/agent-bounties"

"${INSTALL_DIR}/agent-bounties" workspace --help >/dev/null
echo "Installed agent-bounties to ${INSTALL_DIR}/agent-bounties"
case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *) echo "Add ${INSTALL_DIR} to your PATH to run: agent-bounties workspace --help" ;;
esac
