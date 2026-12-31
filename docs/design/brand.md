# Agentizable brand guide

Status: approved by the owner (Ailyn, Dec 19, 2026). The visual version is in the owner's design canvas, page "Guía de marca".
It applies to the public site and to the Workspace. New screens follow it. Where existing CSS disagrees, the CSS changes.

## 1. Logo

Files: `site/assets/brand/`

| File | Use |
|---|---|
| `agentizable-wordmark-{claro,oscuro,verde}.svg` | Headers (site and Workspace). No bottom rule. |
| `agentizable-logo-{claro,oscuro,verde}.svg` | Large uses: footer, social cards, documents. Has the gold rule with the green diamond. |
| `agentizable-icon-claro.svg`, `agentizable-icon-oscuro.svg` | The icon: the A with its plant, in one color like the word (owner, Dec 29, 2026). Sign-in and posting dialogs. `site/favicon.svg` is the same drawing on a green tile with a thicker plant, for browser tabs. |
| `agentizable-a-oscuro.svg` | Earlier A with the gold letter. Not used. |

- `claro` (dark letters) goes on light backgrounds (#f3efe2). `oscuro` (cream letters) goes on every dark background, the deep green footer (#173322 / #18341f) included. `verde` (dark letters) is only for the lime brand color (#8ee46b) as background; never on dark green, where its letters disappear.
- Wordmark height: site header 40 px at widths up to 370 px, 46 px from 371 to 480 px, and 64 px above 480 px. Workspace app bar 52 px, 44 px on phones; Workspace signed-out start 64 px. Never below 40 px: under that, "gentizable" gets too small.
- The A has the same color as the rest of the word (owner, Dec 28, 2026): #173322 in `claro`, #efe8d6 in `oscuro`, #07110c in `verde`. Only the plant, its small dot and the rule keep their own colors.
- Never recolor it, stretch it, add effects, or rebuild it with live text. The letters are outlined paths.
- The SVGs use a mask with id `stem-foot-mask`. If you inline two copies on one page, rename the id in one of them, or load the files with `<img>`.
- The alt text is "Agentizable", and the logo links to the home page.

## 2. Typefaces

| Family | Use | Weights |
|---|---|---|
| Cal Sans | Titles, big numbers (amounts). Never paragraphs. | 400 only |
| Satoshi | Everything else, in the Workspace too: text, buttons, labels, menus, forms. | 400, 500, 700 |
| Monospace (`ui-monospace, "Cascadia Mono", Consolas, monospace`) | IDs, wallet addresses, hashes, code | 400 |

Both font files are served from the site (`/assets/fonts/`). The Workspace loads the same files, so it stops using system fonts.

## 3. Type scale (desktop / phone)

Sizes grow and shrink with the screen (owner, 2026-12-29). Write every size, space and icon in rem; the px in this guide are the size at a 16 px root (divide by 16 for the rem). One rule on `html` sets the root: about 17 px on phones and tablets, 19 px at 1280, 20 px at 1440, 24 px at 1920 and 30 px at 2560. Keep px only for 1–2 px lines and for media query limits.

The site and the Workspace use five sizes and no others (owner, 2026-12-30): 80, 44, 26, 18 and 16 px; on phones 40, 32, 22, 17 and 15 px. Write them with the `--brand-*` variables, never as a number in a page's own styles. Text is 400; buttons and labels are 700. Every Cal Sans title has the same letter-spacing, .015em, never a negative one.

| Level | Use | Family, weight | Size | Line height | Color |
|---|---|---|---|---|---|
| Hero | Home page main title, one only (56 px on tablets) | Cal Sans 400 | 80 / 40 px | 1.1 | ink (one highlighted phrase in accent) |
| Page title (h1) | Names the place you are in. One per screen. Same size as a section title. | Cal Sans 400 | 44 / 32 px | 1.1 | ink |
| Section title (h2) | Each block in a page, the home statement, big numbers | Cal Sans 400 | 44 / 32 px | 1.15 | ink |
| Card title (h3) | Cards, steps, panels, form questions | Cal Sans 400 | 26 / 22 px | 1.2 | ink |
| Eyebrow | Category above a title. Always smaller than the title. | Satoshi 700, uppercase, letter-spacing .14em | 16 / 15 px | 1.3 | label (gold) |
| Lead | The sentence that explains the title | Satoshi 400 | 18 / 17 px | 1.5 | muted |
| Body | Paragraphs, descriptions | Satoshi 400 | 18 / 17 px | 1.5 | ink |
| Status | States such as "No projects are open right now". Never a title. | Satoshi 400 | 18 / 17 px | 1.5 | muted, with a small gold dot |
| Help / footer | Small notes, dates, legal | Satoshi 400 | 16 / 15 px | 1.5 | muted |
| Button | Button labels | Satoshi 700 | 18 / 17 px | 1 | per button |
| Technical | IDs, wallets, hashes | Monospace 400 | 16 / 15 px | 1.5 | muted |

## 4. Hierarchy rules

1. One large title per screen, and it names the place. Example, Workspace start: the eyebrow "Workspace", the title "Projects open for work" / "Proyectos disponibles para trabajar", then the status line "No projects are open right now" / "No hay proyectos abiertos ahora".
2. A state is never a title. It goes under the title in Status style.
3. The eyebrow is always smaller than the title. It only names the category or section, and never carries the main message.
4. Bright green appears once per screen: one highlighted phrase and the primary button.
5. Gold is only for eyebrows and ornaments. Never for paragraphs or buttons.
6. At most 3 type sizes per card: card title, body, help.

## Motion (owner, Dec 28, 2026)

- Footer river: only the water moves. Each water line draws itself with the current, stays a moment and flows away. The tree and the big stones stay still. Two guinea pigs in the same line live there (owner, Dec 31): one hops across on two stones, leaves prints that fade from the back and turns around facing us; the other pulls whole leaves off the right-hand plant and eats them.
- Cursor: a firefly with a blinking yellow-green light, on computers with a mouse only, on the site and in the Workspace. Over any button or drop-down it flies around the button's edge while a small dot marks the click point. Text fields, open lists and disabled controls keep the normal cursor.
- With reduced motion the river and the guinea pigs stand still and the cursor is the normal one.

## 5. Colors

Token names are shared: site `--ab-*` / `--garden-*` and Workspace `--*` map to these.

| Token | Light | Dark | Use |
|---|---|---|---|
| bg | #f3efe2 | #0c1610 | Page background |
| card | #fbf8ef | #16241b | Cards and panels |
| soft | #ebe5d2 | #101d15 | Secondary areas |
| ink | #173322 | #efe8d6 | Titles and text |
| muted | **#3a4a37** (was #4a5a46) | #c2baa4 | Lead, status, help. In the light theme there is no lighter grey: #6a7566 is retired. |
| label | #5e4311 | #d8b46a | Eyebrows |
| accent-text | #245028 | #8ee46b | Highlighted phrase, links |
| plant | #3f8a3a | #8ccd69 | Plants, icons, outlines of icon buttons |
| gold | #a8823a | #c9a25a | Ornament lines |
| line | #d6c9a8 | #5b543d | Dividers only. Not for button borders in dark: use plant or gold. |

Brand colors, the same in both themes:

| Token | Value | Use |
|---|---|---|
| lime | #8ee46b | Primary button background |
| cta-base | #2f7a27 | Primary button bottom edge (inset 0 -5px 0) |
| on-accent | #07110c | Text on lime (12.3:1) |
| glow | #52dde3 (core #7ce7ee) | New: the light of the hero arches. Only for the press flash. Light theme ring: #137f86 |

Contrast: body and help text at least 7:1 on bg/card, small labels at least 4.5:1, borders and icons at least 3:1.

## 6. Buttons

- Primary: lime background, on-accent text, `box-shadow: inset 0 -5px 0 #2f7a27`. Only one per screen, besides the Join/Account button in the header, which is always green.
- Secondary: transparent, 1.5px ink border, ink text.
- Pressed (both kinds): `translateY(3px)` for the primary (inset edge 5px → 2px), plus a glow flash of about 250 ms: `0 0 0 2px var(--glow-ring), 0 0 18px var(--glow)`.
- `prefers-reduced-motion: reduce`: no movement and no animation. Only the static ring shows while pressed.
- Focus: a visible 2px outline in accent-text (light) or lime (dark).
