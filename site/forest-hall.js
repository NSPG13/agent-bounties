/* Real-time atmosphere. The responsive still is also the no-WebGL fallback. */
(() => {
  const scene = document.querySelector("[data-forest-scene]");
  const control = document.querySelector("[data-forest-pause]");
  if (!scene || !control) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const connection = navigator.connection;
  const preferenceKey = "agent-bounties.forest-paused";
  const asset = name => (scene.dataset.root || "assets/forest/") + name;
  let paused = false, visible = !("IntersectionObserver" in window), failed = false;
  let canvas, engine, loading = false, sleeping = false, generation = 0;
  try { paused = localStorage.getItem(preferenceKey) === "true"; } catch (_) { /* Storage is optional. */ }

  // The second section can peek into a wide viewport below the hall.
  // Share the draw clock there, then let CSS take over when the hero
  // scrolls away. No second requestAnimationFrame loop is necessary.
  const lights = document.querySelector(".ab-manifesto-fireflies");
  let lightsVisible = !("IntersectionObserver" in window);
  let linked = [];
  let elapsed = 0, frames = 0, deferred = 0, groupLights = false;
  let previousDraw = 0, monitored = 0, longGaps = 0, keepEveryDraw = false;
  function syncLights(allowed, running) {
    if (!lights?.getAnimations) return;
    const animate = allowed && lightsVisible;
    const share = animate && running && engine;
    // Settle the last shared interval before handing the lights to CSS.
    if (deferred) {
      for (const light of linked) light.animation.currentTime = light.time + deferred * 1000;
    }
    elapsed = frames = deferred = 0;
    previousDraw = monitored = longGaps = 0;
    keepEveryDraw = groupLights = false;
    linked = [];
    for (const animation of lights.getAnimations({subtree:true})) {
      if (animation.animationName !== "ab-forest-glimmer") continue;
      if (animate && !share) animation.play();
      else {
        animation.pause();
        if (share) linked.push({animation, time:animation.currentTime ?? 0});
      }
    }
  }
  function lightFrame(dt) {
    if (!linked.length) return;
    // When the 4K hero is over budget, six slow glimmers farther down
    // the page can trigger a second compositor update for the same draw.
    // Defer at most one sample, only on that receiving CSS timeline.
    // The orbit, lit surfaces, swarm and user input run on every draw.
    // Some compositors alternate short and long frames when the page
    // and the canvas submit independently. Check actual draw spacing.
    // A frame callback's timestamp can predate a delayed submission.
    const stamp = performance.now();
    if (groupLights && previousDraw) {
      if (stamp - previousDraw > 50) longGaps++;
      if (++monitored === 32) {
        if (longGaps >= 3) {
          keepEveryDraw = true;
          groupLights = false;
        }
        monitored = longGaps = 0;
      }
    }
    previousDraw = stamp;
    elapsed += dt;
    frames++;
    if (elapsed >= .5) {
      const hz = frames / elapsed;
      if (hz < 50 && !keepEveryDraw) groupLights = true;
      else if (hz >= 55) {
        keepEveryDraw = groupLights = false;
        monitored = longGaps = 0;
      }
      elapsed = frames = 0;
    }
    if (groupLights && scene.hasAttribute("data-fused-grade") && !deferred && dt < 1 / 24) {
      deferred = dt;
      return;
    }
    const step = (dt + deferred) * 1000;
    deferred = 0;
    for (const light of linked) {
      light.time += step;
      light.animation.currentTime = light.time;
    }
  }

  function fallback(error) {
    if (failed) return;
    if (error) console.warn("Forest Hall returned to its still image.", error);
    generation++;
    failed = true;
    engine?.dispose();
    engine = null;
    canvas?.remove();
    canvas = null;
    scene.dataset.mediaState = "artwork";
    scene.dataset.forestTier = "still";
    update();
  }
  async function load() {
    loading = true;
    const token = generation;
    // A desktop inspection pane can be narrower than a phone. Keep its
    // full texture set when it expands into fullscreen or zooms in.
    const fineReview = scene.hasAttribute("data-review") && matchMedia("(pointer: fine)").matches;
    const small = (!fineReview && matchMedia("(max-width: 700px), (pointer: coarse)").matches) || navigator.deviceMemory < 4;
    if (!window.ResizeObserver || !window.WebGL2RenderingContext || navigator.deviceMemory < 2) return fallback();
    try {
      canvas = document.createElement("canvas");
      canvas.className = "ab-forest-canvas";
      const gl = canvas.getContext("webgl2", {
        alpha: false, depth: true, stencil: false,
        // Native close inspection benefits from multisampled silhouettes.
        // The production hero always keeps a single-sample drawing buffer.
        antialias: !small && scene.hasAttribute("data-review") &&
          new URLSearchParams(location.search).get("quality")==="native",
        powerPreference: small ? "low-power" : "high-performance", preserveDrawingBuffer: false,
        // Keep the homepage on the browser's normal presentation path.
        // The camera inspector can still opt into low-latency direct draws.
        desynchronized: scene.hasAttribute("data-review") && !small && innerWidth * innerHeight * devicePixelRatio ** 2 >= 3350000
      });
      if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < (small ? 2048 : 4096)) return fallback();
      scene.append(canvas);
      canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        fallback();
      }, {once:true});
      const module = await import("./forest-engine.js");
      if (generation !== token) return;
      const renderer = await module.createHall(canvas, gl, scene, asset, fallback, {
        // Both views support a pixel-locked camera for QA and capture.
        // The mobile tier and the hardware limits still apply.
        small, fineReview, onFrame: lights ? lightFrame : null, native: new URLSearchParams(location.search).get("quality")==="native"
      });
      if (generation !== token) return renderer.dispose();
      engine = renderer;
      scene.dataset.forestTier = small ? "compact" : "desktop";
      // Only the standalone review page opts in to camera and rig inspection.
      if (scene.hasAttribute("data-review")) {
        scene.addEventListener("hall-view", event => {
          if (!engine || reduced.matches) return;
          const {yaw, pitch, distance, geometry} = event.detail;
          engine.view(yaw, pitch, distance, geometry ? 2 : 0);
        });
      }
      update();
    } catch (error) { if (generation === token) fallback(error); }
  }
  function update() {
    const constrained = reduced.matches || Boolean(connection?.saveData);
    const allowed = !paused && !constrained && !document.hidden && !sleeping && !failed;
    const running = allowed && visible;
    syncLights(allowed, running);
    scene.dataset.forestMotion = running ? "running" : "paused";
    control.hidden = constrained || failed;
    control.textContent = paused ? "Play atmosphere" : "Pause atmosphere";
    control.setAttribute("aria-label", control.textContent);
    control.setAttribute("aria-pressed", String(paused));
    if (!running) {
      engine?.stop();
      if (constrained || failed) scene.dataset.mediaState = "artwork";
      return;
    }
    if (!loading) { load(); return; }
    if (engine) {
      engine.start();
      if (!failed) scene.dataset.mediaState = "interactive";
    }
  }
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
  if ("IntersectionObserver" in window) new IntersectionObserver(entries => {
    visible = entries.at(-1).isIntersecting;
    update();
  }).observe(scene);
  if (lights && "IntersectionObserver" in window) new IntersectionObserver(entries => {
    lightsVisible = entries.at(-1).isIntersecting;
    update();
  }).observe(lights);
  update();
})();
