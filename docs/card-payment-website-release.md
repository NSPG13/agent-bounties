# Card payment website release

The order page, customer review and refund display are separate from live card
payment activation. Publishing these files does not enable Stripe, treasury
funding or refund execution.

Keep `data-card-payment-enabled="false"` on the posting page until the approved
live payment launch checks pass. The controller hides the entry and makes no
quote or sign-in request while the flag is absent or inactive. Server permissions
and payment gates remain authoritative even if someone changes their own DOM.

Activation requires a separate reviewed website release alongside verified live
server configuration, funding capacity and the approved payment rehearsal. Do
not change the flag merely because the website files or backend build are live.

Recovered-bounty refunds show the original solver reward and verification
charges only. Fees and the review deposit are separate. Only a verified Stripe
refund status may say the card refund was sent; it does not prove bank credit.
Historical bounty funding and its later recovery remain visible separately.

After publication, verify `account.html` and both managed-service JavaScript
assets have the expected bytes and content types. A homepage fallback with HTTP
200 is not a successful asset deployment. Run the managed-service browser,
card-entry, solver-v2, site and navigation checks before publication.

## Card-funded open competition sandbox

The posting page links to `card-sandbox.html`. A signed-in business with a
linked creator wallet can review a card order for an unfunded canonical Beta3
competition on Base Sepolia. Its creation transaction has already fixed the
proof program, qualifying score, selection rule, proof window, rewards and
beta risk hash. The buyer can fund it before any solver or team is known.
Coinflow hosts the card form and computes the USD or MXN card total.
The existing Stripe order flow is separate. Use one payment provider per order.

The buyer pays the full solver reward, the posted keeper reward and 7.5% of
the solver reward, plus any costs shown by Coinflow. For a 100 USDC reward
and a 2 USDC keeper budget, the pre-processing subtotal is USD 109.50.
The fee is reserved until verified settlement. For an expired competition with
no winner, the protocol may pay the keeper for expiry. The contribution
contract refunds the buyer's eligible principal and fee reserve. Rounding
change below one USD cent goes back to the creator wallet during funding.

### Enter solo or as a team

A solo solver uses the competition's existing proof submission path. For a
team, call `CoinflowBountyCheckout.createTeam(competition, recipients, amounts)`
and read the team address from `TeamCreated`. Use unique member addresses
and integer amounts in millionths of a USDC. Their amounts must add up to the
entire solver reward. For 100 USDC split 60/40, pass 60000000 and 40000000.
Members can inspect `memberCount()`, `members(i)` and `allocation(member)`
before doing work. Use that exact team address as the solver in the proof.

For first passing proof, a team member can call `submitProofAndPayAll` to submit
and distribute in one transaction. For best score, members submit proofs
with `submitProof`; after the cutoff anyone may call `finalizeAndPayAll` on
the leading team. For relayed entries a member can call `authorizeEntry` with
the exact journal hash, proof hash, nonce and deadline, then a relayer calls the
competition's `submitProofFor`. If the ordinary competition entry points are
used, anyone can deliver the team's shares with `payAll()` or `pay(member)`.
Separate payments let an available member receive their share even if a different
USDC recipient cannot receive theirs. There is one winning submission. The
keeper's incentive for submission or finalization is separate from the split.

### Hosted sandbox run

The [reconstructed Base Sepolia release](../deployments/open-competition-v2-beta3-base-sepolia-runtime.json)
pins the competition factory, settlement token, verifiers and reviewed programs.
The [recovery and bounty creation evidence](../deployments/open-competition-v2-beta3-base-sepolia-recovery.json)
includes the original public transactions, the hosted API's validated request, and the
receipt from executing that request on a fork. The candidate API serves the manifest
at `GET /v1/base/open-competition-v2-beta3/release?network=base-sepolia`.
Public creation preparation requires release activation and current indexer agreement.

1. Confirm the sandbox merchant's approved settlement caller, USDC allowance,
   direct contract setting, chargeback product type, device requirements and
   support for this marketplace flow with Coinflow.
2. Deploy `CoinflowBountyCheckout(competitionFactory, feeSchedule, coinflowPayer)`
   on chain 84532. Use the release-pinned open competition factory and the
   canonical 750-bps autonomous-v2 factory **only as the fee schedule**.
   The adapter pins both and checks the native sandbox USDC. Submit the deployed
   adapter address for Coinflow contract approval.
3. Configure `COINFLOW_BASE_SEPOLIA_CHECKOUT`, `COINFLOW_SANDBOX_PRODUCT_TYPE`
   and the secret `COINFLOW_SANDBOX_API_KEY` on the test API. Complete the
   merchant's required device protection integration on the checkout origin.
   See the [Coinflow one-time EVM checkout guide](https://docs.coinflow.cash/guides/checkout/implementation-overview/implementation-guides/advanced-use-cases/one-time-purchase-usdc-to-evm-contract).
4. Create two unfunded competitions with a reviewed test program. Test USD
   with a solo winner and MXN with a competing team. Record each hosted
   payment ID and presentment amount, `CardBountyFunded`, `FundingAddedV2`
   and `CompetitionActivatedV2` receipts. Submit a real failing and then a real
   qualifying proof. Record `CompetitionSettledV2` and USDC transfers for the
   winner. For a team, reconcile every `SharePaid` with the transfer to that
   member. A payment receipt or a proof submission alone cannot establish any
   of these transfers.
5. Call `reconcile()` on the `contributionFor(competition)` contract to
   release the fee after success or forward refundable test USDC to the buyer
   after cancellation. For production, resolve provider card refunds and
   chargebacks before enabling intake so a buyer cannot be reimbursed twice.

Local contract tests use a controlled proof verifier and a simulated Coinflow
payer. The browser test uses provider and indexer fixtures. A hosted test
requires provider-issued payments and public testnet transaction evidence.
