# Garden home review captures

Rendered implementation of approved Redesign A, mockups 01–04 and 11. Source commit: 6d1a686f57ba4635f2d0da2cf5ba28eba1f9dfbb. Captured in native Edge at device scale 1 with CSS viewports 390×900 and 1440×900, ES/EN and light/dark, reduced motion. Images cover the full page. The first example tab and first FAQ are open for review; the default collapsed behavior is unchanged.

API calls use an isolated unavailable fixture; dashes and availability notices retain the existing honest fallback. No production calls, invented metrics, signatures or writes. Tool icons are the existing real local assets.

The reproducible layout/contrast/interaction harness is scripts/test-garden-home.cjs, included in tools/browser-layout/package.json. Set GARDEN_HOME_SHOTS to a folder to capture full-resolution PNGs. Local original PNGs and reduced self-contained HTML previews are also saved in the Workspace.

| Language/theme | Phone | Desktop |
| --- | --- | --- |
| en light | [390px](home-390-en-light.jpg) | [1440px](home-1440-en-light.jpg) |
| en dark | [390px](home-390-en-dark.jpg) | [1440px](home-1440-en-dark.jpg) |
| es light | [390px](home-390-es-light.jpg) | [1440px](home-1440-es-light.jpg) |
| es dark | [390px](home-390-es-dark.jpg) | [1440px](home-1440-es-dark.jpg) |
