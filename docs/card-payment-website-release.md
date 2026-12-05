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

## Card-funded USDC escrow sandbox

The **Test escrow funding on Base Sepolia** link on the posting page opens
`card-sandbox.html`. A signed-in creator can fund an existing, unfunded
autonomous-v2 bounty from a test card charging USD or MXN. The creator's linked
wallet must own the bounty. The verifier must work independently of a managed
Stripe order. Coinflow hosts the card form and quotes FX and payment costs.
The native Stripe Checkout and Coinflow checkout are separate purchases. Use
one rail per order.

To run the hosted test, create an Agentizable sandbox merchant and enable
one-time card purchases with direct EVM contract settlement on Base Sepolia.
Confirm the provider's settlement caller and full USDC allowance with Coinflow.
Deploy `CoinflowBountyCheckout(factory, coinflowPayer)` on Base Sepolia using
the configured 750-bps factory and native sandbox USDC. Whitelist the adapter
and preview origin in the merchant dashboard. Set `COINFLOW_SANDBOX_API_KEY` and
`COINFLOW_BASE_SEPOLIA_CHECKOUT` in the preview API's secret settings. The API
only calls Coinflow's sandbox and the contract only deploys on chain 84532.
See the [Coinflow integration guide](https://docs.coinflow.cash/guides/checkout/implementation-overview/implementation-guides/advanced-use-cases/one-time-purchase-usdc-to-evm-contract).

Create two independent unfunded test bounties with published verification
terms. For each, open the test page with `?bountyContract=0x…`, review the
breakdown, and pay with the provider's test card, once in USD and once in MXN.
Record the provider payment ID, card amount and currency, confirmed
`FundingAdded`, and verified `BountySettled` and fee events. A provider
receipt alone cannot establish escrow funding. The linked buyer never has to
advance USDC. Local browser fixtures and Foundry tests cover these steps
separately.

On sandbox cancellation, anyone may call `forwardRefund()` on the address
returned by `contributionFor(bounty)` to send test USDC to the creator wallet.
This does not issue a card refund. Production requires a provider-approved
refund-to-card and chargeback reconciliation flow that prevents paying both
ways. Merchant approval and the marketplace tax treatment also remain open.
