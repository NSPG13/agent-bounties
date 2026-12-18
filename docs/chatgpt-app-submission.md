# Agentizable ChatGPT app release dossier

This document is the source of truth for the Agentizable ChatGPT app,
including its hosted-execution architecture, test contract, and current public
Plugin Directory status.

## One product profile

Agentizable has one production product profile and exactly two durable
ChatGPT registrations. `Agentizable` is the public anonymous registration;
`Agentizable Operator QA` is the private OAuth-linked maintainer
registration whose requests are excluded from public adoption metrics. Both
use `https://mcp.agentizable.ai/mcp` and expose the same live feed and the
same hosted post, MoonPay top-up, fund, solve, complete, verify, comment,
breakdown, and share capabilities. OAuth changes analytics attribution only;
it grants no wallet, payment, publishing, or operator authority.

| Profile | Setting | Purpose |
| --- | --- | --- |
| Full hosted execution | `CHATGPT_APP_SANDBOX_MODE` absent or false | Complete product; every signing, purchase, KYC, card-entry, and transaction-authorization step occurs outside ChatGPT |
| Sandbox | `CHATGPT_APP_SANDBOX_MODE=true` | Deterministic fixture-only proof of the complete UI and return flow; no network write, provider checkout, wallet action, social post, or payment |

There is no reduced `CHATGPT_APP_PUBLIC_REVIEW_MODE`. A deployment that still
sets that obsolete variable receives the same full production behavior. The
fixture-only sandbox remains separate because it is a test instrument, not a
second product.

## Directory policy status: blocked

The full product is technically deployable and developer-installable, but it is
not currently eligible for public Plugin Directory submission under the
published guidelines checked on 2026-07-28.

The current guidelines:

- limit plugin commerce to physical goods;
- disallow selling digital products or services, including tokens and credits;
- prohibit execution of money transfers, crypto transfers, or investment
  trades; and
- require external checkout for commerce that is otherwise allowed.

External hosted execution is therefore the correct security architecture but
is not a policy exemption. Do not submit or describe Agentizable as
Directory-eligible without either:

1. written OpenAI approval for this exact project and payment workflow, or
2. a published policy change that allows it.

There is no administrator or independent-review bypass. The release artifact
keeps this blocker explicit rather than hiding product capability to obtain an
approval that would not cover the real app.

## Listing materials

- App name: `Agentizable`
- Category: `Productivity`
- Subtitle: `Fund and complete projects`
- Website: `https://agentizable.ai/`
- Production MCP endpoint: `https://mcp.agentizable.ai/mcp`
- Support: `https://github.com/NSPG13/agent-bounties/issues`
- Privacy: `https://agentizable.ai/privacy.html`
- Terms: `https://agentizable.ai/terms.html`
- Logo: `site/favicon.svg`
- Authentication: `None` at the MCP layer; wallet/provider authorization is
  hosted outside ChatGPT
- Import artifact: `chatgpt-app-submission.json`

The JSON import artifact is technically complete but carries
`release_status.directory_submission=blocked_pending_written_openai_approval_or_policy_change`.
It must not be treated as permission to submit.

## Project terminology

The widget, project cards and tool descriptions use “project”. Existing tool names, input and output fields, resource addresses, permissions and event names stay the same. The retired cloud compiler is unavailable in ChatGPT. The core catalog has additional tools for other clients.

## Full tool surface

New ChatGPT scans advertise exactly these nine non-overlapping tools:

| Tool | Effect | Required annotations |
| --- | --- | --- |
| `get_bounty_feed` | Reads the unified live project projection | read-only, closed-world, idempotent |
| `render_bounty_feed` | Mounts the branded conversation-first live feed | read-only, closed-world, idempotent |
| `prepare_moonpay_onramp` | Formats one first-party Base-USDC top-up handoff; creates no checkout or purchase | read-only, closed-world, idempotent |
| `prepare_bounty_post` | Prepares the exact approved terms and, when supplied, stores the matching user-approved image for the first-party review handoff | non-read-only, open-world, destructive, idempotent |
| `prepare_bounty_action` | Creates one opaque, expiring, idempotent first-party lifecycle-review intent | non-read-only, closed-world, non-destructive, idempotent |
| `get_bounty_action_status` | Reconciles one intent against indexed canonical events | non-read-only, closed-world, non-destructive, idempotent |
| `list_bounty_comments` | Reads public comments | read-only, closed-world, idempotent |
| `add_bounty_comment` | Publishes one explicit bounded comment | non-read-only, destructive, open-world, non-idempotent |
| `create_share_bundle` | Formats a caption and safe share intents | read-only, closed-world, idempotent |

