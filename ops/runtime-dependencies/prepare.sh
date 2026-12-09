#!/usr/bin/env bash
# Run inside a disposable copy of the application source (local gate or image builder).
set -euo pipefail
patches="$PWD/ops/runtime-dependencies"
if [[ -e .git || -e crates/vendor || ! -f Cargo.lock ]]; then
    echo "Use an unmodified source export without a Git worktree or existing vendor tree." >&2
    exit 1
fi
downloads=$(mktemp -d)
trap 'rm -rf -- "$downloads"' EXIT
while read -r checksum archive; do
    release=${archive%.crate}
    name=${release%-*}
    cached=( "${CARGO_HOME:-$HOME/.cargo}"/registry/cache/index.crates.io-*/"$archive" )
    if [[ -f ${cached[0]} ]]; then
        cp -- "${cached[0]}" "$downloads/$archive"
    else
        curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 --silent --show-error \
            "https://static.crates.io/crates/$name/$archive" -o "$downloads/$archive"
    fi
done < "$patches/archives.sha256"
(cd "$downloads" && sha256sum --check "$patches/archives.sha256")
mkdir -p crates/vendor
while read -r checksum archive; do
    release=${archive%.crate}
    tar -xzf "$downloads/$archive" -C crates/vendor
    (cd "crates/vendor/$release" && git apply --whitespace=nowarn "$patches/$release.patch")
done < "$patches/archives.sha256"
git apply --whitespace=nowarn "$patches/host.patch"
