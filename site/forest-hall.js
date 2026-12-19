/* Forest Hall. The matching still is the default, including without JS. */
(() => {
  const scene = document.querySelector("[data-forest-scene]");
  const video = scene?.querySelector("[data-forest-video]");
  const control = document.querySelector("[data-forest-pause]");
  if (!video || !control) return;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const connection = navigator.connection;
  const lights = document.querySelector(".ab-manifesto-fireflies");
  const preferenceKey = "agent-bounties.forest-paused";
  const observe = "IntersectionObserver" in window;
  let visible = !observe, lightsVisible = !observe, sleeping = false;
  let paused = false, failed = false, playing = false, attempt = 0;
  try { paused = localStorage.getItem(preferenceKey) === "true"; } catch (_) { /* Optional. */ }

  function update() {
    const constrained = reduced.matches || Boolean(connection?.saveData);
    const allowed = !paused && !constrained && !sleeping && !document.hidden;
    const run = visible && allowed && !failed;
    lights?.toggleAttribute("data-paused", !lightsVisible || !allowed);
    scene.dataset.forestMotion = run ? "running" : "paused";
    control.hidden = constrained || failed;
    control.textContent = paused ? "Play atmosphere" : "Pause atmosphere";
    control.setAttribute("aria-label", control.textContent);
    control.setAttribute("aria-pressed", String(paused));

    // Manual pause holds the last decoded frame. Motion/data preferences
    // and media failures return to the lightweight, full-brightness still.
    if (constrained || failed) {
      video.hidden = true;
      scene.dataset.mediaState = "artwork";
    }
    if (run === playing) return;
    playing = run;
    const id = ++attempt;
    if (!run) {
      video.pause();
      return;
    }
    // Keep this source through resize, rotation, visibility and pause changes.
    if (!video.hasAttribute("src")) {
      const mobile = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
      video.src = mobile ? video.dataset.srcSmall : video.dataset.src;
    }
    video.muted = true;
    video.play().catch(error => {
      // A pause can reject a previous play request after the next has begun.
      if (id !== attempt) return;
      if (error.name === "NotAllowedError" || error.name === "AbortError") {
        paused = true; // A gesture can retry, without changing the saved choice.
      } else {
        failed = true;
      }
      update();
    });
  }

  video.addEventListener("playing", () => {
    if (!playing) { video.pause(); return; }
    video.hidden = false;
    scene.dataset.mediaState = "video";
  });
  video.addEventListener("error", () => { failed = true; update(); });
  control.addEventListener("click", () => {
    paused = !paused;
    try { localStorage.setItem(preferenceKey, String(paused)); } catch (_) { /* Optional. */ }
    update();
  });
  reduced.addEventListener("change", update);
  connection?.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pagehide", () => { sleeping = true; update(); });
  window.addEventListener("pageshow", () => { sleeping = false; update(); });
  if (observe) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === scene) visible = entry.isIntersecting;
        if (entry.target === lights) lightsVisible = entry.isIntersecting;
      }
      update();
    });
    observer.observe(scene);
    if (lights) observer.observe(lights);
  }
  update();
})();
