# Recovery reader runtime limits

The dedicated recovery launcher starts isolated reader processes. Saved Render
settings only affect a child when explicitly forwarded by this launcher.

Both autonomous readers receive configured values for:

- `BASE_INDEXER_POLL_SECONDS` and `BASE_INDEXER_CONFIRMATIONS`
- `BASE_INDEXER_MAX_BLOCKS_PER_QUERY`
- `BASE_INDEXER_RETRY_INITIAL_SECONDS`, `BASE_INDEXER_RETRY_MAX_SECONDS`, and
  `BASE_INDEXER_EXIT_AFTER_FAILURES`
- `BASE_RPC_READ_WIRE_INTERVAL_MS`
- `BASE_INDEXER_HEAD_RPC_URL` (optional dedicated source of the safe tag)

Unset values retain the reader binary defaults. Values are passed literally;
the binary performs validation. No shell evaluation or silent replacement of
invalid settings occurs. Standby, the binding check and the optional creator
reader do not receive these newly forwarded settings. The V2 factory and start
block remain fixed; V1-only bootstrap/archive settings remain V1-only. No signer,
notification or broadcast capability is added.

## Dedicated safe-tag provider

A shared range provider can answer `safe` from backends that disagree by one
batch. A later poll then sees a tag behind the certified checkpoint, the reader
records a failed heartbeat and marketplace readiness reports `reader_failed`
until the next poll. The same provider can also publish each new tag later than
the provider the API reads, which shows as `reader_stale_or_behind`.

`BASE_INDEXER_HEAD_RPC_URL` (HTTPS, no credentials in the user part, no
fragment) makes both autonomous readers read only the safe tag from that
endpoint. Logs, exact headers and the latest number still come from the range
provider. With it set, every poll also requires:

- both endpoints report the configured chain ID;
- the tag's block time is at most 300 seconds old and not in the future;
- the certified checkpoint has the same hash on the head provider, in addition
  to the existing hash check on the range provider;
- before the first write of a scan, the head provider still reports the scan
  boundary as safe with the identity the range provider returned.

A tag behind the checkpoint still fails closed with the same typed
observation. A stale tag or a tag that moved behind the boundary is a retryable
hold. A chain or hash disagreement between the providers stops the reader for
operator investigation and never quarantines by itself: only the existing
range-provider hash check may quarantine. No endpoint is substituted when a
read fails. Unset keeps the single-provider behavior and adds no request; a set
but invalid value is a configuration error, never a silent fallback.

Each poll adds three requests in this mode (two chain IDs and one exact
header), and each scan one or two more on the head provider. Qualify both
endpoints at the chosen `BASE_INDEXER_POLL_SECONDS` before any rollout. The API
waits at most 12 seconds for a reader that is only behind, so a poll interval
well under that is needed for the lag blocker to clear within one request.

A legacy cursor without a checkpoint also requires a fresh safe tag and
agreement on its exact block identity before certification. These reads share
the original bootstrap deadline and retry budget. A disagreement leaves the
cursor uncertified and enters the existing bootstrap hold.

Read pacing applies per process and endpoint. Two readers can make requests
concurrently, and API/funding processes have separate capacity needs. A one-second
interval in each child does not establish a shared one-request-per-second quota.
The sleep between polls also does not rate-limit the requests within a poll.
Provider qualification must cover historical log ranges, contract address batches,
headers and event timestamps at the expected combined load. A successful chain-ID
or state read alone does not establish production capacity.

A successful poll after checkpoint revalidation can clear a failed heartbeat
before catch-up completes. This can unblock downstream automatic review signing
under existing financial configuration. Any production rollout must explicitly
control that consequence and verify current obligations before enabling it.
This correction grants no restart, deployment, history rewrite, quarantine
release, signature, payment or new provider authority.

Focused local checks:

```sh
PYTHONPATH=scripts python3 -m unittest scripts.test_recovery_reader_boundary scripts.test_recovery_revision_guard scripts.test_recovery_inventory
bash -n scripts/run-recovery-indexers.sh
```

The process fixtures execute the launcher with a temporary local reader stub;
they verify actual child environments, secret exclusion, fixed identity and
sibling shutdown. They do not exercise a database, live provider or deployed image.

### Grouping child contract addresses on short scans

The dedicated autonomous recovery readers accept `BASE_INDEXER_GROUP_SHORT_SCANS=true` after the operator verifies multi-address log queries on the range provider. For scans of up to 256 consecutive blocks, the reader sends up to 32 child addresses per request. The default and longer scans use groups of ten. The reader checks every returned emitter against its request group. If the provider rejects a larger address group with its filter complexity error (-32201), the reader resumes at the same address with groups of ten for the rest of the scan. A failure at ten or fewer addresses, or a different provider error, stops the scan before the cursor advances. Factory queries, poll interval, request spacing, safe-block identity checks and readiness thresholds stay the same. Set the option to `false` or remove it to restore the previous grouping.