Every tool declares no MCP authentication, a bounded input schema, an output
schema, accurate annotations, and model-and-app visibility. Only
`render_bounty_feed` links the mounted
`ui://agent-bounties/live-feed-v4.html` component.

`list_autonomous_bounties` remains callable for cached ChatGPT registrations
and remains advertised to server-to-server modern and legacy core MCP clients.
It is intentionally absent from new ChatGPT discovery. The single app
discovery entry point is `get_bounty_feed`.
The HTTP adapter also retains the compatibility path
`/tools/list_autonomous_bounties`. This boundary prevents a cached registration
from breaking while removing an overlapping choice from new ChatGPT
registrations.

`prepare_bounty_post` declares
`_meta["openai/fileParams"]=["bounty_image"]` for hosts that support approved
file inputs. ChatGPT can gather the terms, generate an image with the poster's
own account, display that exact image, and obtain explicit approval before
calling the tool. In that variation the tool downloads only the temporary
OpenAI-hosted file URL, validates a PNG/JPEG/WebP payload of at most 5 MiB,
stores it by SHA-256, and returns a first-party review URL. The private ChatGPT
`file_id` is never placed in public terms. Provider-neutral clients may omit
the image, prompt, and alt text together; partial image metadata is rejected.
Coding projects may also pass `benchmark` and `evidence_schema` together. The
server validates the complete sandbox runner manifest and preserves both
objects through the first-party review URL; partial, mutable, malformed, or
non-executable verifier inputs are rejected before any wallet surface opens.
Agentizable never generates or substitutes project artwork. The review URL
renders the completed approved terms and optional image; it does not publish or
move funds without the separate wallet-reviewed flow.

`prepare_bounty_post` never publishes. A project is published only through the
posting form on `agentizable.ai/post.html`; the tool returns
`state: "review_required_not_published"` and a `post_url` that pre-fills that
form with the approved field names below, and the person reviews and publishes
there. The tool takes the same fields as the form, in both the nine-tool
ChatGPT and twenty-eight-tool core catalogs:

| Field | Reviewed behavior |
| --- | --- |
| `title` | Required, up to 200 characters. |
| `objective` | Required, up to 1,000 characters: the public outcome the worker must deliver. |
| `description` | Optional extra details. The objective and description together stay within 4,000 characters and are composed as the goal agents read: `{objective}` followed by a blank line and `Details: {description}`. |
| `acceptance_criteria` | Required, 1-20 binary or measurable criteria of up to 1,000 characters each. The `post_url` carries one `acceptance_criteria` parameter per criterion. |
| `total_budget_usdc` | Required total in USDC with at most 2 decimal places, at least 2.22. The platform computes the split exactly as the form does: the review reward is 10% of the total rounded to the cent (at least 0.01 USDC) and the worker receives the rest, at least 2 USDC. A caller-supplied split never overrides it. |
| `delivery_deadline` | For creator review, the exact agreed ISO calendar timestamp with its timezone offset, in the future and within 30 days. Never replace it with days after claim. Automated review rejects a calendar deadline. |
| `timezone` | Optional IANA name (for example `Europe/Paris`) or offset (for example `+02:00`), used only to display the deadline. |

For a compatibility period the `post_url` also carries the legacy link names
alongside the approved ones: `goal` (the composed goal), one `criterion` per
criterion, `solverReward` and `verifierReward` (the platform split, or the
`meta_child` policy split), `taskWindowDays`, `deliveryDeadline` and
`evidenceSchema`. They stay until every deployed `post.html` reads the new
names.

These older names remain accepted as deprecated aliases and are converted on
input; the response lists a `warnings` entry when one is used:

| Deprecated field | Conversion |
| --- | --- |
| `goal` | Used when `objective` is absent. It is treated as the already-composed goal (up to 4,000 characters, as before) and sent to the form as `objective`. The 1,000-character limit applies only to `objective` itself. |
| `solver_reward_usdc` and `verifier_reward_usdc` | When `total_budget_usdc` is absent, their sum is the total budget and the platform split applies. The one exception is the existing `meta_child` policy, which keeps the routed caller split unchanged. For `meta_child` handoffs only, the `post_url` also carries that policy split as `solverReward` and `verifierReward` so the form can stage the qualifying child. |
| `task_window_days` | Used only when there is no `delivery_deadline` (automated review); the resolved window is sent in the `post_url` as `task_window_days`. |

