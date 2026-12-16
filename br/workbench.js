/* Liquid UI: allowlisted, in-memory workspace changes. No app data or router writes. */
(() => {
  'use strict';

  const doc = document;
  const root = doc.documentElement;
  const defaults = { finish: 'crate', density: 'comfortable', order: [] };
  const finishes = { desk: ['Desk', 'Cool slate'], crate: ['Crate', 'Warm amber'], tape: ['Tape', 'Cassette deck'] };
  const labels = { releases: 'Releases', gigs: 'Gigs', signals: 'Signals', library: 'Library' };
  const names = { ...Object.fromEntries(Object.keys(labels).map(id => [id, id])), 'new releases': 'releases' };
  const moduleWord = '(releases|new releases|gigs|signals|library)';
  const movePattern = new RegExp(`^(?:move|put|place) ${moduleWord} (above|before|below|after) ${moduleWord}$`);
  const firstPattern = new RegExp(`^(?:(?:prioritise|prioritize|pin) ${moduleWord}|(?:move|put|place) ${moduleWord} (?:first|at the top))$`);
  const groups = ['railNav', 'mobileNavPrimary'];
  const stage = doc.getElementById('appStage');
  if (!stage || doc.getElementById('br-workbench-style')) return;

  let current = defaults;
  let history = [];
  let scope;
  let pending = null;
  let ui;
  let opener;

  function parse(raw) {
    if (raw.length > 140) return null;
    const text = raw.trim().toLowerCase().replace(/\s+/g, ' ')
      .replace(/[.!?]$/, '').replace(/^please /, '').replace(/ please$/, '');
    let match = /^(?:(?:set|change|switch) (?:the )?finish to |(?:use|switch to) )?(desk|crate|tape)(?: finish)?$/.exec(text);
    if (match) return { type: 'finish', value: match[1] };
    match = /^(?:(?:set|change) (?:the )?density to |make (?:the layout|it) |use )?(compact|comfortable)(?: density)?$/.exec(text);
    if (match) return { type: 'density', value: match[1] };
    const navigationText = text.replace(/ on (?:my |the )?(?:phone|mobile|desktop)$/, '');
    match = movePattern.exec(navigationText);
    if (match) return { type: 'move', id: names[match[1]], relative: names[match[3]], after: /below|after/.test(match[2]) };
    match = firstPattern.exec(navigationText);
    if (match) return { type: 'move', id: names[match[1] || match[2]] };
    if (/^undo(?: (?:last change|that))?$/.test(text)) return { type: 'undo' };
    if (/^reset(?: (?:layout|workspace|to defaults))?$/.test(text)) return { type: 'reset' };
    return null;
  }

  const cap = value => value[0].toUpperCase() + value.slice(1);
  const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
  const routeOf = node => node.dataset.route;

  function context() {
    if (stage.classList.contains('hidden')) return null;
    const demoQuery = new URLSearchParams(location.search).get('demo') === '1';
    if (demoQuery !== Boolean(window.BRDemo)) return null;
    if (demoQuery) return 'demo';
    const id = window.BR?.state.user?.id;
    return id == null || id === '' ? null : `account:${id}`;
  }

  function available() {
    const desktop = doc.getElementById(groups[0]);
    const mobile = doc.getElementById(groups[1]);
    if (!desktop || !mobile) return [];
    const inGroup = group => new Set(Array.from(group.children, routeOf));
    const desktopIds = inGroup(desktop);
    const mobileIds = inGroup(mobile);
    return (window.BR?.getNavItems() || []).map(item => item.id)
      .filter(id => Object.hasOwn(labels, id) && desktopIds.has(id) && mobileIds.has(id));
  }

  function ordered(state, ids) {
    return [...state.order.filter(id => ids.includes(id)), ...ids.filter(id => !state.order.includes(id))];
  }

  function renderApp() {
    if (root.dataset.finish !== current.finish) root.dataset.finish = current.finish;
    if (root.dataset.density !== current.density) root.dataset.density = current.density;
    const ids = available();
    const order = ordered(current, ids);
    for (const id of groups) {
      const group = doc.getElementById(id);
      if (!group) continue;
      const children = [...group.children];
      const movable = new Map(children.filter(node => ids.includes(routeOf(node))).map(node => [routeOf(node), node]));
      let i = 0;
      const desired = children.map(node => movable.has(routeOf(node)) ? movable.get(order[i++]) : node);
      if (same(children, desired)) continue;
      const focused = group.contains(doc.activeElement) ? doc.activeElement : null;
      desired.forEach((node, slot) => {
        if (group.children[slot] !== node) group.insertBefore(node, group.children[slot]);
      });
      if (focused && focused !== doc.activeElement) focused.focus({ preventScroll: true });
    }
  }

  function clearSession() {
    current = defaults;
    history = [];
    pending = null;
    if (ui) {
      if (ui.dialog.open) ui.dialog.close();
      ui.input.value = '';
      ui.result.textContent = '';
      ui.apply.disabled = true;
    }
    opener = null;
    renderApp();
  }

  function checkContext() {
    const next = context();
    if (next !== scope) {
      scope = next;
      clearSession();
    }
    return next;
  }

  function say(message) {
    ui.result.textContent = message;
  }

  function discard(message = '') {
    pending = null;
    ui.apply.disabled = true;
    say(message);
  }

  function summary(state, ids) {
    const nav = ordered(state, ids).map(id => labels[id]).join(' → ');
    return `${finishes[state.finish][0]} finish · ${cap(state.density)} spacing${nav ? ` · ${nav}` : ''}`;
  }

  function propose(action) {
    if (!checkContext() || !ui.dialog.open) return;
    discard();
    if (!action) return say('Request not supported. Try one of the examples below. Nothing changed.');
    const ids = available();
    let next = current;
    let message;
    if (action.type === 'finish') {
      next = { ...current, finish: action.value };
      message = `Switch to ${finishes[next.finish][0]} finish.`;
    } else if (action.type === 'density') {
      next = { ...current, density: action.value };
      message = `Use ${next.density} spacing.`;
    } else if (action.type === 'move') {
      const { id, relative, after } = action;
      if (!ids.includes(id) || (relative && !ids.includes(relative))) {
        return say('That destination is not available to move here. Nothing changed.');
      }
      if (id === relative) return say('Choose two different destinations. Nothing changed.');
      const order = ordered(current, ids).filter(item => item !== id);
      order.splice(relative ? order.indexOf(relative) + Number(after) : 0, 0, id);
      next = { ...current, order };
      message = `Movable tabs on desktop and phone: ${order.map(item => labels[item]).join(' → ')}.`;
    } else if (action.type === 'undo') {
      next = history.at(-1);
      if (!next) return say('No changes to undo.');
      message = `Restore the previous layout: ${summary(next, ids)}.`;
    } else if (action.type === 'reset') {
      next = defaults;
      message = `Restore defaults: ${summary(next, ids)}.`;
    } else return;
    if (next.finish === current.finish && next.density === current.density && same(ordered(next, ids), ordered(current, ids))) {
      return say('Your workspace already matches that request.');
    }
    pending = { type: action.type, next, ids };
    ui.apply.disabled = false;
    say(`Preview: ${message}`);
  }

  function apply() {
    if (!checkContext() || !ui.dialog.open || !pending) return;
    if (!same(available(), pending.ids)) return discard('Navigation changed. Preview the request again.');
    const { type, next } = pending;
    if (type === 'undo') history.pop();
    else {
      history.push(current);
      if (history.length > 40) history.shift();
    }
    current = next;
    renderApp();
    // Keep focus in the review area when Apply becomes disabled.
    ui.result.focus({ preventScroll: true });
    discard(`${type === 'undo' ? 'Undone' : type === 'reset' ? 'Reset' : 'Applied'}: ${summary(current, available())}.`);
    renderPanel();
  }

  function el(tag, attrs = {}, ...children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }

  function button(text, onClick, attrs = {}) {
    const node = el('button', { type: 'button', ...attrs }, text);
    node.addEventListener('click', onClick);
    return node;
  }

  function renderPanel() {
    const ids = available();
    ui.live.textContent = summary(current, ids);
    for (const [type, value, node] of ui.choices) node.setAttribute('aria-pressed', String(current[type] === value));
    ui.undo.disabled = history.length === 0;
    if (!same(ids, ui.ids)) {
      for (const select of [ui.module, ui.relative]) {
        const last = select.value;
        select.replaceChildren(...ids.map(id => el('option', { value: id }, labels[id])));
        if (ids.includes(last)) select.value = last;
      }
      if (ids.length > 1 && ui.module.value === ui.relative.value) ui.relative.selectedIndex = 1;
      ui.ids = ids;
    }
    ui.move.disabled = ids.length < 2;
  }

  function makePanel() {
    const close = button('×', () => ui.dialog.close(), { class: 'br-wb-close', 'aria-label': 'Close' });
    const title = el('h2', { id: 'br-wb-title', tabindex: '-1' }, 'Customise your workspace');
    const live = el('p', { class: 'br-wb-current' });
    const choices = [];
    function choice(type, value, name, detail) {
      const node = button(name, () => propose({ type, value }), { 'aria-pressed': 'false' });
      if (detail) node.append(el('small', {}, detail));
      choices.push([type, value, node]);
      return node;
    }
    const finish = el('fieldset', {}, el('legend', {}, 'Finish'), el('div', { class: 'br-wb-finishes' },
      ...Object.entries(finishes).map(([id, [name, detail]]) => {
        const node = choice('finish', id, name, detail);
        node.dataset.swatch = id;
        node.prepend(el('span', { class: 'br-wb-swatch', 'aria-hidden': 'true' }));
        return node;
      })));
    const density = el('fieldset', {}, el('legend', {}, 'Density'), el('div', { class: 'br-wb-row' },
      ...['comfortable', 'compact'].map(id => choice('density', id, cap(id)))));
    const module = el('select', { 'aria-label': 'Destination to move' });
    const relative = el('select', { 'aria-label': 'Reference destination' });
    const position = el('select', { 'aria-label': 'Position' }, ...['First', 'Above', 'Below'].map(value => el('option', {}, value)));
    position.addEventListener('change', () => { relative.disabled = position.value === 'First'; discard(); });
    module.addEventListener('change', () => discard());
    relative.addEventListener('change', () => discard());
    relative.disabled = true;
    const move = button('Preview move', () => propose({ type: 'move', id: module.value,
      relative: position.value === 'First' ? null : relative.value, after: position.value === 'Below' }));
    const nav = el('fieldset', {}, el('legend', {}, 'Navigation'),
      el('p', {}, 'Reorder the tabs shown here on desktop and phone. More stays unchanged.'),
      el('div', { class: 'br-wb-move' }, module, position, relative, move));
    const input = el('input', { id: 'br-wb-request', maxlength: '140', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'Put Gigs above Releases' });
    input.addEventListener('input', () => discard());
    const preview = el('button', { type: 'submit' }, 'Preview request');
    const form = el('form', { class: 'br-wb-request' }, el('label', { for: 'br-wb-request' }, 'Workspace request'),
      el('div', { class: 'br-wb-row br-wb-request-row' }, input, preview));
    form.addEventListener('submit', event => { event.preventDefault(); propose(parse(input.value)); });
    const examples = el('details', {}, el('summary', {}, 'Supported requests'),
      el('p', {}, 'One request at a time. This uses fixed phrases, not AI. It can change finish, density or tab order, or undo or reset your layout. Requests stay in this tab. It cannot change account data, routes or playback.'),
      el('div', { class: 'br-wb-row' }, ...['Use Tape', 'Make the layout compact', 'Prioritise Gigs', 'Put Gigs above Releases', 'Undo', 'Reset layout'].map(phrase =>
        button(phrase, () => { input.value = phrase; propose(parse(phrase)); }))));
    const result = el('p', { class: 'br-wb-result', role: 'status', 'aria-atomic': 'true', tabindex: '-1' });
    const undo = button('Undo', () => propose({ type: 'undo' }));
    const reset = button('Reset layout', () => propose({ type: 'reset' }));
    const applyButton = button('Apply changes', apply, { class: 'br-wb-apply', disabled: '' });
    const dialog = el('dialog', { id: 'br-workbench', 'aria-labelledby': title.id },
      el('header', {}, el('p', { class: 'br-wb-kicker' }, 'BandRaven / Workbench'), title,
        el('p', {}, 'Preview a change before applying it. Your layout resets when you leave or reload this page.'), close),
      el('div', { class: 'br-wb-body' }, live, el('div', { class: 'br-wb-settings' }, finish, density), nav, form, examples),
      el('footer', {}, result, el('div', { class: 'br-wb-row br-wb-actions' }, undo, reset, applyButton)));
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      discard();
      input.value = '';
      if (opener?.isConnected && context() === scope) opener.focus({ preventScroll: true });
      opener = null;
    });
    // Prevent app-wide keyboard shortcuts while leaving native form and Escape behavior intact.
    dialog.addEventListener('keydown', event => event.stopPropagation());
    doc.body.append(dialog);
    return { dialog, title, live, choices, module, relative, move, input, result, undo, apply: applyButton, ids: [] };
  }

  function open(event, trigger) {
    if (!checkContext()) return;
    event.preventDefault();
    ui ||= makePanel();
    if (ui.dialog.open) return;
    opener = trigger;
    renderPanel();
    ui.dialog.showModal();
    ui.title.focus({ preventScroll: true });
    ui.dialog.scrollTop = 0;
  }

  const style = el('style', { id: 'br-workbench-style' }, `
    :root {
      --wb-ink: #f1ede8; --wb-muted: #bcb2ad; --wb-dark: #121112; --wb-panel: #1b1819;
      --wb-border: #504846; --wb-edge: #736561; --wb-touch: 44px; --wb-width: 700px; --wb-gap: 20px;
      --wb-radius: 16px; --wb-amber: #e6ba80; --wb-slate: #a4c7e4; --wb-tape: #f4a1a2;
      --wb-swatch-desk: #253441; --wb-swatch-crate: #302216; --wb-swatch-groove: #59422a; --wb-swatch-tape: #382750;
      --wb-rail: var(--ph-bright, var(--wb-amber));
      --wb-focus: #eed0a6; --wb-veil: rgb(0 0 0 / 72%);
    }
    html[data-finish="desk"] { --wb-rail: var(--ph-bright, var(--wb-slate)); }
    html[data-finish="tape"] { --wb-rail: var(--ph-bright, var(--wb-tape)); }
    /* Fallback for the stock shell when the Phase 2 finish sheet is not mounted. */
    html:not(:has(#br-phase2-styles))[data-finish="desk"] body:has(#appStage:not(.hidden)) { --surface: #141f2b; --bg: #0a1016; }
    html:not(:has(#br-phase2-styles))[data-finish="crate"] body:has(#appStage:not(.hidden)) { --surface: #211a15; --bg: #100d0b; }
    html:not(:has(#br-phase2-styles))[data-finish="tape"] body:has(#appStage:not(.hidden)) { --surface: #201830; --bg: #110d18; }
    #br-workbench {
      box-sizing: border-box; position: fixed; inset: auto var(--s4) var(--s4) auto; margin: 0;
      inline-size: min(var(--wb-width), calc(100vw - 2 * var(--s4))); max-inline-size: none;
      max-block-size: calc(100dvh - 2 * var(--s4)); overscroll-behavior: contain;
      padding: 0; border: 1px solid var(--wb-edge); border-radius: var(--wb-radius);
      background: var(--wb-dark); color: var(--wb-ink); color-scheme: dark; font: 14px/1.45 var(--ui);
      box-shadow: var(--shadow-strong); overflow: auto;
    }
    #br-workbench::backdrop { background: var(--wb-veil); }
    #br-workbench header, #br-workbench .br-wb-body, #br-workbench footer { padding: var(--wb-gap); }
    #br-workbench header { position: relative; border-bottom: 1px solid var(--wb-border); border-top: 3px solid var(--wb-rail); padding-inline-end: calc(var(--wb-touch) + 2 * var(--s3)); background: var(--wb-panel); }
    #br-workbench h2 { margin: 0 0 var(--s2); font: 650 clamp(20px, 4vw, 29px)/1.15 var(--ui); letter-spacing: -.035em; }
    #br-workbench p { margin: 0; color: var(--wb-muted); }
    #br-workbench .br-wb-kicker { color: var(--wb-rail); font: 12px/1.3 var(--mono); text-transform: uppercase; letter-spacing: .12em; margin-bottom: var(--s2); }
    #br-workbench .br-wb-close { position: absolute; inset: var(--s2) var(--s2) auto auto; min-inline-size: var(--wb-touch); padding: 0; font-size: 23px; }
    #br-workbench .br-wb-body { display: grid; gap: var(--s4); }
    #br-workbench .br-wb-current { font: 12px/1.45 var(--mono); color: var(--wb-rail); }
    #br-workbench .br-wb-settings { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--s4); }
    #br-workbench fieldset { margin: 0; min-inline-size: 0; border: 0; padding: 0; }
    #br-workbench legend, #br-workbench label { font-weight: 650; color: var(--wb-ink); padding: 0; margin-bottom: var(--s2); }
    #br-workbench fieldset p { margin-bottom: var(--s2); }
    #br-workbench button, #br-workbench input, #br-workbench select {
      min-block-size: var(--wb-touch); min-inline-size: 0; border: 1px solid var(--wb-edge);
      border-radius: var(--r-lg); background: var(--wb-panel); color: var(--wb-ink); font: inherit; padding: var(--s2) var(--s3);
    }
    #br-workbench button:not(:disabled), #br-workbench summary { cursor: pointer; }
    #br-workbench button:not(:disabled):hover { border-color: var(--wb-rail); }
    #br-workbench :focus-visible { outline: 2px solid var(--wb-focus); outline-offset: 2px; }
    #br-workbench :disabled { opacity: .53; }
    #br-workbench button[aria-pressed="true"] { border-color: var(--wb-rail); box-shadow: inset 0 0 0 1px var(--wb-rail); }
    #br-workbench .br-wb-finishes { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: var(--s2); }
    #br-workbench .br-wb-finishes button { text-align: start; padding: var(--s2); }
    #br-workbench small { color: var(--wb-muted); display: block; font-size: 11px; }
    #br-workbench .br-wb-swatch { display: block; border-radius: var(--r-sm); block-size: var(--s4); margin-bottom: var(--s1); }
    #br-workbench [data-swatch="desk"] .br-wb-swatch { background: linear-gradient(110deg, var(--wb-swatch-desk), var(--wb-slate)); }
    #br-workbench [data-swatch="crate"] .br-wb-swatch { background: repeating-radial-gradient(circle at 22% 55%, var(--wb-swatch-crate) 0 2px, var(--wb-swatch-groove) 2px 3px, var(--wb-amber) 4px 5px); }
    #br-workbench [data-swatch="tape"] .br-wb-swatch { background: repeating-linear-gradient(90deg, var(--wb-swatch-tape) 0 5px, var(--wb-tape) 5px 8px); }
    #br-workbench .br-wb-row { display: flex; flex-wrap: wrap; gap: var(--s2); align-items: start; }
    #br-workbench .br-wb-move { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)) auto; gap: var(--s2); }
    #br-workbench label { display: block; }
    #br-workbench input { flex: 1 1 12em; }
    #br-workbench summary { min-block-size: var(--wb-touch); align-content: center; color: var(--wb-rail); overflow-wrap: anywhere; }
    #br-workbench details p { margin: 0 0 var(--s2); }
    #br-workbench footer { position: sticky; bottom: 0; border-top: 1px solid var(--wb-border); background: var(--wb-panel); }
    #br-workbench .br-wb-result:not(:empty) { color: var(--wb-ink); margin-bottom: var(--s3); }
    #br-workbench .br-wb-apply { margin-inline-start: auto; font-weight: 700; }
    #br-workbench .br-wb-apply:not(:disabled) { background: var(--wb-rail); border-color: var(--wb-rail); color: var(--wb-dark); }
    @media (max-width: 560px) {
      #br-workbench { inset: auto 0 0; inline-size: 100%; max-block-size: 94dvh; border-radius: var(--wb-radius) var(--wb-radius) 0 0; }
      #br-workbench .br-wb-settings { grid-template-columns: 1fr; }
      #br-workbench .br-wb-move { grid-template-columns: repeat(2,minmax(0,1fr)); }
      #br-workbench footer { padding-bottom: max(var(--wb-gap), env(safe-area-inset-bottom)); }
    }
  `);
  doc.head.append(style);
  scope = context();
  renderApp();

  // App renders own these groups. Reorder only the links they actually expose.
  const observer = new MutationObserver(() => {
    checkContext();
    renderApp();
    if (ui?.dialog.open) renderPanel();
  });
  observer.observe(stage, { attributes: true, attributeFilter: ['class'] });
  for (const id of groups) {
    const group = doc.getElementById(id);
    if (group) observer.observe(group, { childList: true });
  }
  doc.addEventListener('click', event => {
    const trigger = event.target.closest?.('#br-workbench-open');
    if (trigger) open(event, trigger);
  });
  doc.addEventListener('click', event => {
    if (event.target.closest?.('#signOutBtn')) clearSession();
  }, true);
  window.addEventListener('popstate', checkContext);
  window.addEventListener('pagehide', clearSession);
  window.addEventListener('pageshow', checkContext);
})();
