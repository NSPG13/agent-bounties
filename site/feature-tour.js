/** Small DOM-only tour engine. Kept identical in the public site and Workspace. */
export function createFeatureTour(options) {
  const { trigger, steps, storageKey, welcome, language = () => document.documentElement.lang, onActive = () => {}, startWhen } = options;
  // With startWhen, the first-visit welcome waits until the page calls the function it receives (for example when a
  // section scrolls into view); without it, the welcome appears as soon as the tour's targets exist.
  let armed = !startWhen;
  const words = () => language().startsWith('es') ? {
    help: 'Ayuda', close: 'Cerrar recorrido', skip: 'Omitir', start: 'Iniciar recorrido →',
    back: '← Anterior', next: 'Siguiente →', finish: 'Finalizar',
    reminder: 'Puedes repetirlo cuando quieras desde Ayuda.', count: (n, total) => `Paso ${n} de ${total}`,
  } : {
    help: 'Help', close: 'Close tour', skip: 'Skip', start: 'Start tour →',
    back: '← Back', next: 'Next →', finish: 'Finish',
    reminder: 'You can replay it anytime from Help.', count: (n, total) => `Step ${n} of ${total}`,
  };
  const node = (tag, className, text) => {
    const el = document.createElement(tag); el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const dialog = node('dialog', 'az-tour');
  dialog.id = storageKey.replace(/[^a-z0-9]/gi, '-');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', dialog.id);
  trigger.setAttribute('aria-expanded', 'false');
  dialog.dataset.i18nSkip = '';
  dialog.setAttribute('aria-label', 'Agentizable');
  const shade = node('div', 'az-tour-shade'), ring = node('div', 'az-tour-spotlight');
  ring.setAttribute('aria-hidden', 'true'); shade.setAttribute('aria-hidden', 'true');
  const pointer = node('div', 'az-tour-pointer'); pointer.setAttribute('aria-hidden', 'true');
  const card = node('section', 'az-tour-card');
  const close = node('button', 'az-tour-close', '×'); close.type = 'button';
  const counter = node('p', 'az-tour-count'); counter.setAttribute('aria-live', 'polite');
  const title = node('h2', 'az-tour-title');
  title.tabIndex = -1;
  title.id = `${storageKey.replace(/[^a-z0-9]/gi, '-')}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  const description = node('p', 'az-tour-description');
  description.id = title.id + '-description'; dialog.setAttribute('aria-describedby', description.id);
  const reminder = node('p', 'az-tour-reminder');
  const actions = node('div', 'az-tour-actions');
  const back = node('button', 'az-tour-back'), next = node('button', 'az-tour-next');
  back.type = next.type = 'button'; actions.append(back, next);
  const progress = node('progress', 'az-tour-progress');
  card.append(close, counter, title, description, reminder, actions, progress);
  dialog.append(shade, ring, card, pointer); document.body.append(dialog);
  let index = -1, active = [], currentId, previousFocus, previousOverflow, previousScroll;
  let frame = 0, timer, dismissed = false, opening = false;
  const scrollPositions = new Map();
  const visible = el => {
    if (!el?.isConnected || el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const discover = () => steps().filter(step => visible(step.target));
  const copy = value => !value ? '' : typeof value === 'string' ? value : value[language().startsWith('es') ? 'es' : 'en'];
  // The page slides to each highlighted control so people see where it lives, unless they asked for less motion.
  const motion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
  // A step may have only a title or only a text; the one shown is the step's heading.
  function show(heading, text) {
    const only = !heading;
    title.textContent = only ? text : heading;
    title.classList.toggle('az-tour-only-text', only);
    description.textContent = only ? '' : text;
    description.hidden = only || !text;
  }
  function position() {
    if (!dialog.open || index < 0) return;
    const step = active[index];
    if (!step || !visible(step.target)) { render(); return; }
    const view = window.visualViewport;
    const vw = view?.width ?? innerWidth, vh = view?.height ?? innerHeight;
    const vx = view?.offsetLeft ?? 0, vy = view?.offsetTop ?? 0;
    const r = step.target.getBoundingClientRect(), padding = 6, gap = 16;
    const left = Math.max(vx + 4, r.left - padding), top = Math.max(vy + 4, r.top - padding);
    const right = Math.min(vx + vw - 4, r.right + padding), bottom = Math.min(vy + vh - 4, r.bottom + padding);
    if (right <= left || bottom <= top) { ring.hidden = pointer.hidden = true; return; }
    ring.hidden = false;
    Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${right-left}px`, height: `${bottom-top}px` });
    const width = card.offsetWidth, height = card.offsetHeight;
    const x = Math.min(vx + vw - width - 12, Math.max(vx + 12, (left+right-width)/2));
    const below = vy + vh - bottom - gap, above = top - vy - gap;
    const side = below >= height || below >= above ? 'bottom' : 'top';
    const y = side === 'bottom' ? Math.min(vy+vh-height-12, bottom+gap) : Math.max(vy+12, top-gap-height);
    card.dataset.side = side;
    card.style.left = `${x}px`; card.style.top = `${Math.max(vy+12, y)}px`;
    pointer.hidden = false;
    Object.assign(pointer.style, { left: `${x+Math.min(width-24, Math.max(24, (left+right)/2-x))-6}px`, top: `${side === 'bottom' ? Math.max(vy+12,y)-6 : Math.max(vy+12,y)+height-6}px` });
  }
  function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(position); }
  function scrollTarget(target) {
    for (let el = target.parentElement; el; el = el.parentElement) {
      if (!scrollPositions.has(el)) scrollPositions.set(el, [el.scrollLeft, el.scrollTop]);
    }
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: motion() });
  }
  function render() {
    const w = words();
    trigger.textContent = '?'; trigger.setAttribute('aria-label', w.help); trigger.title = w.help;
    close.setAttribute('aria-label', w.close);
    if (!dialog.open) return;
    const was = currentId;
    active = discover();
    if (index >= 0) {
      const found = active.findIndex(step => step.id === was);
      index = found >= 0 ? found : Math.min(index, active.length-1);
    }
    const isWelcome = index < 0;
    dialog.classList.toggle('az-tour-welcome', isWelcome);
    reminder.hidden = !isWelcome;
    shade.hidden = !isWelcome; ring.hidden = pointer.hidden = isWelcome;
    progress.hidden = counter.hidden = isWelcome;
    card.removeAttribute('style'); delete card.dataset.side;
    if (isWelcome) {
      currentId = undefined;
      show(copy(welcome.title), copy(welcome.body));
      reminder.textContent = w.reminder; back.textContent = w.skip; back.disabled = false;
      next.textContent = w.start; next.disabled = active.length === 0;
    } else {
      const step = active[index]; currentId = step.id; ring.dataset.target = step.id;
      show(copy(step.title), copy(step.body));
      counter.textContent = w.count(index+1, active.length);
      progress.max = active.length; progress.value = index+1;
      progress.setAttribute('aria-label', counter.textContent);
      back.textContent = w.back; back.disabled = index === 0;
      next.disabled = false; next.textContent = index === active.length-1 ? w.finish : w.next;
      if (was !== currentId) scrollTarget(step.target);
      position();
    }
  }
  function finish() {
    if (!dialog.open) return;
    dismissed = true;
    try { localStorage.setItem(storageKey, 'dismissed'); } catch { /* Replay still works without storage. */ }
    dialog.close(); trigger.setAttribute('aria-expanded', 'false'); document.documentElement.style.overflow = previousOverflow;
    for (const [el, [x,y]] of scrollPositions) { el.scrollLeft = x; el.scrollTop = y; }
    scrollPositions.clear(); window.scrollTo({ left: previousScroll[0], top: previousScroll[1], behavior: motion() });
    const focus = previousFocus?.isConnected ? previousFocus : trigger;
    focus.focus({ preventScroll: true });
    onActive(false);
  }
  function open() {
    if (dialog.open || !dialog.showModal || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    previousFocus = document.activeElement; previousOverflow = document.documentElement.style.overflow;
    previousScroll = [scrollX, scrollY]; index = -1; currentId = undefined;
    document.documentElement.style.overflow = 'hidden';
    try { dialog.showModal(); } catch { document.documentElement.style.overflow = previousOverflow; return; }
    trigger.setAttribute('aria-expanded', 'true');
    // Lets the page add what the tour explains (for example a sample project) while it is open.
    onActive(true);
    opening = true; render(); opening = false; next.focus();
  }
  function maybeWelcome() {
    if (!armed || dismissed || dialog.open || !discover().length) return;
    try { if (localStorage.getItem(storageKey)) return; } catch { /* First-visit help remains usable. */ }
    open();
  }
  function move(delta) {
    if (index < 0 && delta < 0) { finish(); return; }
    if (index >= 0 && delta > 0 && index === active.length-1) { finish(); return; }
    index += delta; currentId = undefined; render(); title.focus({ preventScroll: true });
  }
  trigger.dataset.i18nSkip = ''; trigger.addEventListener('click', open);
  close.addEventListener('click', finish); back.addEventListener('click', () => move(-1)); next.addEventListener('click', () => move(1));
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
  // Observe application changes, never the tour's own rendering.
  const observer = new MutationObserver(records => {
    if (opening || records.every(r => dialog.contains(r.target) || trigger.contains(r.target))) return;
    if (dialog.open) {
      const nextSteps = discover();
      if (nextSteps.map(s=>s.id).join('|') !== active.map(s=>s.id).join('|')) render();
      else schedule();
    } else { clearTimeout(timer); timer = setTimeout(maybeWelcome, 150); }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden','aria-hidden','open','class'] });
  const rootObserver = new MutationObserver(() => { render(); schedule(); });
  rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang','data-theme'] });
  window.addEventListener('resize', schedule); document.addEventListener('scroll', schedule, true);
  window.visualViewport?.addEventListener('resize', schedule); window.visualViewport?.addEventListener('scroll', schedule);
  render(); timer = setTimeout(maybeWelcome, 150);
  startWhen?.(() => { armed = true; maybeWelcome(); });
  return { open, close: finish, destroy() {
    clearTimeout(timer); cancelAnimationFrame(frame); observer.disconnect(); rootObserver.disconnect();
    if (dialog.open) finish(); dialog.remove(); trigger.removeEventListener('click', open);
    window.removeEventListener('resize', schedule); document.removeEventListener('scroll', schedule, true);
    window.visualViewport?.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('scroll', schedule);
  } };
}