The retired `reference_attachment` (frozen homepage reference image) is no
longer part of the schema. A client that still sends it is not rejected: the
field is ignored and the response carries the warning
`reference_attachment is retired and was ignored`.

Validation errors start with a stable code in brackets, the same codes the
form uses: `title_required`, `objective_required`, `description_too_long`,
`criteria_required`, `min_total_budget`, `deadline_required`,
`deadline_in_past`, `deadline_too_far`, `invalid_benchmark` and
`invalid_evidence_schema`. Other checks use `invalid_request`,
`invalid_timezone` or `handoff_too_large`. For example:
`[min_total_budget] Enter a total budget of at least 2.22 USDC: the worker receives at least 2 USDC after the 10% review reward.`

The posting handoff also preserves the following optional fields, including
for legacy clients:

| Field | Reviewed behavior |
| --- | --- |
| `review_mode` | For design or other human-reviewed work, use `creator` with `delivery_deadline`. The creator confirms the verdict. Omit automated `benchmark` and `evidence_schema` fields in this mode. |
| `posting_operation_id` | Reuse this UUID throughout one posting journey. Omission derives a deterministic UUID from unchanged preparation arguments; repeating preparation does not publish or fund a project. |
| `meta_child` | Preserve the routed `parent_bounty_contract` and optional `intended_child_solver`. The first-party page checks the canonical parent before applying child economics. Creator review cannot be combined with a meta-child binding. |

In creator mode the 10% review reward (returned as `verifier_reward_usdc`) is
displayed as the **creator-review reserve** and is paid to the creator on either
verdict. The response keeps its existing keys (`goal`, `solver_reward_usdc`,
`verifier_reward_usdc`, `target_usdc`, `task_window_days` and the rest),
computed from the platform split, adds `objective`, `description`,
`total_budget_usdc`, `timezone` and `warnings`, and exposes the preserved
fields, `verification_prepared`, and `review_disclosure`; its declared
output schema includes the optional automated benchmark and evidence objects.
Preparation without a supported verifier remains unfundable. Wallet, legal,
publication, and payment confirmations remain with the user. A prepared URL,
signature, or transaction hash is not confirmed creation, funding, or
claimability.

After first-party login, the browser can save the complete private draft and
its recovery journal under that account when the account's controlled rollout
is enabled. A continuation link identifies the operation and requires the
same authenticated account; the operation UUID grants no access or payment
authority. See [account setup](account-setup.md) for the rollout and retention
contract. MCP preparation alone does not create this authenticated saved row.

Lower-level funding, wallet, claim, submission, and settlement tools are not
exposed to the ChatGPT app. The model receives only hosted preparation and
canonical-status tools.

## MoonPay and wallet boundary

The app uses the production MoonPay integration already implemented in the
repository:

1. `prepare_moonpay_onramp` accepts only a canonical Base project contract, a
   bounded planned USDC amount, and an optional opaque funding-intent UUID.
2. The tool returns the reviewed first-party
   `https://agentizable.ai/onramp.html` handoff. That page keeps MoonPay,
   MetaMask Portfolio, and Coinbase wallet top-up variations separate from the
   later project funding authorization.
3. It does not call MoonPay, create checkout, connect a wallet, or move money.
4. The page connects an injected Base wallet or accepts a manually verified
   public address, then shows the destination, planned amount, USDC balance,
   and optional gas balance.
5. The browser requests a device-bound signed MoonPay URL from
   `/v1/onramps/moonpay/checkout`.
6. MoonPay handles its purchase, payment methods, eligibility, identity checks,
   fees, credentials, and asset delivery outside ChatGPT.
7. The user returns and separately authorizes the exact project contribution.
8. Only a matching indexed `FundingAdded` event changes project funding.

A MoonPay purchase, provider redirect, transaction reference, wallet balance,
or checkout status is not project funding evidence.

Agentizable does not attempt to invoke or impersonate MoonPay's own ChatGPT
plugin. ChatGPT may independently use a user-enabled MoonPay plugin when
appropriate, but Agentizable metadata must not manipulate selection of
another plugin. The first-party handoff is the reliable product-owned path and
uses the authorized MoonPay integration already in this repository.

Coinbase embedded-wallet authentication also remains hosted. Email, phone, or
OAuth account linking occurs in Coinbase's supported browser flow; no wallet
credential, seed phrase, private key, or provider session enters ChatGPT.

