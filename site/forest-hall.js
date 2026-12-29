/* Forest Hall. The matching still is the default, including without JS. */
(() => {
  const scene = document.querySelector("[data-forest-scene]");
  const video = scene?.querySelector("[data-forest-video]");
  if (!video) return;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const connection = navigator.connection;
  const lights = document.querySelector(".ab-manifesto-fireflies");
  const observe = "IntersectionObserver" in window;
  let visible = !observe, lightsVisible = !observe, sleeping = false;
  // The pause button was removed (owner, Dec 29), so an old saved pause no longer applies.
  let paused = false, failed = false, playing = false, attempt = 0;
  try { localStorage.removeItem("agent-bounties.forest-paused"); } catch (_) { /* Optional. */ }

  function update() {
    const constrained = reduced.matches || Boolean(connection?.saveData);
    const allowed = !paused && !constrained && !sleeping && !document.hidden;
    const run = visible && allowed && !failed;
    lights?.toggleAttribute("data-paused", !lightsVisible || !allowed);
    scene.dataset.forestMotion = run ? "running" : "paused";

    // Motion/data preferences and media failures return to the lightweight,
    // full-brightness still.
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
        paused = true; // The browser wants a gesture first; the next click or tap retries.
        document.addEventListener("pointerup", () => { paused = false; update(); }, { once: true });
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
