/* BandRaven — personal Library stars and tags. */
(function () {
  'use strict';
  const BR = window.BR;
  const views = new WeakMap();
  const ranks = new WeakMap();
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  const empty = { starred: false, tags: [] };
  const icons = {
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg>',
    tags: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h8l10 10-7 7L4 11z"/><circle cx="8" cy="8" r="1"/></svg>',
  };
  const active = view => view.node.isConnected && (demo || view.userId === BR.state.user?.id);
  const identity = row => ({ kind: row.closest('.lib-list').dataset.kind, id: row.dataset.id });
  const key = item => `${item.kind}:${item.id}`;
  const get = (view, row) => view.items.get(key(identity(row))) || empty;
  const all = (root, selector) => [...root.querySelectorAll(selector)];
  const canonical = value => value.normalize('NFC').trim().replace(/\s+/gu, ' ');

  async function transport(change) {
    if (demo) {
      const api = window.BRDemo?.api;
      if (!api) throw new Error('unavailable');
      const data = await (change ? api.saveOrganisation(change) : api.getOrganisation());
      if (data.error) throw new Error(data.error);
      return data;
    }
    const response = await fetch('/library/organise', change ? {
      method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
    } : { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.error) throw new Error(data?.error || 'unavailable');
    return data;
  }

  function confirmed(data) {
    return Array.isArray(data?.items) && data.items.every(item => item &&
      ['artist', 'label'].includes(item.kind) && typeof item.id === 'string' && typeof item.starred === 'boolean' &&
      Array.isArray(item.tags) && item.tags.every(tag => typeof tag === 'string'));
  }

  function button(action, label, content, className) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.dataset.org = action;
    el.setAttribute('aria-label', label);
    el.title = label;
    el.innerHTML = content;
    return el;
  }

  function decorate(view, row) {
    if (!row.dataset.id) return;
    const nameNode = row.querySelector('.lib-name');
    const name = nameNode?.firstChild?.textContent?.trim() || nameNode?.textContent.trim();
    if (!name) return;
    const value = get(view, row);
    let star = row.querySelector('[data-org="star"]');
    if (!star) {
      star = button('star', 'Star ' + name, icons.star, 'org-icon');
      const tags = button('tags', 'Edit tags for ' + name, icons.tags, 'org-icon');
      tags.setAttribute('aria-haspopup', 'dialog');
      nameNode.after(star, tags);
      row.dataset.orgName = name;
    }
    star.setAttribute('aria-pressed', String(value.starred));
    star.title = (value.starred ? 'Unstar ' : 'Star ') + name;
    const tags = row.querySelector('[data-org="tags"]');
    for (const action of [star, tags]) action.setAttribute('aria-disabled', String(!view.ready || view.busy));
    const wrap = row.closest('.lib-row-wrap');
    let chips = wrap.querySelector('.org-tags');
    if (value.tags.length && !chips) {
      chips = document.createElement('ul');
      chips.className = 'org-tags';
      chips.setAttribute('aria-label', 'Tags for ' + name);
      row.after(chips);
    }
    if (chips) {
      const signature = JSON.stringify(value.tags);
      if (chips.dataset.signature !== signature) {
        chips.dataset.signature = signature;
        chips.replaceChildren(...value.tags.map(tag => {
          const li = document.createElement('li');
          li.className = 'chip';
          li.textContent = tag;
          return li;
        }));
      }
      chips.hidden = value.tags.length === 0;
    }
    const select = row.querySelector('.lib-check');
    if (select) {
      const selected = BR.state.selected.has(row.dataset.key);
      select.setAttribute('role', 'checkbox');
      select.setAttribute('aria-label', 'Select ' + name);
      select.setAttribute('aria-checked', String(selected));
      select.tabIndex = 0;
      row.classList.toggle('sel', selected);
    }
  }

  function syncOptions(view) {
    const tags = new Map();
    for (const [kind, followed] of [['artist', BR.state.libArtists], ['label', BR.state.libLabels]]) {
      for (const item of followed) {
        const value = view.items.get(key({ kind, id: item.id }));
        for (const tag of value?.tags || []) if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
      }
    }
    const signature = JSON.stringify([...tags]);
    if (view.tagOptions !== signature) {
      const previous = view.tag.value;
      view.tagOptions = signature;
      view.tag.replaceChildren(new Option('All tags', ''), ...[...tags].sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => new Option(v, k)));
      view.tag.value = tags.has(previous) ? previous : '';
    }
  }

  function prepare(node) {
    const view = views.get(node);
    if (!view || !active(view)) return null;
    const focused = document.activeElement;
    for (const list of all(node, '.lib-list[data-kind]')) {
      const wraps = all(list, ':scope > .lib-row-wrap');
      const entries = wraps.map((wrap, index) => {
        const row = wrap.querySelector('.lib-row');
        decorate(view, row);
        if (!ranks.has(wrap)) ranks.set(wrap, index);
        return { wrap, rank: ranks.get(wrap), star: view.first.checked && row.dataset.id ? Number(get(view, row).starred) : 0 };
      });
      entries.sort((a, b) => b.star - a.star || a.rank - b.rank).forEach(({ wrap }, index) => {
        const current = list.children[index];
        if (wrap === current) return;
        if (list.moveBefore) list.moveBefore(wrap, current || null);
        else list.insertBefore(wrap, current || null);
      });
    }
    if (view.bulk) selection(view.bulk);
    syncOptions(view);
    // Moving a focused row can blur its button in some browsers.
    if (focused && document.activeElement !== focused && node.contains(focused)) focused.focus({ preventScroll: true });
    return view;
  }

  function finish(view) {
    for (const list of all(view.node, '.lib-list[data-kind]')) {
      const wraps = all(list, ':scope > .lib-row-wrap');
      const shown = wraps.filter(wrap => wrap.style.display !== 'none').length;
      let message = list.querySelector('.org-empty');
      if (wraps.length && !shown && view.filtered() && !message) {
        message = document.createElement('p');
        message.className = 'org-empty';
        message.textContent = list.dataset.kind === 'artist' ? 'No artists match these filters.' : 'No labels match these filters.';
        list.append(message);
      }
      if (message) message.hidden = shown > 0 || !view.filtered();
      if (demo && wraps.length) {
        const count = list.parentElement.querySelector('.lib-col-title .ct');
        if (count) count.textContent = view.filtered() ? `${shown}/${wraps.length}` : String(wraps.length);
      }
    }
  }

  function paintDemo(node) {
    const view = prepare(node);
    if (!view) return;
    for (const row of all(node, '.lib-row')) row.closest('.lib-row-wrap').style.display = view.matches(row) ? '' : 'none';
    view.finish();
  }

  function selection(bar) {
    const node = bar.closest('.org-library');
    if (!node) return;
    const view = views.get(node);
    bar.inert = BR.state.selected.size === 0;
    view.bulkButton.setAttribute('aria-disabled', String(!view.ready || view.busy));
    for (const row of all(node, '.lib-row[data-key]')) {
      row.querySelector('.lib-check')?.setAttribute('aria-checked', String(BR.state.selected.has(row.dataset.key)));
    }
  }

  async function apply(view, change) {
    if (!active(view) || !view.ready || view.busy) throw new Error('unavailable');
    view.busy = true;
    prepare(view.node);
    try {
      const data = await transport(change);
      const expected = new Set(change.items.map(key));
      if (!confirmed(data) || data.items.length !== expected.size || !data.items.every(item => expected.delete(key(item)))) {
        throw new Error('unavailable');
      }
      if (!active(view)) return;
      for (const item of data.items) {
        if (item.starred || item.tags.length) view.items.set(key(item), item);
        else view.items.delete(key(item));
      }
    } finally {
      view.busy = false;
      if (active(view)) {
        const focus = document.activeElement;
        view.paint();
        if (focus?.matches('.org-icon') && view.node.contains(focus) && !focus.closest('.lib-row-wrap')?.getClientRects().length) view.starred.focus();
      }
    }
  }

  function editor(view, trigger, items, row) {
    if (!items.length || view.node.querySelector('.org-dialog[open]')) return;
    const bulk = !row;
    const dialog = document.createElement('dialog');
    dialog.className = 'org-dialog';
    dialog.setAttribute('aria-labelledby', 'org-dialog-title');
    dialog.innerHTML = `<form><h2 id="org-dialog-title"></h2>
      <label for="org-draft">${bulk ? 'Tag' : 'Tags, one per line'}</label>
      ${bulk ? '<input id="org-draft" class="input" maxlength="40" required>' : '<textarea id="org-draft" class="input" rows="5"></textarea>'}
      <p class="org-hint" id="org-tag-hint"></p><p class="org-error" role="alert"></p>
      <div class="org-dialog-actions"><button type="button" class="btn btn-ghost">Cancel</button>
      <button type="submit" class="btn btn-primary">${bulk ? 'Apply tag' : 'Save tags'}</button></div></form>`;
    const draft = dialog.querySelector('#org-draft');
    const hint = dialog.querySelector('.org-hint');
    const error = dialog.querySelector('.org-error');
    const [cancel, save] = all(dialog, 'button');
    dialog.querySelector('h2').textContent = bulk ? 'Tag selected items' : 'Tags for ' + row.dataset.orgName;
    hint.textContent = bulk ? `Add a tag to ${items.length} selected ${items.length === 1 ? 'item' : 'items'}. Existing tags stay.` : 'Up to 20 tags, 40 characters each. Remove a line to delete its tag.';
    draft.setAttribute('aria-describedby', 'org-tag-hint');
    if (!bulk) draft.value = get(view, row).tags.join('\n');
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (save.disabled) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (active(view)) (trigger.getClientRects().length ? trigger : view.starred).focus({ preventScroll: true });
    });
    cancel.onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      error.textContent = '';
      const seen = new Set();
      const tags = draft.value.split('\n').map(canonical).filter(tag => {
        if (!tag || seen.has(tag.toLowerCase())) return false;
        seen.add(tag.toLowerCase());
        return true;
      });
      if ((bulk && tags.length !== 1) || tags.length > 20 || tags.some(tag => tag.length > 40 || /[\p{Cc}\p{Cs}]/u.test(tag))) {
        error.textContent = bulk ? 'Enter a tag of 1 to 40 characters.' : 'Use up to 20 tags, with 1 to 40 characters per tag and no control characters.';
        draft.focus();
        return;
      }
      cancel.disabled = save.disabled = draft.readOnly = true;
      dialog.setAttribute('aria-busy', 'true');
      try {
        await apply(view, bulk ? { items, addTag: tags[0] } : { items, tags });
        if (active(view)) {
          if (bulk) view.status.textContent = 'Tag added to selected items.';
          dialog.close();
        }
      } catch (failure) {
        error.textContent = failure.message === 'tag_limit' ? 'At least one selected item already has 20 tags.'
          : failure.message === 'not_followed' ? 'An item is no longer followed. Reopen the library and try again.' : 'Couldn’t save tags. Try again.';
        draft.focus();
      } finally {
        cancel.disabled = save.disabled = draft.readOnly = false;
        dialog.removeAttribute('aria-busy');
      }
    };
    view.node.append(dialog);
    dialog.showModal();
    draft.focus();
  }

  function mount(node, repaint) {
    const toolbar = document.createElement('div');
    toolbar.className = 'org-filters';
    toolbar.innerHTML = `<div role="group" aria-label="Organise library">
      <label><input type="checkbox" data-org-filter="star" disabled> Starred only</label>
      <label><input type="checkbox" data-org-filter="first" disabled> Favourites first</label>
      <label for="org-tag-filter">Filter by tag</label>
      <select class="input" id="org-tag-filter" disabled><option value="">All tags</option></select>
      <button type="button" class="btn btn-sm" data-org="retry" hidden>Try again</button>
      </div><p class="org-status" role="status">Loading stars and tags…</p>`;
    const after = node.querySelector(demo ? '.demo-library-search' : '.lib-toolbar');
    if (!after) return;
    after.after(toolbar);
    node.classList.add('org-library');
    const [starred, first, tag] = all(toolbar, 'input,select');
    const retry = toolbar.querySelector('[data-org="retry"]');
    const status = toolbar.querySelector('[role="status"]');
    const view = { node, starred, first, tag, status, userId: BR.state.user?.id,
      ready: false, busy: false, items: new Map(), paint: repaint || (() => paintDemo(node)),
      filtered: () => starred.checked || Boolean(tag.value),
      matches(row) {
        const item = row.dataset.id ? get(view, row) : empty;
        return (!starred.checked || item.starred) && (!tag.value || item.tags.some(value => value.toLowerCase() === tag.value));
      },
      finish: () => finish(view),
    };
    views.set(node, view);
    view.bulk = node.querySelector('#bulkbar');
    if (view.bulk) {
      view.bulkButton = button('bulk', 'Tag selected', 'Tag selected', 'btn btn-sm btn-ghost');
      view.bulkButton.setAttribute('aria-haspopup', 'dialog');
      view.bulk.querySelector('#bulkDel').before(view.bulkButton);
      selection(view.bulk);
    }
    toolbar.addEventListener('change', view.paint);
    node.addEventListener('keydown', event => {
      if (!event.target.matches('.lib-check[role="checkbox"]') || ![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      event.target.click();
    });
    node.addEventListener('click', async event => {
      const control = event.target.closest('button[data-org]');
      if (!control || !active(view)) return;
      const action = control.dataset.org;
      if (action === 'retry') return load();
      if (!view.ready || view.busy) return;
      if (action === 'bulk') {
        const rows = all(node, '.lib-row[data-key]').filter(row => row.dataset.id && BR.state.selected.has(row.dataset.key));
        if (rows.length > 500) { BR.toast('Select up to 500 items to tag at once', '', 'err'); return; }
        return editor(view, control, rows.map(identity), null);
      }
      const row = control.closest('.lib-row');
      const items = [identity(row)];
      if (action === 'tags') return editor(view, control, items, row);
      if (action === 'star') {
        try {
          await apply(view, { items, starred: !get(view, row).starred });
          status.classList.remove('org-error');
          if (active(view)) status.textContent = '';
        } catch (_) {
          if (active(view)) {
            status.classList.add('org-error');
            status.textContent = 'Couldn’t change the star. Try again.';
          }
        }
      }
    });

    async function load() {
      retry.hidden = true;
      status.classList.remove('org-error');
      status.textContent = 'Loading stars and tags…';
      try {
        const data = await transport();
        if (!confirmed(data)) throw new Error('unavailable');
        if (!active(view)) return;
        view.items = new Map(data.items.map(item => [key(item), item]));
        view.ready = true;
        starred.disabled = first.disabled = tag.disabled = false;
        status.textContent = '';
      } catch (_) {
        if (!active(view)) return;
        status.classList.add('org-error');
        status.textContent = 'Couldn’t load stars or tags.';
        retry.hidden = false;
      }
      view.paint();
    }
    load();
  }

  BR.organise = {
    mount, prepare, paintDemo, selection,
    clearFilters(node) {
      const view = views.get(node);
      if (view) { view.starred.checked = false; view.tag.value = ''; }
    },
    forget(node, kind, id) { views.get(node)?.items.delete(key({ kind, id })); },
  };
})();