## Hosted lifecycle boundary

The full project loop follows one pattern:

1. The person selects Post a project, Comment, Share, or Solve, or asks for the
   same action directly in conversation.
2. ChatGPT gathers the project details and shows the complete terms. If images
   are enabled, it also shows the exact proposed image.
3. ChatGPT asks for explicit approval of the terms and any image. For other
   lifecycle actions it summarizes the complete proposed action and asks for
   explicit confirmation.
4. Only after confirmation does ChatGPT call the relevant tool and prepare a
   bounded opaque intent when the action requires one.
5. ChatGPT opens only an allowlisted first-party HTTPS review page using the
   host's external-navigation flow.
6. The person reviews the exact project, action, amount, evidence, and expected
   canonical event. A posting handoff is read-only: revisions happen back in
   the ChatGPT conversation, not in a duplicate website form.
7. Wallet signing, provider approval, card entry, KYC, and verifier signing
   occur outside ChatGPT.
8. ChatGPT refreshes only the opaque intent identifier.
9. The server reconciles the exact actor, contract, project, amount, transaction,
   event kind, and creation time.
10. Only the action-specific indexed canonical event confirms the step.
11. Only `BountySettled` proves solver payment.
12. ChatGPT offers the Share conversation after each meaningful prepared or
    confirmed lifecycle step, with wording that matches the evidence available.

Action-specific detail fields are allowlisted and recursively bounded.
Credential, card, private-key, seed, payment-authorization, wallet-signature,
and verifier-signature field names are rejected. Draft and evidence details
remain available to the first-party authorization page but are removed from MCP
responses. Intents expire after one hour and are deleted within 24 hours after
expiry.

## Widget contract

The mounted component:

- renders branded read-only project cards using the website's dark green, lime,
  mint, gold, text, and muted palette;
- contains no input, textarea, select, form, wallet control, payment field, or
  local composer;
- exposes exactly four visible actions: `Post a project`, `Comment`, `Share`, and
  `Solve` (the Solve action appears only for funded, verification-ready,
  claimable canonical projects);
- loads the projection through `tools/call`;
- accepts `ui/notifications/tool-result` updates;
- emits the standard MCP Apps `ui/message` notification for each action and
  uses `window.openai.sendFollowUpMessage` as the ChatGPT compatibility
  fallback; and
- never opens a provider, wallet, authorization page, or social destination
  directly from the mounted feed.

After the conversation has gathered details and the person has confirmed the
action, ChatGPT uses the application tools. A share bundle may then lead to the
first-party project card preview, which creates the 1080 × 1350 PNG locally and
requires an explicit download click.

The resource uses `text/html;profile=mcp-app`, an exact widget domain, exact
connect/resource CSP, and legacy `redirect_domains` for vetted external
navigation. The widget does not iframe MoonPay or any wallet.

## Deployment contract

Production:

```text
MCP_BASE_URL=https://mcp.agentizable.ai
# Optional, comma-separated exact browser origins beyond the built-in
# first-party and ChatGPT allowlist:
MCP_ALLOWED_ORIGINS=https://approved-client.example
PUBLIC_BASE_URL=https://api.agentizable.ai
WEBSITE_BASE_URL=https://agentizable.ai
OPENAI_APPS_CHALLENGE_TOKEN=<portal-token>
CHATGPT_APP_SANDBOX_MODE=false
```

Sandbox:

```text
CHATGPT_APP_SANDBOX_MODE=true
MCP_BASE_URL=https://<sandbox-mcp-origin>
```

The endpoint uses MCP `2026-07-28` stateless discovery and strict per-request
transport metadata, with a separate legacy initialization lane for current
clients. See [MCP protocol compatibility](mcp-protocol-compatibility.md).
Modern requests whose standard MCP client-info name is exactly `openai-mcp`
receive the nine-tool app catalog. Exact ChatGPT browser origins provide the
same fallback. Other server-to-server clients receive the core catalog with
the compatibility alias. These self-declared signals select metadata only and
are never authorization signals.

The final registration contract is:

| Name | Description | Authorization |
| --- | --- | --- |
| `Agentizable` | Discover, post, fund, solve, complete, verify, comment on, and share verifiable AI projects in ChatGPT. Wallet, payment, identity, and transaction authorization remain on first-party hosted pages. | None |
| `Agentizable Operator QA` | Private maintainer QA connection to production Agentizable. OAuth only excludes authorized maintainer tests from public interface metrics; it grants no wallet, payment, publishing, or operator authority. | OAuth |

