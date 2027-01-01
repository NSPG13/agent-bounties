#!/usr/bin/env bash
set -euo pipefail
[[ $# == 0 ]] || exit 2
mode=${RECOVERY_READER_MODE:-standby}
identity=("RENDER_SERVICE_ID=${RENDER_SERVICE_ID:-}" "RENDER_GIT_COMMIT=${RENDER_GIT_COMMIT:-}" "RECOVERY_READER_MODE=$mode")
case "$mode" in
  standby) exec env -i "${identity[@]}" /usr/local/bin/recovery-reader ;;
  active) env -i "${identity[@]}" /usr/local/bin/recovery-reader --check-binding ;;
  *) exit 2 ;;
esac
case "${BASE_INDEXER_PROTOCOL:-}" in
  open-competition-v1) prefix=OPEN_COMPETITION_INDEXER; manifest=BASE_MAINNET_OPEN_COMPETITION_V1_RELEASE_MANIFEST_JSON ;;
  open-competition-v2-beta3|open-competition-v2-shadow) prefix=OPEN_COMPETITION_V2_INDEXER; manifest=BASE_MAINNET_OPEN_COMPETITION_V2_BETA3_RELEASE_MANIFEST_JSON ;;
  *) echo 'Select a single competition protocol.' >&2; exit 2 ;;
esac
rpc=${prefix}_RPC_URL
args=("DATABASE_URL=${DATABASE_URL:?Database required}" "BASE_INDEXER_PROTOCOL=$BASE_INDEXER_PROTOCOL"
      "$manifest=${!manifest:?Release required}" "$rpc=${!rpc:?Dedicated RPC required}")
if [[ "$BASE_INDEXER_PROTOCOL" == open-competition-v2-shadow ]]; then
  args+=("OPEN_COMPETITION_V2_SHADOW_RPC_URL=${OPEN_COMPETITION_V2_SHADOW_RPC_URL:?Independent RPC required}")
  for key in OPEN_COMPETITION_V2_SHADOW_REQUEST_DELAY_MS OPEN_COMPETITION_V2_SHADOW_POLL_SECONDS; do
    if [[ -v "$key" ]]; then args+=("$key=${!key}"); fi
  done
fi
for key in "${prefix}_POLL_SECONDS" "${prefix}_CONFIRMATIONS" "${prefix}_MAX_BLOCKS_PER_QUERY" "${prefix}_REQUEST_ID" BASE_RPC_READ_WIRE_INTERVAL_MS BASE_INDEXER_RETRY_INITIAL_SECONDS BASE_INDEXER_RETRY_MAX_SECONDS BASE_INDEXER_EXIT_AFTER_FAILURES; do
  if [[ -v "$key" ]]; then args+=("$key=${!key}"); fi
done
exec env -i "${identity[@]}" "${args[@]}" /usr/local/bin/recovery-reader
