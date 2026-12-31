# Approved footer river (R1)

Selected by Ailyn in her private review: **contour options 1 + 3, arranged like her photograph, with a small plant added on the left bank**. Her final confirmation was “si, se queda esa imagen”. Earlier CEO sketches and the painted landscape alternatives are superseded.

The initially approved image is [approved-river.png](approved-river.png). The owner then requested a larger drawing filling the green footer space, with separate horizontal desktop and vertical phone versions, and one connecting water contour below the upper cascade. The current compositions incorporate those refinements: [desktop](approved-river-desktop.png), [phone](approved-river-movil.png). Her personal photograph is not included. The stream descends from the back right toward the front left; the angular boulder and forked tree are on the right, with a small plant on the left.

## Current footer

The shared footer uses [river-wide.svg](../../../site/assets/ornaments/river-wide.svg) and [river-phone.svg](../../../site/assets/ornaments/river-phone.svg) up to 700 px. Both keep the original canvas sizes. All strokes use the dark-surface plant green `#8ccd69`. The middle pool starts at the left foot of the stone shelf and curves back towards the lower falls. The reflection uses the same ink. Run `node scripts/test-garden-home.cjs` to check the responsive sources and two columns of links.

## Guinea pigs (Dec 31)

Ailyn chose option 4, "Cruza por las piedritas". Do not edit the two published SVG files by hand: the line art is in [river-wide-base.svg](river-wide-base.svg) and [river-phone-base.svg](river-phone-base.svg), and `node docs/design/footer-river/build-guinea-pigs.cjs` adds the stones and the guinea pigs and writes both files. Positions for each drawing are at the top of that script. It is all CSS inside the SVG, because the footer shows it as an image. After a change, raise `?v=` in `scripts/templates/site-footer.html` and run `python3 scripts/sync-site-navigation.py`. `node scripts/test-firefly-cursor.cjs` checks that the files match the script and that everything stands still with reduced motion.

## Previous PNG implementation

The two responsive compositions use the approved line style and scene elements; their separate PNG exports preserve those compositions' geometry. Only the cream background and ink colors are adapted for their surface; these are raster exports, not vector recreations. `footer-stream-{desktop,movil}-light.png` uses plant `#3f8a3a` and gold `#a8823a` for cream surfaces. The corresponding `-dark.png` exports use plant `#8ccd69` and gold `#c9a25a`. All four exports have transparent backgrounds and preserve the separate gold reflection. The background mask excludes bright cream from the gold ink to avoid a faint rectangular backdrop.

The shared footer stays deep green in both site themes, so it uses the bright dark-surface export in both. The lighter ink would have only 3.20:1 against that green; bright ink keeps the fine strokes readable. The light-surface asset is available for cream uses.

The old leaf is replaced in `scripts/templates/site-footer.html`. The logo and river share a flexible column in normal document flow, keeping the illustration clear of the links on phones and desktops. The illustration grows to 720 px on desktop and the full available phone width. A native picture source selects the 1086×1448 portrait at widths up to 700 px; larger screens use the 1672×941 landscape. It is decorative (`alt=""`, `aria-hidden="true"`), lazy loaded, and has explicit dimensions for each source. Generated footers resolve the asset from both root and nested pages. The shared stylesheet cache key is v13.

## Review captures

These are isolated local renders of the actual footer. Network/API reads use unavailable fixtures; no account, wallet or payment writes occur. Both languages and themes are selected using the site's persisted settings. The existing floating tour control remains visible.

| Language/theme | 390 px | 1440 px |
| --- | --- | --- |
| EN light | [phone](review/footer-390-en-light.jpg) | [desktop](review/footer-1440-en-light.jpg) |
| EN dark | [phone](review/footer-390-en-dark.jpg) | [desktop](review/footer-1440-en-dark.jpg) |
| ES light | [phone](review/footer-390-es-light.jpg) | [desktop](review/footer-1440-es-light.jpg) |
| ES dark | [phone](review/footer-390-es-dark.jpg) | [desktop](review/footer-1440-es-dark.jpg) |

Eight configurations passed on the home and a nested installation page (16 page checks): correct language/theme, decoded responsive source and orientation, large display width (at least 600 px on desktop and available phone width), transparent background, green and gold strokes, no old leaf, no overlap with logo/links, and no horizontal overflow. Shared navigation and site contract checks also pass.

The broader navigation suite initially failed an existing metrics fixture (`—` rather than `3` funded opportunities). An isolated reproduction serving `metrics.html` and `forest-ui.css` from unchanged main reproduced it. The fixture omitted the canonical competition index and served it a 503. The test now supplies `{ids: [], before: null}` for that read; production metrics logic and assertions are unchanged.
