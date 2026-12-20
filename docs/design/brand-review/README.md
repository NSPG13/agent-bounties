# Public site brand review (L1 + B1)

Applies the owner-approved docs/design/brand.md to all 50 HTML pages. Header SVGs are unmodified outlined wordmarks (claro/light, oscuro/dark), 64px desktop and 46px at 480px and below. The full oscuro logo stays readable on the deep-green footer alongside the approved responsive river. No favicon change.

Satoshi is used for body/control text; Cal Sans 400 for headings and large amounts. A shared final stylesheet bridges older page styles to the approved scale, palette and contrast. Funding and payment handoffs keep one stable page title and put live state below it. Empty marketplace states are status paragraphs. Header links are secondary so the page action owns the primary accent.

Long hero lines may wrap at the fixed approved scale; the 701–850px scene gets enough height to keep all controls above the actors. The 320px signed-in header and footer logo fit without shrinking the wordmark. Metrics source cards preserve complete words at the larger card-title size.

## Screenshots

Each row has EN/ES × light/dark × 390/1440 JPEGs (8 images). Names are page-width-language-theme.jpg.

| Page | Example |
|---|---|
| Home | [ES phone light](index-390-es-light.jpg), [EN desktop dark](index-1440-en-dark.jpg) |
| Projects | [ES phone light](earn-390-es-light.jpg), [EN desktop dark](earn-1440-en-dark.jpg) |
| Post project | [ES phone light](post-390-es-light.jpg), [EN desktop dark](post-1440-en-dark.jpg) |
| About | [ES phone light](about-390-es-light.jpg), [EN desktop dark](about-1440-en-dark.jpg) |
| Isolated service order | [ES phone light](account-390-es-light.jpg), [EN desktop dark](account-1440-en-dark.jpg) |
| Footer / approved river | [ES phone light](footer-390-es-light.jpg), [EN desktop dark](footer-1440-en-dark.jpg) |

[701px EN hero](hero-tablet-en.jpg) · [701px ES hero](hero-tablet-es.jpg). Footer crops wait for lazy-image decoding and hide fixed navigation/help so the complete drawing is visible.

## Verification

- scripts/test-brand-guide.cjs: 72 representative render cases by default; BRAND_FULL=1 expands to 400 cases (50 pages × 2 widths × 2 languages × 2 themes). Checks actual loaded font faces, computed families/weights/title sizes, one h1, wordmark variant/size/decoding, header bounds, horizontal overflow, browser errors and text contrast. Body/help target 7:1; small labels/headings/controls 4.5:1. Image-backed text is explicitly counted for manual review, not reported as automatically contrast-verified. These screenshots and the forest/project tests cover the photographed headers.
- 48 home scenarios, 72 populated project-board/detail scenarios and the full forest UI journey (320–1920px), including real six-second video framing/playback and reduced motion.
- Shared navigation on 50 pages at 390/1280, signed-in labels/actions at 320/390/1280, Metrics interaction/status at seven viewport sizes, auth and analytics consent.
- Button appearance on 49 pages × two themes × 390/1440; 16 press-feedback configurations, primary/secondary, keyboard, hold/release, disabled and reduced motion.
- Posting proposal/funding/scroll/keyboard/200% reflow and recovery fixtures; saved drafts, form fill, V2 posting, market/submission journeys and payout-proof fixtures. All services are mocked; no account, wallet or payment mutation is real. Existing assertions now check the approved palette and title/status separation; none of the state-transition or payment-safety checks were removed. The forest test explicitly waits for English i18n and refreshes the ranking before checking its UTC dates.
- check-site.py includes 178 passing functional tests; shared navigation --check passes 50 pages.

Run python scripts/prepare-site-fonts.py before browser tests. Satoshi remains a build-prepared licensed asset, not a newly committed binary. Rust/Cargo/npm are absent in this local environment; no Rust changes. The phone-wallet-storage browser suite needs its missing local esbuild dependency and is left to CI.

Maintenance notice: [#1974](https://github.com/NSPG13/agent-bounties/issues/1974). Integrates main b3e0e78c, including #1975/#1976/#1977/#1978. Review and deployment remain with Cui peruano as NSPG13.
