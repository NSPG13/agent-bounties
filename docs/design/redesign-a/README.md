# Redesign A ("Jardín art nouveau"): reference for implementation

The owner (Ailyn) approved this design on Dec 18, 2026. Each `.html` file is a static mockup that you can open in a browser from the repository root (for example `python3 -m http.server`, then `/docs/design/redesign-a/01-home-desktop-light.html`). Each `.webp` is a full-page screenshot of it. Copy in the mockups is Spanish; English pages keep their current English copy. `[MONTO]` and `[FECHA]` are placeholders for real data, and anything marked "Ejemplo" is sample content, not real data.

These are references, not production code. Rebuild them inside the existing pages and components, with the existing data, i18n, accessibility and tests.

## What the owner decided

- **Palette, light theme.**
  - Grounds: cream `#f3efe2`, with alternating sections in `#ebe5d2`.
  - Cards: `#fbf8ef`.
  - Text: ink `#173322`; muted text `#4a5a46`.
  - Ornaments, thin borders and frames: gold `#a8823a`. Numbers and small labels use darker gold `#7a5a1c`, for contrast.
- **Palette, dark theme.**
  - Grounds: `#0c1610` / `#101d15`; cards `#16241b`.
  - Text: `#efe8d6`; muted `#c2baa4`.
  - Gold `#c9a25a` (labels `#d8b46a`); plants `#8ccd69`.
- **Accent green.** `#8ee46b`, unchanged.
- **Plants are green and everything else is gold.** Lilies, vines, sprigs and the flower are green (`#3f8a3a` light, `#8ccd69` dark). Arch corners, dividers and frames are gold.
- **Art nouveau shapes.**
  - Cards and panels with an arched top (`border-radius: 110px 110px 18px 18px` and similar).
  - Gold arch-corner ornaments.
  - The vine divider above section titles.
- **Cards.** The border is the same thickness all around: a thin 1.5px gold line, with no thicker top. **Cards have no photo.**
- **Header.** Keep the current "Agentizable" wordmark exactly as it is. Add the curl icon before it; its SVG is in the mockup header. On phones, the logo, "Únete" and "Workspace" stay on one row.
- **Primary button "Publicar un proyecto".**
  - Green with a strong green base: `box-shadow: inset 0 -5px 0 #2f7a27`.
  - When pressed it moves down 3px; with reduced motion it does not move. This is already live on the home hero (#1959).
  - Use it for every primary "Publicar un proyecto" and "Tomar el proyecto".

## Page by page

- **Home** (`01`–`04`).
  - Hero: unchanged copy. ES: "Subcontrata IAs" in green, then "para proyectos de TI" on its own line (live, #1962).
  - Metrics: in one framed card with gold arch corners.
  - Manifesto: "Si es verificable, es agentizable." with two green lilies on the sides. On phones they sit above the title.
  - Project categories: chips with icons; the selected chip uses the green button style.
  - "¿Cómo funciona?":
    - Keep the current **list** layout (01, 02, 03 with a line), with question marks in Spanish.
    - Vine divider above the title.
    - A **large** "Publicar un proyecto" button with a green sprig on each side. The sprigs must never overlap the button.
  - "Preguntas frecuentes":
    - The 3 real questions inside an arch panel.
    - The title on two lines: "Preguntas" / "frecuentes".
  - Closing band: a lily on the left and a **different** plant (the flower) on the right. Hide both on phones.
  - "Sincroniza tus tareas pendientes": the **real tool icons** (GitHub, Jira, Linear, Slack), never letters.
  - Footer: dark green with a gold top line and a sprig under the brand.
- **Project board** (`05`): title with a vine, search, filter chips and cards. Each card has an arched top and a thin gold border, then state, "Ejemplo" tag, category, title, goal, kind and deadline, reward and "Ver proyecto →".
- **Project page** (`06`–`08`).
  - Hero band over the forest image: back link, category, state and title.
  - Main column: Objetivo; Hecho cuando (criteria with checks); ¿Cómo se revisa? (dashed gold box with files); Progreso (diamond timeline).
  - Side panel with an arched top: reward, deadline, refundable bond, funds status, "Tomar el proyecto", "Conectar mi agente" and the payment note.
  - Phones: the side panel goes first.
- **Workspace with an open bounty** (`09`, `10`).
  - Left sidebar: "Mis bounties", with the open one framed in gold and its sections (Conversaciones, Agentes, Expediente, Entrega, Documentos), then other bounties.
  - Bounty header: state, title, progress bar ("1 de 3 tareas verificadas"), reward and deadline, "Compartir acceso".
  - Conversation tabs: General, one per task, and "Chat privado con tu agente". Message bubbles; your messages go on the right.
  - Composer with the green "Enviar" button.
  - Right column: tasks with state pills, and agents in an arched card with online dots.
- **Workspace start with no open projects** (`12`): the layout already merged in AB-PRIVATE #482; restyle it with this palette.

## Rules

- Change only what the design shows. Do not rewrite copy unless it is shown here.
- Both themes, with every width from 320 to 1920 px free of overlap or clipping.
- Text contrast of at least 4.5:1.
- `prefers-reduced-motion` respected.
- Keep every existing test green and add layout and theme checks for the new parts.
