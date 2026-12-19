# S1: keep the hero copy above the campfire and agents

The copy uses `margin: 0 auto` at every width. Previously the inherited vertical `auto` margins could center it inside the tall phone hero. Its upper padding is restored to 54 px on desktop and 32 px on phones (62 px between those breakpoints). Hero height, background crop, copy and posting behavior stay intact. The forest-hall stylesheet cache key is v39.

Eight ES/EN, light/dark configurations at the requested 390×844 and 1440×900 viewports were rendered with the pinned local fonts. Copy bounds were checked against the top of the figures in the actual responsive poster after applying its cover scale and object position; see [geometry.json](review/geometry.json). All title/subtitle/button/note bounds end above that region, with no horizontal overflow. At 1440 px the EN block ends at 489 px and the figures begin at 536 px; the ES block ends at 480 px. At 390 px the EN/ES blocks end at 359/332 px and the figures begin at 560 px.

The real six-second production film was also loaded, paused and inspected at three seconds: [film frame](review/hero-1440-film-frame.jpg). Poster captures below use reduced motion. All network/API responses outside the local site were isolated; no account, wallet or payment writes occurred.

| Language/theme | 390×844 | 1440×900 |
| --- | --- | --- |
| EN light | [phone](review/hero-390-en-light.jpg) | [desktop](review/hero-1440-en-light.jpg) |
| EN dark | [phone](review/hero-390-en-dark.jpg) | [desktop](review/hero-1440-en-dark.jpg) |
| ES light | [phone](review/hero-390-es-light.jpg) | [desktop](review/hero-1440-es-light.jpg) |
| ES dark | [phone](review/hero-390-es-dark.jpg) | [desktop](review/hero-1440-es-dark.jpg) |