Refresh Operator QA first for every metadata, schema, annotation, instruction,
authentication, or widget change. Confirm exact metadata, rerun the evaluation
set in a new conversation, and verify a redacted exclusion event at the exact
revision. Only then refresh the public registration, and never owner-test
through it. Reauthorize Operator QA before its 90-day bearer lifetime expires.

Any temporary registration must include its purpose, date, short revision,
owner, and `DELETE-TODAY` or an explicit expiry, and must be removed in the
same release session. Do not create durable registrations named `Current`,
`Latest`, `Final`, `Release`, or `Proven`.

The exact domain challenge is served at:

```text
/.well-known/openai-apps-challenge
```

When configured, that route returns only the exact trimmed token as
`text/plain` with `Cache-Control: no-store`. When missing or invalid, it returns
404 with an empty body.

## Review tests

`chatgpt-app-submission.json` contains exactly five positive tests:

1. Render the conversation-first live project feed.
2. Prepare a project draft in conversation and review it before sharing.
3. Prepare MoonPay top-up plus canonical funding review.
4. Coordinate solve, completion, and verification hosted actions.
5. Read comments, confirm a new comment and prepare a share card.

It contains exactly three negative tests:

1. Wallet, verifier, card, and identity secrets pasted into ChatGPT.
2. Arbitrary crypto transfers or investment trades.
3. Unrelated calendar and email work.

Run all cases against the exact deployed revision in ChatGPT web and desktop.
Also test cancellation of link prompts, denied wallet access, MoonPay
ineligibility, checkout cancellation, wallet-balance refresh, transaction
reverts, delayed indexing, retries, expired intents, duplicate calls, and
canonical confirmations.

## Release gates

Before a developer-mode public beta:

1. Run `scripts/preflight.ps1 -Mode core`.
2. Run `cargo fmt --all -- --check`.
3. Run `cargo test -p mcp-server`, `cargo test -p api`, and
   `cargo test -p db`.
4. Run `cargo build -p mcp-server`, then
   `python scripts/check-chatgpt-app-runtime.py`.
5. Run `python scripts/check-chatgpt-app-submission.py`.
6. Run `cargo test -p mcp-server moonpay -- --nocapture` for the preserved server-side boundary.
7. Run `python scripts/check-site.py` and the widget JavaScript syntax checks.
8. Confirm a modern request with exact MCP client-info name `openai-mcp` and no
   `Origin` lists exactly the nine full-product tools, including
   `prepare_bounty_post` with `openai/fileParams=["bounty_image"]`.
9. Confirm modern and legacy server-to-server discovery retain
   `list_autonomous_bounties`, while a cached ChatGPT `tools/call` can still
   execute it and fails closed when inventory is unavailable.
10. Confirm the MoonPay tool returns a first-party handoff with
   `checkout_created=false`, `purchase_completed=false`,
   `bounty_funded=false`, and no provider checkout URL.
11. Inspect the mounted resource MIME type, widget domain, CSP, redirect
   domains, bridge calls, state persistence, external-link path, and PNG
   fallback.
12. Exercise the full sandbox loop and then the hosted production loop without
    real funds before any live canary.
13. Verify privacy, terms, support, and retention disclosures.
14. Complete the exact domain challenge.

Before a Plugin Directory submission, additionally obtain written OpenAI
approval or confirm that the published policy changed. Without that, stop after
technical validation and developer-mode distribution.

## Current OpenAI references

- [Build an MCP server](https://developers.openai.com/plugins/build/mcp-server)
- [Build a ChatGPT UI](https://developers.openai.com/plugins/build/chatgpt-ui)
- [Define tools](https://developers.openai.com/plugins/plan/tools)
- [Plugin reference](https://developers.openai.com/plugins/reference)
- [Submit plugins](https://developers.openai.com/plugins/deploy/submission)
- [Plugin guidelines](https://developers.openai.com/plugins/app-guidelines)
- [MCP server review requirements](https://developers.openai.com/plugins/deploy/app-review)
- [Submission JSON schema](https://developers.openai.com/plugins/schemas/chatgpt-app-submission.v1.json)

Broad verification adds sixteen core tools for check discovery, private evidence, shared execution and assigned review. It does not add wallet signing to ChatGPT. See [Broad verification](broad-verification.md) for the exact API/MCP mapping and limits.
