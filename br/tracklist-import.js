/* BandRaven — local parsing and review of setlists and DJ tracklists. */
(function (root) {
  'use strict';

  const MAX_SIZE = 256 * 1024;
  const MAX_ROWS = 500;
  const columns = {
    artist: ['artist', 'artistname', 'performer', 'trackartist'],
    title: ['title', 'track', 'tracktitle', 'trackname', 'song', 'songtitle'],
    label: ['label', 'recordlabel', 'labelname'],
    remixer: ['remixer', 'remixers', 'remixby'],
  };
  const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const key = value => clean(value).normalize('NFC').toLowerCase();
  const unknown = /^(?:\?+|[-–—]+|n\/?a|none|various(?: artists)?|v\.?a\.?|(?:uncredited|untitled|unreleased|unknown|unidentified)(?: (?:artist|performer|label|remixer|track))?|[\[(]?(?:tba|tbd|id(?:\s*[:#-]?\s*\d+|\??))[\])]?)$/iu;
  const name = value => {
    const text = clean(value);
    return text && !unknown.test(text) && /[\p{L}\p{N}]/u.test(text) && !/[\p{Cc}]/u.test(text) && !/^(?:https?:\/\/|www\.)/i.test(text) ? text : '';
  };
  const compound = value => /\s(?:feat\.?|ft\.?|featuring|vs\.?|b2b|\/|\+)\s/iu.test(value);
  const collaborators = /\s+(?:feat\.?|ft\.?|featuring|b2b)\s+/iu;
  const noise = /^(?:https?:\/\/|www\.|@\w|#\w|w\/\s|repost(?:ed)?\b|track\s*list\b|set\s*list\b|dj\s*set\b|track\s*ids?\b|(?:(?:huge|many|big|special)\s+)?thanks\b|(?:listen|watch|download)\b|recorded\s+(?:live|at)\b|link\s+in\s+bio\b)/iu;
  const decoration = /^(?:\s*\p{Extended_Pictographic}[\ufe0f\u200d\p{Emoji_Modifier}]*)+\s*/u;
  const headings = cells => cells.map(cell => {
    const heading = key(cell).replace(/[\s_-]/g, '');
    return Object.keys(columns).find(type => columns[type].includes(heading));
  });

  function csvRows(source) {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (quoted) {
        if (ch !== '"') cell += ch;
        else if (source[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (ch === ',' || ch === '\n') {
        row.push(cell);
        cell = '';
        closed = false;
        if (ch === '\n') { rows.push(row); row = []; }
      } else if (ch === '"' && !cell.trim() && !closed) {
        cell = '';
        quoted = true;
      } else if (closed ? !/\s/.test(ch) : ch === '"') {
        throw new Error('Check the quotes in the CSV file.');
      } else if (!closed) cell += ch;
    }
    if (quoted) throw new Error('Close the unfinished quote in the CSV file.');
    rows.push([...row, cell]);
    return rows;
  }

  function stripPrefix(line) {
    const clock = /^(?:\[|\()?\d{1,3}:[0-5]\d(?::[0-5]\d)?(?:[.,]\d+)?(?:\]|\))?(?=$|\s|[-–—])\s*(?:[-–—]\s+)?/;
    const number = /^(?:#\s*\d{1,4}\s*(?:[.)]|[-–—])?\s+|\d{1,4}(?:[.)]|\s+[-–—])\s+|\d{1,4}\s+(?=(?:\[|\()?\d{1,3}:))/;
    return line.trim().replace(number, '').replace(clock, '').replace(number, '').replace(clock, '').trim();
  }

  function parse(input, { performer = '', format = 'auto' } = {}) {
    if (input.length > MAX_SIZE) throw new Error('Use a list smaller than 256 KB.');
    const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const first = source.split('\n').find(line => line.trim()) || '';
    let header = [];
    if (first.includes(',')) {
      try { header = headings(csvRows(first)[0]); } catch (_) { /* A text line may contain quotes. */ }
    }
    const csv = format === 'csv' || (format !== 'text' && header.includes('title'));
    const records = csv ? csvRows(source) : source.split('\n');
    const nonempty = records.map((record, i) => ({ record, number: i + 1 }))
      .filter(({ record }) => (csv ? record : [record]).some(cell => clean(cell)));
    if (nonempty.length > MAX_ROWS + (csv ? 1 : 0)) throw new Error('Use a list with no more than 500 tracks.');
    const rows = [], issues = [];
    const fallback = name(performer);
    let order = ['artist', 'title', 'label', 'remixer'];
    let hasHeader = false;
    if (csv && nonempty.length) {
      const firstRow = nonempty[0].record;
      const mapped = headings(firstRow);
      if (mapped.includes('title')) {
        const recognized = mapped.filter(Boolean);
        if (new Set(recognized).size !== recognized.length) throw new Error('Use each CSV heading only once.');
        order = mapped;
        hasHeader = true;
        nonempty.shift();
      } else if (mapped.some(Boolean) || firstRow.some(cell => /^(?:name|length|bpm|duration|timestamp)$/i.test(clean(cell)))) {
        throw new Error('Add a Title column to the CSV file.');
      }
    }
    for (const { record, number } of nonempty) {
      let artist = '', title = '', label = '', remixer = '', uncertain = false;
      if (csv) {
        if (record.length > order.length || (!hasHeader && record.length < 2)) {
          issues.push(number);
          continue;
        }
        const at = column => clean(record[order.indexOf(column)]);
        const rawArtist = at('artist');
        artist = rawArtist ? name(rawArtist) : fallback;
        title = at('title');
        label = name(at('label'));
        remixer = name(at('remixer'));
        uncertain = !hasHeader || compound(artist);
      } else {
        const line = stripPrefix(record.trim().replace(decoration, '')).replace(decoration, '').replace(/^(?:[•●▪*]|[-–—])\s+/u, '');
        if (!line || noise.test(line) || /^#|^\*{2,}/.test(line) || /^\d{1,3}:\d{2}(?::\d{2})?$/.test(line)) continue;
        // A transition annotation is not a second track credit or the first track's label.
        const entry = line.split(/\s+w\/\s+(?=.*\s[-–—]\s)/i).shift().replace(/\s+(?:https?:\/\/|www\.).*$/i, '');
        const bracket = /\s+\[([^\[\]]+)\]\s*$/.exec(entry);
        const body = bracket ? entry.slice(0, bracket.index) : entry;
        const divider = /\s+[-–—]\s+/.exec(body);
        const rest = divider ? body.slice(divider.index + divider[0].length) : body;
        artist = divider ? name(body.slice(0, divider.index)) : fallback;
        title = clean(rest);
        label = name(bracket?.[1]);
        uncertain = !!(divider && /\s[-–—]\s/.test(rest)) || compound(artist);
      }
      if (!title) { issues.push(number); continue; }
      const remix = /\s*\(([^()]+?)\s+remix\)\s*$/iu.exec(title);
      const feature = /\((?:feat\.?|ft\.?|featuring)\s+([^()]+)\)/iu.exec(title);
      rows.push({ artist, title, label, remixer: remixer || name(remix?.[1]), guest: name(feature?.[1]), uncertain });
    }
    if (rows.length > MAX_ROWS) throw new Error('Use a list with no more than 500 tracks.');
    return { rows, issues };
  }

  function credits(rows, { mode = 'both', remixers = false } = {}) {
    const found = new Map();
    function add(kind, value, row, role) {
      if (!value) return;
      const id = kind + ':' + key(value);
      if (!found.has(id)) found.set(id, { kind, name: value, sources: [] });
      found.get(id).sources.push({ row, role });
    }
    rows.forEach(row => {
      if (mode !== 'labels') {
        add('artist', row.artist, row, 'artist');
        if (row.artist) add('artist', row.guest, row, 'guest');
        if (remixers) add('artist', row.remixer, row, 'remixer');
      }
      if (mode !== 'artists') add('label', row.label, row, 'label');
    });
    return Array.from(found.values());
  }

  const labels = {
    ready: 'Recognised', existing: 'Already followed', unmatched: 'No exact match',
    ambiguous: 'Multiple exact matches', failedSearch: 'Search unavailable', incomplete: 'More matches may exist',
    added: 'Added', failed: 'Couldn’t confirm the follow', invalid: 'Enter a valid name',
  };
  const kindNames = { artist: 'Artist', label: 'Label' };
  const types = { artist: 'artists', label: 'labels' };
  const modes = new Set(['artists', 'labels', 'both']);
  const MAX_LOOKUPS = 100;

  async function parallel(items, action) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(2, items.length) }, async () => {
      while (next < items.length) await action(items[next++]);
    }));
  }

  function open(trigger, refreshLibrary) {
    const { BR, API } = root;
    const demo = new URLSearchParams(root.location.search).get('demo') === '1';
    const userId = BR.state.user?.id;
    if (!userId || !API || (demo && API !== root.BRDemo?.api) || document.querySelector('.tracklist-import[open]')) return;
    const pref = 'bandraven:tracklist-mode:v1:' + userId;
    const active = () => dialog.open && trigger.isConnected && root.API === API && BR.state.user?.id === userId;
    let busy = false, saving = false, batch = [], rows = [], library, scopes = new Map(), capped = false;
    let results = [], attempted = new Set();
    let format = 'auto', edit = null, loadFile = 0, skipped = 0;
    const dialog = document.createElement('dialog');
    dialog.className = 'tracklist-import';
    dialog.setAttribute('aria-labelledby', 'tracklist-import-title');
    dialog.innerHTML = `
      <header class="tracklist-head"><h2 id="tracklist-import-title">Import tracklist</h2><button type="button" class="btn btn-sm" data-tl="close">Close</button></header>
      <p class="tracklist-status" role="status" aria-live="polite"></p>
      <div class="tracklist-body">
        <section class="tracklist-source">
          ${demo ? '<p>Try it with a fictional artist or label from the demo library.</p>' : ''}
          <label for="tracklist-paste">Paste tracklist</label>
          <textarea class="input" id="tracklist-paste" rows="6" maxlength="${MAX_SIZE}" placeholder="01. 00:42 Artist - Track [Label]"></textarea>
          <label>Select TXT or CSV <input id="tracklist-file" type="file" accept=".txt,.csv,text/plain,text/csv"></label>
          <p>For pasted CSV, include a Title heading. Add Artist, Label or Remixer columns where available.</p>
          <div class="tracklist-options">
            <label>Default performer (optional)<input class="input" id="tracklist-performer" maxlength="256" placeholder="For tracks without an artist"></label>
            <label>Import<select class="input" id="tracklist-mode"><option value="artists">Artists</option><option value="labels">Labels</option><option value="both">Artists and labels</option></select></label>
          </div>
          <label class="tracklist-check"><input type="checkbox" id="tracklist-remixers"> Include remixers</label>
          <p>Follow recognised adds exact matches without another step. Unmatched or ambiguous names are skipped.</p>
          <div class="tracklist-actions">
            <button type="button" class="btn" data-tl="review">Review credits</button>
            <button type="button" class="btn btn-primary" data-tl="auto">Follow recognised</button>
          </div>
        </section>
        <section class="tracklist-stage" hidden></section>
      </div>`;
    const $ = sel => dialog.querySelector(sel);
    const esc = value => BR.esc(String(value ?? ''));
    const source = $('.tracklist-source'), stage = $('.tracklist-stage'), status = $('.tracklist-status');
    const paste = $('#tracklist-paste'), mode = $('#tracklist-mode'), file = $('#tracklist-file'), remixers = $('#tracklist-remixers');
    function say(text) { status.textContent = text; }
    function focus(selector) { $(selector)?.focus(); }
    const remember = () => { if (!demo) try { root.localStorage.setItem(pref, mode.value); } catch (_) { /* Optional storage. */ } };
    if (!demo) try {
      const saved = root.localStorage.getItem(pref);
      if (modes.has(saved)) mode.value = saved;
    } catch (_) { /* Optional storage. */ }
    const syncMode = () => { remixers.disabled = mode.value === 'labels'; };
    mode.onchange = syncMode;
    syncMode();
    paste.oninput = () => { format = 'auto'; ++loadFile; file.value = ''; };
    file.onchange = async () => {
      const selected = file.files?.[0], revision = ++loadFile;
      if (!selected) return;
      if (!/\.(?:txt|csv)$/i.test(selected.name) || selected.size > MAX_SIZE) {
        file.value = '';
        say('Choose a TXT or CSV file up to 256 KB.');
        return;
      }
      setBusy(true);
      try {
        const buffer = await selected.arrayBuffer(), bytes = new Uint8Array(buffer);
        const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
        if (!active() || revision !== loadFile) return;
        paste.value = new TextDecoder(encoding, { fatal: true }).decode(buffer);
        format = /\.csv$/i.test(selected.name) ? 'csv' : 'text';
        say(`Loaded ${selected.name}.`);
      } catch (_) { if (active()) { file.value = ''; say('Couldn’t read this file. Save it as UTF-8 and try again.'); } }
      finally { setBusy(false); }
    };

    function setBusy(value) {
      busy = value;
      dialog.querySelectorAll('button, input, select, textarea').forEach(el => {
        if (value) {
          if (!el.disabled && (saving || el.dataset.tl !== 'close')) { el.dataset.tlBusy = '1'; el.disabled = true; }
        } else if (el.dataset.tlBusy) { delete el.dataset.tlBusy; el.disabled = false; }
      });
    }
    function show(html) {
      source.hidden = true;
      stage.hidden = false;
      stage.innerHTML = html;
      stage.querySelector('[tabindex="-1"]')?.focus();
    }
    const creditId = row => row.kind + ':' + key(row.name);
    const has = (snapshot, row) => snapshot[types[row.kind]]?.some(item => {
      if (demo) return key(item.name) === key(row.name);
      // Respect an existing name-only follow. A linked row with the same
      // display name may instead be a different artist or label.
      if (!row.identity) return !item.matchedProvider && !Object.keys(item.matchedLinks || {}).length && key(item.name) === key(row.name);
      const links = item.matchedLinks || {};
      const pairs = Object.entries(row.identity.links).flatMap(([provider, url]) => {
        const saved = BR.follow.profileId(row.kind, provider, links[provider]) ||
          (item.matchedProvider === provider ? item.matchedProviderId : null);
        return saved ? [saved === BR.follow.profileId(row.kind, provider, url)] : [];
      });
      return pairs.length > 0 && pairs.every(Boolean);
    });
    async function readLibrary() {
      const read = async (method, kind) => {
        const result = await API[method]().catch(() => null);
        const list = result?.[kind];
        return Array.isArray(list) ? list : null;
      };
      const [artists, labels] = await Promise.all([read('getArtists', 'artists'), read('getLabels', 'labels')]);
      return { artists, labels };
    }
    async function lookup(row) {
      const id = creditId(row);
      if (!scopes.has(id)) {
        if (scopes.size >= MAX_LOOKUPS) { capped = true; return 'failedSearch'; }
        const method = row.kind === 'artist' ? 'searchArtists' : 'searchLabels';
        scopes.set(id, (async () => {
          try {
            if (!demo) return await BR.follow.search(row.name, row.kind);
            const data = await API[method](row.name, { signal: AbortSignal.timeout(12000) });
            if (!Array.isArray(data?.results)) return 'failedSearch';
            const exact = data.results.filter(item => key(item?.name) === key(row.name));
            const ids = new Set(exact.map(item => String(item.id || item.url || '')));
            if (!exact.length || (ids.size === 1 && ids.has('') && exact.length === 1)) return 'unmatched';
            return ids.size === 1 && !ids.has('') ? 'ready' : 'ambiguous';
          } catch (_) { return 'failedSearch'; }
        })());
      }
      const data = await scopes.get(id);
      if (typeof data === 'string') return data;
      row.candidates = data.results.filter(item => item.kind === row.kind && key(item.name) === key(row.name));
      if (!data.available || data.partial) return row.lookupState = 'failedSearch';
      if (row.candidates.length > 1) return row.lookupState = 'ambiguous';
      if (data.truncated) return row.lookupState = 'incomplete';
      if (!row.candidates.length) return 'unmatched';
      row.lookupState = 'ready';
      row.identity = row.candidates[0];
      return has(library, row) ? 'existing' : 'ready';
    }
    async function identify(row) {
      if (!name(row.name) || row.name.length > 256) return 'invalid';
      if (!library[types[row.kind]]) return 'failedSearch';
      if (has(library, row)) return 'existing';
      return lookup(row);
    }
    function confidence(row) {
      return row.sources.some(({ row: track }) => !track.uncertain || (collaborators.test(track.artist) && !/\s[-–—]\s/.test(track.title)));
    }
    function merge(rows) {
      const combined = new Map();
      for (const row of rows) {
        const id = creditId(row);
        if (!combined.has(id)) combined.set(id, row);
        else combined.get(id).sources.push(...row.sources);
      }
      return Array.from(combined.values());
    }
    async function review(auto) {
      if (busy) return;
      let parsed;
      try { parsed = parse(paste.value, { performer: $('#tracklist-performer').value, format }); }
      catch (err) { say(err.message); return; }
      if (!parsed.rows.length) { say('No tracks found. Paste a tracklist or select a file.'); return; }
      skipped = parsed.issues.length;
      results = []; attempted = new Set(); scopes = new Map(); capped = false;
      setBusy(true);
      say('Checking credits…');
      try {
        const snapshot = await readLibrary();
        if (!active()) return;
        library = snapshot;

        const initial = credits(parsed.rows, { mode: mode.value, remixers: remixers.checked });
        let checked = 0;
        await parallel(initial, async row => {
          if (!active()) return;
          row.state = await identify(row);
          if (active()) say(`Checked ${++checked} of ${initial.length} credits…`);
        });
        if (!active()) return;
        const expanded = initial.flatMap(row => {
          if (row.kind !== 'artist' || row.state !== 'unmatched' || !collaborators.test(row.name)) return [row];
          const parts = row.name.split(collaborators).map(name);
          if (parts.length > 4 || parts.some(part => !part)) return [row];
          return parts.map(part => ({ ...row, name: part, state: null, sources: [...row.sources] }));
        });
        rows = merge(expanded);
        await parallel(rows, async row => {
          if (active() && !row.state) row.state = await identify(row);
          row.checked = row.state === 'ready' && confidence(row);
        });
        if (!active()) return;
        setBusy(false);
        if (auto && rows.some(row => row.checked)) {
          remember();
          await save(rows.filter(row => row.checked));
        } else {
          if (auto) remember();
          renderReview();
        }
      } catch (_) { if (active()) say('Couldn’t check the tracklist. Try again.'); }
      finally { setBusy(false); }
    }
    function renderReview(leftovers = false) {
      const shown = rows.filter(row => !attempted.has(row));
      say(`${shown.length} ${shown.length === 1 ? 'credit' : 'credits'} to review.${skipped ? ` ${skipped} unreadable rows skipped.` : ''}${capped ? ' Search limit reached. Split the list to check more names.' : ''}`);
      show(`<h3 tabindex="-1">${leftovers ? 'Leftover credits' : 'Review credits'}</h3>
        <p>Only exact matches can be followed. Choose a profile when a name has more than one match.</p>
        ${shown.length ? `<ul class="tracklist-rows">${shown.map(row => {
          const i = rows.indexOf(row), example = row.sources[0]?.row.title || '';
          return `<li class="tracklist-row">
            <input type="checkbox" aria-label="Follow ${esc(row.name)}" data-row="${i}" ${row.checked ? 'checked' : ''} ${row.state !== 'ready' || edit === row ? 'disabled' : ''}>
            <div class="tracklist-credit"><strong>${esc(row.name)}</strong>
              <span>${kindNames[row.kind]} · ${esc(example)}</span><small>${labels[row.state]}</small>
              ${row.candidates?.length && row.state !== 'existing' && edit !== row ? `<label>Profile for ${esc(row.name)}<select class="input" data-profile="${i}"><option value="">Choose a profile</option>${row.candidates.map((candidate, j) => `<option value="${j}" ${candidate === row.identity ? 'selected' : ''}>${esc(BR.follow.candidateCaption(candidate))}</option>`).join('')}</select></label>` : ''}
              ${edit === row ? '<label>Edit name<input class="input" id="tracklist-edit" maxlength="256" value="' + esc(row.name) + '"></label><button type="button" class="btn btn-sm" data-tl="rename">Save name</button>' : ''}
            </div>
            ${row.state !== 'existing' && edit !== row ? `<button type="button" class="btn btn-sm" data-tl="edit" data-index="${i}" aria-label="Edit ${esc(row.name)}">Edit</button>` : ''}
          </li>`;
        }).join('')}</ul>` : '<p>No eligible credits found in this list.</p>'}
        <div class="tracklist-actions"><button type="button" class="btn" data-tl="${results.length ? 'results' : 'back'}">${results.length ? 'Back to results' : 'Back to list'}</button>
        ${shown.some(row => row.state === 'failedSearch') && !edit ? '<button type="button" class="btn" data-tl="retry-search">Retry unavailable searches</button>' : ''}
        <button type="button" class="btn btn-primary" data-tl="confirm" ${shown.some(row => row.checked) && !edit ? '' : 'disabled'}>Continue to confirm</button></div>`);
      if (edit) { focus('#tracklist-edit'); $('#tracklist-edit').select(); }
      stage.querySelectorAll('[data-profile]').forEach(select => {
        select.onchange = () => {
          const row = rows[Number(select.dataset.profile)];
          row.identity = select.value ? row.candidates[Number(select.value)] : undefined;
          row.state = row.identity ? 'ready' : row.lookupState === 'ready' ? 'ambiguous' : row.lookupState;
          row.checked = Boolean(row.identity);
          renderReview(leftovers);
          focus(`[data-profile="${select.dataset.profile}"]`);
        };
      });
    }
    async function retrySearches() {
      const pending = rows.filter(row => row.state === 'failedSearch' && !attempted.has(row));
      if (!pending.length) return;
      setBusy(true);
      say('Retrying unavailable searches…');
      try {
        library = await readLibrary();
        await parallel(pending, async row => {
          if (!active()) return;
          scopes.delete(creditId(row));
          row.candidates = row.identity = undefined;
          row.state = await identify(row);
          row.checked = row.state === 'ready' && confidence(row);
        });
      } finally {
        setBusy(false);
        if (active()) renderReview(results.length > 0);
      }
    }
    async function rename() {
      const row = edit, value = name($('#tracklist-edit').value);
      if (!value) { say('Enter a valid artist or label name.'); return; }
      const duplicate = rows.find(item => item !== row && item.kind === row.kind && key(item.name) === key(value));
      edit = null;
      if (duplicate) {
        rows = rows.filter(item => item !== row);
        duplicate.sources.push(...row.sources);
        renderReview(results.length > 0);
        say('Merged with an existing credit on this list.');
        return;
      }
      setBusy(true);
      say('Checking name…');
      row.name = value;
      row.checked = false;
      row.identity = undefined;
      row.candidates = undefined;
      row.state = await identify(row);
      if (!active()) return;
      setBusy(false);
      renderReview(results.length > 0);
    }
    function confirm() {
      batch = rows.filter(row => row.state === 'ready' && row.checked && !attempted.has(row));
      if (!batch.length) return;
      say(`${batch.length} ${batch.length === 1 ? 'name will' : 'names will'} be followed.`);
      show(`<h3 tabindex="-1">Confirm follows</h3><ul class="tracklist-rows">${batch.map(row => `<li>${esc(row.name)} · ${kindNames[row.kind]}</li>`).join('')}</ul>
        <div class="tracklist-actions"><button type="button" class="btn" data-tl="edit-list">Back to review</button><button type="button" class="btn btn-primary" data-tl="save">Confirm follows</button></div>`);
    }
    async function save(selection) {
      if (busy || !active() || !selection.length) return;
      saving = true;
      setBusy(true);
      say('Following selected names…');
      try {
        const before = await readLibrary();
        const acknowledgements = new Map();
        for (const row of selection) {
          if (!active()) return;
          attempted.add(row);
          if (has(before, row)) { acknowledgements.set(row, { existing: true }); continue; }
          if (!before[types[row.kind]]) continue;
          const method = row.kind === 'artist' ? 'ingestArtists' : 'ingestLabels';
          try {
            const ack = demo ? await API[method]([row.name], { literal: true }) : row.identity && await API.followEntity({
              name: row.name, kind: row.kind, links: row.identity.links,
            });
            acknowledgements.set(row, ack);
          } catch (error) { acknowledgements.set(row, { error: error.message }); }
        }
        if (!active()) return;
        const after = await readLibrary();
        if (!active()) return;
        library = after;
        for (const row of selection) {
          const ack = acknowledgements.get(row);
          const verified = demo || ack?.existing ? has(after, row)
            : after[types[row.kind]]?.some(item => item.id === ack?.id && ack?.kind === row.kind);
          const outcome = verified ? ((ack?.ok === true && ack.added === 1) || ack?.status === 'added' ? 'added' : 'existing') : 'failed';
          const prior = results.find(item => item.row === row);
          const record = { row, outcome, limited: /_limit_reached$/.test(ack?.error || '') };
          if (prior) Object.assign(prior, record);
          else results.push(record);
        }
        // The modal stays open; refresh just the Library lists behind it.
        try { await refreshLibrary?.(); } catch (_) { /* The individual GET readback is authoritative. */ }
        if (active()) { setBusy(false); renderResults(); }
      } finally { saving = false; setBusy(false); }
    }
    function renderResults() {
      const count = state => results.filter(item => item.outcome === state).length;
      const failed = count('failed');
      const leftovers = rows.filter(row => !attempted.has(row) && row.state !== 'existing').length;
      const already = count('existing') + rows.filter(row => row.state === 'existing' && !attempted.has(row)).length;
      say(`${count('added')} added, ${already} already followed, ${failed} failed.${leftovers ? ` ${leftovers} left to review.` : ''}`);
      show(`<h3 tabindex="-1">Import results</h3><ul class="tracklist-rows">${results.map(({ row, outcome, limited }) =>
        `<li><strong>${esc(row.name)}</strong> · ${limited ? 'Library limit reached' : labels[outcome]}</li>`).join('')}</ul>
        <div class="tracklist-actions">
        ${leftovers ? '<button type="button" class="btn" data-tl="leftovers">Review leftovers</button>' : ''}
        ${failed ? `<button type="button" class="btn btn-primary" data-tl="retry">Retry ${failed} failed</button>` : ''}
        </div>`);
    }
    dialog.addEventListener('change', event => {
      if (event.target.dataset.row === undefined || busy) return;
      rows[Number(event.target.dataset.row)].checked = event.target.checked;
      $('[data-tl="confirm"]').disabled = !rows.some(row => row.checked && !attempted.has(row)) || !!edit;
    });
    dialog.addEventListener('click', event => {
      const button = event.target.closest('button[data-tl]');
      if (!button) return;
      const action = button.dataset.tl;
      if (action === 'close' && !saving) { dialog.close(); return; }
      if (busy) return;
      if (!active()) { dialog.close(); return; }
      if (action === 'review' || action === 'auto') review(action === 'auto');
      else if (action === 'edit') { edit = rows[Number(button.dataset.index)]; renderReview(results.length > 0); }
      else if (action === 'rename') rename();
      else if (action === 'retry-search') retrySearches();
      else if (action === 'back') { stage.hidden = true; source.hidden = false; say(''); paste.focus(); }
      else if (action === 'edit-list' || action === 'leftovers') renderReview(results.length > 0);
      else if (action === 'results') renderResults();
      else if (action === 'confirm') confirm();
      else if (action === 'save') { remember(); save(batch); }
      else if (action === 'retry') save(results.filter(item => item.outcome === 'failed').map(item => item.row));
    });
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    dialog.addEventListener('close', () => { dialog.remove(); if (trigger.isConnected) trigger.focus(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    paste.focus();
  }

  if (root) root.BRTracklist = { parse, credits, key, open };
})(typeof window === 'undefined' ? null : window);
