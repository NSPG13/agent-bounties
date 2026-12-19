# S2: cyan button press feedback

`button-press.css` provides the same `--glow: #52dde3` token as the Workspace brand brief. `--glow-core` is `#7ce7ee`; the visible ring uses `#137f86` on light surfaces and the glow color in dark mode. A primary or secondary press shows a 2 px ring and an 18 px outer glow, then fades over 250 ms. It finishes even if the pointer remains down. The primary retains its green inset base and existing press movement. Release restores the normal page style.

Native buttons, button inputs, button-role controls, established button-link classes and the header actions share the feedback. Disabled controls are excluded. The isolated account page loads the same stylesheet without any new script. There are no handlers, timers, requests or changes to click destinations.

Reduced motion uses a static ring while pressed, with no animation, transform or transition. Forced colors uses a visible system-color outline. Keyboard Space uses the native button's active state; focus styling remains owned by the existing page styles.

The browser gate includes `scripts/test-button-press.cjs`: 16 viewport/language/theme/motion configurations, each checking actual primary and secondary controls, the 250 ms duration, visible ink, end while held, release, keyboard Space, disabled state and the primary inset. External APIs and media are isolated and clicks are intercepted so no account/payment flow can open. The animation is paused at 40 ms for deterministic captures. The static captures use actual reduced motion.

| Language/theme | Phone flash | Desktop flash | Phone static | Desktop static |
| --- | --- | --- | --- | --- |
| EN light | [390](review/press-390-en-light-flash.jpg) | [1440](review/press-1440-en-light-flash.jpg) | [390](review/press-390-en-light-static.jpg) | [1440](review/press-1440-en-light-static.jpg) |
| EN dark | [390](review/press-390-en-dark-flash.jpg) | [1440](review/press-1440-en-dark-flash.jpg) | [390](review/press-390-en-dark-static.jpg) | [1440](review/press-1440-en-dark-static.jpg) |
| ES light | [390](review/press-390-es-light-flash.jpg) | [1440](review/press-1440-es-light-flash.jpg) | [390](review/press-390-es-light-static.jpg) | [1440](review/press-1440-es-light-static.jpg) |
| ES dark | [390](review/press-390-es-dark-flash.jpg) | [1440](review/press-1440-es-dark-flash.jpg) | [390](review/press-390-es-dark-static.jpg) | [1440](review/press-1440-es-dark-static.jpg) |

These screenshots show this independent change against its main base; the higher hero position and responsive footer artwork remain separate PRs. Shared-template integration should preserve all three changes and regenerate navigation.
