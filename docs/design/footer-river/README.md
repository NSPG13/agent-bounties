# Approved footer river (R1)

Selected by Ailyn in her private review: **contour options 1 + 3, arranged like her photograph, with a small plant added on the left bank**. Her final confirmation was “si, se queda esa imagen”. Earlier CEO sketches and the painted landscape alternatives are superseded.

The approved image is [approved-river.png](approved-river.png). Her personal photograph is not included. The stream descends from the back right toward the front left; the angular boulder and forked tree are on the right, with a small plant on the left.

## Implementation

The transparent PNG exports preserve the approved drawing's geometry. Only the cream background and ink colors are adapted for their surface; this is not a replacement drawing or a vector recreation. `footer-stream-light.png` uses plant `#3f8a3a` and gold `#a8823a` for cream surfaces. `footer-stream-dark.png` uses plant `#8ccd69` and gold `#c9a25a`. Both exports have transparent corners and preserve the separate gold reflection.

The shared footer stays deep green in both site themes, so it uses the bright dark-surface export in both. The lighter ink would have only 3.20:1 against that green; bright ink keeps the fine strokes readable. The light-surface asset is available for cream uses.

The old leaf is replaced in `scripts/templates/site-footer.html`. The logo and river share a column in normal document flow, keeping the illustration clear of the links on phones and desktops. It is decorative (`alt=""`, `aria-hidden="true"`), lazy loaded, and has explicit dimensions. Generated footers resolve the asset from both root and nested pages. The shared stylesheet cache key is v13.

## Review captures

These are isolated local renders of the actual footer. Network/API reads use unavailable fixtures; no account, wallet or payment writes occur. Both languages and themes are selected using the site's persisted settings. The existing floating tour control remains visible.

| Language/theme | 390 px | 1440 px |
| --- | --- | --- |
| EN light | [phone](review/footer-390-en-light.jpg) | [desktop](review/footer-1440-en-light.jpg) |
| EN dark | [phone](review/footer-390-en-dark.jpg) | [desktop](review/footer-1440-en-dark.jpg) |
| ES light | [phone](review/footer-390-es-light.jpg) | [desktop](review/footer-1440-es-light.jpg) |
| ES dark | [phone](review/footer-390-es-dark.jpg) | [desktop](review/footer-1440-es-dark.jpg) |

Eight configurations passed on the home and a nested installation page (16 page checks): correct language/theme, decoded asset, transparent background, green and gold strokes, no old leaf, no overlap with logo/links, and no horizontal overflow. Shared navigation and site contract checks are run separately.

The broader navigation suite initially failed an existing metrics fixture (`—` rather than `3` funded opportunities). An isolated reproduction serving `metrics.html` and `forest-ui.css` from unchanged main reproduced it. The fixture omitted the canonical competition index and served it a 503. The test now supplies `{ids: [], before: null}` for that read; production metrics logic and assertions are unchanged.
