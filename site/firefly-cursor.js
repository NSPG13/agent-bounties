// Firefly cursor (owner, Dec 28, 2026). Computers with a mouse only: phones and tablets never load it into view.
// Over any button, before clicking, the firefly flies around the button's edge while a small dot marks the click point.
(() => {
  "use strict";
  if (!window.matchMedia) return;
  const allowed = [matchMedia("(hover: hover) and (pointer: fine)"), matchMedia("(prefers-reduced-motion: no-preference)"), matchMedia("(forced-colors: none)")];
  const BUTTON = 'button, input[type="button"], input[type="submit"], input[type="reset"], [role="button"], a[class*="button"], .ab-site-nav a, .ab-integration-grid a, select';
  const NATIVE = 'input:not([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"], [type="range"]), textarea, select:is([multiple], [size]:not([size="1"])), option, iframe, [contenteditable], :disabled, [aria-disabled="true"]';
  const REST = -40, GAP = 9, SPEED = 130, TURN = .16;
  const root = document.documentElement;
  let layer, bug, point, button = null, x = 0, y = 0, shown = false, frame = 0, last = 0, blend = 0, travel = 0, top = null, leaving = null;

  // Where the firefly is after `distance` px clockwise around a rounded box, and the way it faces.
  function rim(box, distance) {
    const left = box.left - GAP, upper = box.top - GAP, w = box.width + 2 * GAP, h = box.height + 2 * GAP;
    const r = Math.max(1, Math.min(box.radius + GAP, w / 2, h / 2)), across = w - 2 * r, down = h - 2 * r, arc = Math.PI * r / 2;
    const total = 2 * (across + down) + 4 * arc;
    let d = ((distance % total) + total) % total;
    const corner = (cx, cy, from) => { const a = from + d / r; return [cx + Math.sin(a) * r, cy - Math.cos(a) * r, 90 + a * 180 / Math.PI, total]; };
    if (d < across) return [left + r + d, upper, 90, total]; d -= across;
    if (d < arc) return corner(left + w - r, upper + r, 0); d -= arc;
    if (d < down) return [left + w, upper + r + d, 180, total]; d -= down;
    if (d < arc) return corner(left + w - r, upper + h - r, Math.PI / 2); d -= arc;
    if (d < across) return [left + w - r - d, upper + h, 270, total]; d -= across;
    if (d < arc) return corner(left + r, upper + h - r, Math.PI); d -= arc;
    if (d < down) return [left, upper + h - r - d, 360, total]; d -= down;
    return corner(left + r, upper + r, Math.PI * 1.5);
  }
  function measure(element) {
    const box = element.getBoundingClientRect(), style = getComputedStyle(element).borderTopLeftRadius;
    const value = parseFloat(style) || 0;
    return { left: box.left, top: box.top, width: box.width, height: box.height, radius: style.endsWith("%") ? value / 100 * Math.min(box.width, box.height) : value };
  }
  function nearest(box) {
    const total = rim(box, 0)[3]; let best = 0, distance = Infinity;
    for (let i = 0; i < 48; i++) { const at = rim(box, total * i / 48), far = Math.hypot(at[0] - x, at[1] - y); if (far < distance) { distance = far; best = total * i / 48; } }
    return best;
  }
  function build() {
    layer = document.createElement("div");
    layer.className = "firefly"; layer.setAttribute("aria-hidden", "true"); layer.setAttribute("data-i18n-skip", ""); layer.setAttribute("data-hidden", "");
    layer.innerHTML = '<div class="firefly-bug"><svg viewBox="-32 -32 64 64" focusable="false"><defs><radialGradient id="firefly-halo"><stop offset="0" stop-color="#f1f65a" stop-opacity=".95"/><stop offset=".4" stop-color="#d4e832" stop-opacity=".5"/><stop offset="1" stop-color="#c3dc28" stop-opacity="0"/></radialGradient></defs><circle class="firefly-light" cy="11" r="21" fill="url(#firefly-halo)"/><g stroke="#fbf8ee" stroke-linejoin="round"><path d="M-2-4C-12-9-21-4-20 3C-13 6-6 3-2-1Z" fill="#dfe9d8" fill-opacity=".72" stroke="#4b5a45"/><path d="M2-4C12-9 21-4 20 3C13 6 6 3 2-1Z" fill="#dfe9d8" fill-opacity=".72" stroke="#4b5a45"/><path d="M-5 3C-6 11-4 17 0 19C4 17 6 11 5 3Z" fill="#6d7424"/><path class="firefly-light" d="M-5.2 7C-5.4 12-3.6 17 0 19C3.6 17 5.4 12 5.2 7Z" fill="#f2f75c" stroke="none"/><path d="M-1-6C-7-5-9 3-7.5 9C-4 8-1.6 3-.6-3Z" fill="#3a2a1a"/><path d="M1-6C7-5 9 3 7.5 9C4 8 1.6 3 .6-3Z" fill="#3a2a1a"/><path d="M-5.5-5C-5.5-11-3-13 0-13C3-13 5.5-11 5.5-5C2-3.5-2-3.5-5.5-5Z" fill="#d9763a"/><ellipse cy="-8" rx="1.8" ry="2.4" fill="#3a2a1a" stroke="none"/><circle cy="-13.6" r="2.7" fill="#2a1f14"/></g><g fill="none" stroke-linecap="round"><path d="M-1.4-15.6C-3-19-5-20-7.5-20.5M1.4-15.6C3-19 5-20 7.5-20.5" stroke="#fbf8ee" stroke-width="2.8"/><path d="M-1.4-15.6C-3-19-5-20-7.5-20.5M1.4-15.6C3-19 5-20 7.5-20.5" stroke="#2a1f14" stroke-width="1.3"/></g></svg></div><i class="firefly-point"></i>';
    bug = layer.firstElementChild; point = layer.lastElementChild;
    if (layer.showPopover) layer.setAttribute("popover", "manual");
    document.body.append(layer);
    raise(true);
  }
  // Open dialogs live above the page; showing the layer again puts the firefly above the newest one.
  function raise(force) {
    const open = document.querySelectorAll("dialog[open]"), now = open[open.length - 1] || null;
    if ((!force && now === top) || !layer.showPopover) return;
    top = now;
    if (layer.matches(":popover-open")) layer.hidePopover();
    layer.showPopover();
  }
  function hide() {
    shown = false; button = null; leaving = null; blend = 0;
    if (layer) layer.setAttribute("data-hidden", "");
    cancelAnimationFrame(frame); frame = 0;
  }
  function draw(time) {
    frame = 0;
    const step = Math.min(50, time - (last || time)) / 1000; last = time;
    if (button && (!button.isConnected || button.matches(NATIVE))) button = null;
    // A closed dialog or a hidden menu leaves its button without a size: stay at the pointer, not in the page corner.
    if (button && !button.getClientRects().length) { button = null; leaving = null; blend = 0; }
    blend = Math.max(0, Math.min(1, blend + (button ? step : -step) / TURN));
    if (button) leaving = measure(button);
    let left = x + 8, upper = y + 10, angle = REST;
    if (blend && leaving) {
      travel += SPEED * step;
      const at = rim(leaving, travel), k = blend * blend * (3 - 2 * blend);
      left += (at[0] - left) * k; upper += (at[1] - upper) * k;
      angle += (((at[2] - REST) % 360 + 540) % 360 - 180) * k;
    }
    bug.style.transform = `translate(${left}px, ${upper}px) rotate(${angle}deg)`;
    point.style.transform = `translate(${x}px, ${y}px)`; point.style.opacity = blend;
    if (button || blend) frame = requestAnimationFrame(draw); else last = 0;
  }
  function move(event) {
    if (event.pointerType !== "mouse" || !allowed.every(query => query.matches)) { root.classList.remove("firefly-on"); hide(); return; }
    const target = event.target instanceof Element ? event.target : null;
    if (!layer) build();
    x = event.clientX; y = event.clientY;
    root.classList.add("firefly-on");
    if (!target || target.closest(NATIVE)) { hide(); return; }
    const over = target.closest(BUTTON);
    if (over !== button) { button = over; if (over) { leaving = measure(over); travel = nearest(leaving); } }
    raise(false);
    layer.toggleAttribute("data-link", !over && !!target.closest("a[href], summary, label"));
    if (!shown) { shown = true; layer.removeAttribute("data-hidden"); }
    if (!frame) frame = requestAnimationFrame(draw);
  }
  addEventListener("pointermove", move, { passive: true, capture: true });
  addEventListener("pointerover", move, { passive: true, capture: true });
  root.addEventListener("pointerleave", hide);
  addEventListener("blur", hide);
  for (const query of allowed) query.addEventListener?.("change", () => { root.classList.remove("firefly-on"); hide(); });
})();
