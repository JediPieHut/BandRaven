/* BandRaven: private release signals */
(function () {
  'use strict';
  if (new URLSearchParams(location.search).get('demo') === '1' || window.BRDemo) return;
  const BR = window.BR;
  const esc = BR.esc;
  const sources = { paste: 'Pasted notice', feed: 'Publisher feed', 'bandcamp-email': 'Bandcamp email' };
  const phases = { announcement: 'Announcement', preorder: 'Preorder', release: 'Released' };
  const categories = { unknown: 'Unknown', original: 'Original', remix: 'Remix', compilation: 'Compilation' };
  const statuses = { pending: 'Needs review', confirmed: 'Release confirmed', dismissed: 'Dismissed' };
  const submissionStatuses = { pending: 'Waiting for review', accepted: 'Accepted for record', declined: 'Declined' };
  const tabs = {
    inbox: ['Inbox', 'Release inbox', 'Review release notices from your sources. Nothing here is public.'],
    upcoming: ['Upcoming', 'Upcoming', 'Confirmed releases with a date today or later.'],
    radar: ['Radar', 'Radar', 'See possible matches for artists and labels you follow. A name alone does not confirm a match.'],
    add: ['Add evidence', 'Add evidence', 'Save a notice, a release link or a publisher feed to your inbox.'],
    preferences: ['Preferences', 'Follow preferences', 'Choose what appears in Radar for each artist or label in your library.'],
    submissions: ['Submissions', 'Publisher submissions', 'Suggest an artist or label, or ask to claim a publisher identity.'],
    review: ['Review queue', 'Submission review', 'Record a decision after checking the evidence. This does not verify or publish an identity.'],
  };
  const btn = (label, attrs = '', type = 'button', cls = '') => `<button type="${type}" class="btn ${cls}" ${attrs}>${esc(label)}</button>`;
  const options = (values, chosen) => Object.entries(values).map(([k, title]) => `<option value="${esc(k)}"${chosen === k ? ' selected' : ''}>${esc(title)}</option>`).join('');
  const str = (form, key) => String(form.get(key) || '').trim();
  const input = (label, name, value = '', type = 'text', attrs = '') => `<label>${label}<input class="input" name="${name}" type="${type}" value="${esc(value || '')}" ${attrs}></label>`;
  const select = (label, name, choices, current) => `<label>${label}<select class="input" name="${name}">${options(choices, current)}</select></label>`;
  const box = (label, name, checked) => `<label class="sig-check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${label}</label>`;
  const textBox = (label, name, attrs = '', value = '') => `<label>${label}<textarea class="input" name="${name}" ${attrs}>${esc(value)}</textarea></label>`;
  const longDate = (date, utc) => {
    if (!date) return '';
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', ...(utc ? { timeZone: 'UTC' } : {}) }).format(new Date(date));
  };
  const dateText = value => value ? `<time datetime="${esc(value)}">${esc(longDate(value, true))}</time>` : 'Date not set';
  const badge = label => `<span class="chip">${esc(label)}</span>`;
  const safeLink = (url, label = 'Open source') => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' && !target.username && !target.password) return `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
    } catch { /* no link */ }
    return '';
  };
  const empty = message => `<p class="sig-empty">${esc(message)}</p>`;
  const idPath = id => encodeURIComponent(id);
  function api(path, method = 'GET', body) {
    if (!BR.state.user || new URLSearchParams(location.search).get('demo') === '1' || window.BRDemo) return Promise.reject(new Error('Sign in to see release signals.'));
    return fetch('/signals/' + path, { method, credentials: 'same-origin', cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.error) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not load release signals. Try again.');
      return data;
    });
  }
  const counts = r => `${r.added} new source${r.added === 1 ? '' : 's'} · ${r.duplicates} already saved${r.skipped ? ` · ${r.skipped} skipped (storage limit)` : ''}`;
  const attribution = item => esc([item.artist, item.label].filter(Boolean).join(' · ') || 'No artist or label credited');
  function card(item) {
    const matches = (item.matches || []).map(m => `<p>${m.certainty === 'confirmed' ? 'Artist profile matched' : 'Possible match'}: ${esc(m.name)}${m.alias ? ` (alias: ${esc(m.alias)})` : ''}</p>`).join('');
    const ambiguous = (item.ambiguousCredits || []).map(kind => `<p>Ambiguous ${esc(kind)} credit. No match assigned.</p>`).join('');
    return `<article class="card sig-card">
      <div class="sig-card-main"><div class="sig-badges">${badge(phases[item.phase])}${badge(statuses[item.status])}${item.status === 'pending' ? badge(`${item.confidence} confidence`) : ''}</div>
      <h3>${esc(item.title)}</h3><p>${attribution(item)}</p>${matches}${ambiguous}</div>
      <div class="sig-card-side"><p>${dateText(item.releaseDate)}</p>${btn('Review', `data-item="${esc(item.id)}" aria-label="Review ${esc(item.title)}"`)}</div></article>`;
  }
  function pageControls(data) {
    if (data.page <= 1 && !data.hasMore) return '';
    return `<div class="sig-actions">${btn('Previous', `data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}`)}<span>Page ${data.page}</span>${btn('Next', `data-page="${data.page + 1}" ${!data.hasMore ? 'disabled' : ''}`)}</div>`;
  }
  function editCard({ item, evidence }) {
    const history = evidence.map(e => `<li><div class="sig-badges">${badge(phases[e.phase])}${badge(sources[e.source])}${badge(`${e.confidence} confidence`)}</div>
      <strong>${esc(e.title)}</strong><p>${attribution(e)}${e.releaseDate ? ` · Release date ${dateText(e.releaseDate)}` : ''}</p>
      <p>${e.occurredAt ? (e.source === 'bandcamp-email' ? 'Email date ' : 'Posted ') : 'Saved '}${esc(longDate(e.occurredAt || e.addedAt))} ${safeLink(e.url)} ${safeLink(e.artistProfile, 'Artist profile')}</p></li>`).join('');
    return `<div class="sig-actions">${btn('Back to list', 'data-back', 'button', 'btn-ghost')}</div>
      <div class="card sig-panel"><h2 data-focus tabindex="-1">${esc(item.title)}</h2><p>${esc(statuses[item.status])} ${safeLink(item.url)}</p>
      <form data-form="edit" data-id="${esc(item.id)}" class="sig-form">
        <div class="sig-grid">${input('Release title', 'title', item.title, 'text', 'required maxlength="300"')}
        ${input('Artist', 'artist', item.artist, 'text', 'maxlength="300"')}${input('Label', 'label', item.label, 'text', 'maxlength="300"')}
        ${input('Release date', 'releaseDate', item.releaseDate, 'date')}${select('Stage', 'phase', phases, item.phase)}${select('Release type', 'category', categories, item.category)}</div>
        <div class="sig-actions">${btn(item.status === 'confirmed' ? 'Save changes' : 'Confirm release', '', 'submit', 'btn-primary')}
        ${item.status !== 'dismissed' ? btn('Dismiss', 'data-edit="dismissed"') : btn('Return to review', 'data-edit="pending"')}
        ${item.status === 'dismissed' ? btn('Delete evidence', 'data-edit="delete"') : ''}</div>
      </form></div><div class="card sig-panel"><h2>Evidence timeline</h2><ol class="sig-timeline">${history}</ol></div>`;
  }
  function addForms() {
    return `<div class="sig-layout"><div class="card sig-panel"><h2>Paste a release notice</h2><p>Paste the relevant lines or a release link. Leave out personal details and private links.</p>
      <form data-form="paste" class="sig-form">${textBox('Newsletter text or share link', 'text', 'maxlength="20000" rows="4"')}
      <details class="sig-details"><summary>Release details (optional)</summary><div class="sig-grid">
      ${input('Release title', 'title', '', 'text', 'maxlength="300"')}${input('Artist', 'artist', '', 'text', 'maxlength="300"')}
      ${input('Credited artist profile (optional)', 'artistProfile', '', 'url', 'maxlength="2000" placeholder="Discogs, Apple Music or MusicBrainz"')}
      ${input('Label', 'label', '', 'text', 'maxlength="300"')}${input('Release date', 'releaseDate', '', 'date')}
      ${input('Source link', 'url', '', 'url', 'maxlength="2000"')}${select('Stage', 'phase', { '': 'Infer from text', ...phases })}
      ${select('Release type', 'category', { '': 'Infer from text', ...categories })}</div></details>
      <div>${btn('Save to inbox', '', 'submit', 'btn-primary')}</div></form></div>
      <div class="card sig-panel"><h2>Import a feed file</h2><p>Use an RSS or Atom file from a publisher you trust. BandRaven does not fetch links in the file.</p>
      <form data-form="feed" class="sig-form"><label>RSS or Atom file<input class="input" type="file" name="file" accept=".xml,.rss,.atom,text/xml,application/xml,application/rss+xml,application/atom+xml" required></label>
      ${input('Label (optional)', 'label', '', 'text', 'maxlength="300"')}
      <div>${btn('Import feed file', '', 'submit', 'btn-primary')}</div></form></div></div><div data-mail></div>`;
  }
  function mailSettings(mail) {
    return `<div class="card sig-panel"><h2>Bandcamp release emails</h2>
      <p>Import release notices without creating purchases or follows. Scheduled scans need a separate opt-in. Turning scans off or disconnecting the mailbox keeps saved notices.</p>
      ${mail.syncedAt ? `<p>Last scan: ${esc(longDate(mail.syncedAt))}</p>` : ''}${mail.failed ? '<p>The last scan failed. Check the mailbox connection.</p>' : ''}
      ${mail.supported ? `<form data-form="mail" class="sig-form">
        ${select('Email import', 'mode', { off: 'Off', manual: 'Only when I scan', scheduled: 'Allow scheduled scans' }, mail.mode)}
        <div class="sig-actions">${btn('Save email setting', '', 'submit', 'btn-primary')}${mail.mode !== 'off' ? btn('Scan now', 'data-mail-sync') : ''}</div></form>`
        : `<p>${mail.connected ? 'Use a supported TLS mailbox for release notices.' : 'Connect a mailbox first.'} ${btn('Bandcamp email settings', 'data-route-link="bandcamp-email"', 'button', 'btn-ghost')}</p>`}</div>`;
  }
  function followsPanel(follows) {
    if (!follows.length) return `${empty('Follow an artist or label in your library to set Radar preferences.')}${btn('Open library', 'data-route-link="library"')}`;
    return follows.map(f => `<details class="card sig-panel sig-follow"><summary>${esc(f.name)} <span class="sig-muted">${esc(f.kind)}</span></summary>
      <form data-form="follow" data-kind="${esc(f.kind)}" data-id="${esc(f.id)}" class="sig-form">
        ${textBox('Aliases, one per line', 'aliases', 'rows="3" maxlength="6019"', f.aliases.join('\n'))}
        <div class="sig-checks">${box('Show in Radar', 'enabled', f.enabled)}${box('Include remixes', 'remixes', f.remixes)}
        ${box('Include compilations', 'compilations', f.compilations)}${box('Include unknown release types', 'unknown', f.unknown)}</div>
        <div>${btn('Save follow preferences', '', 'submit', 'btn-primary')}</div></form></details>`).join('');
  }
  function submissionList(rows, reviewer) {
    if (!rows.length) return empty(reviewer ? 'No requests are waiting for your review.' : 'You haven’t submitted any requests.');
    return rows.map(item => `<article class="card sig-panel"><div class="sig-badges">${badge(item.kind === 'artist' ? 'Artist' : 'Label')}${badge(item.type === 'claim' ? 'Claim' : 'Submission')}${badge(submissionStatuses[item.status])}</div>
      <h3>${esc(item.name)}</h3>${reviewer && item.submittedBy ? `<p>Submitted by ${esc(item.submittedBy)}</p>` : ''}<p>${safeLink(item.url, 'Open evidence link')}</p><p>${esc(item.note)}</p>${item.reviewNote ? `<p>Review note: ${esc(item.reviewNote)}</p>` : ''}
      ${reviewer ? `<form data-form="decision" data-id="${esc(item.id)}" class="sig-form">${textBox('Review note (optional)', 'reviewNote', 'rows="2" maxlength="2000"')}
      <div class="sig-actions">${btn('Accept request', 'name="status" value="accepted"', 'submit', 'btn-primary')}${btn('Decline request', 'name="status" value="declined"', 'submit')}</div></form>` : ''}</article>`).join('');
  }
  function submissionForm() {
    return `<div class="card sig-panel"><h2>Send a request</h2><p>Only you and the reviewer can see the request. A claim does not grant access or verify ownership.</p>
      <form data-form="submission" class="sig-form"><div class="sig-grid">
      ${select('Request type', 'type', { submission: 'Suggest an artist or label', claim: 'Claim an identity' })}
      ${select('Publisher type', 'kind', { artist: 'Artist', label: 'Label' })}
      ${input('Publisher name', 'name', '', 'text', 'required maxlength="300"')}
      ${input('Public evidence link', 'url', '', 'url', 'required maxlength="2000"')}</div>
      ${textBox('What should the reviewer check?', 'note', 'required rows="3" maxlength="2000"')}
      <div>${btn('Send for review', '', 'submit', 'btn-primary')}</div></form></div>`;
  }

  BR.pages.signals = {
    render: () => `<section class="wrap signals"><header class="page-head"><div><div class="eyebrow">Signals</div><h1></h1><p></p></div></header>
      <nav class="sig-nav" aria-label="Release signals"></nav><p class="sig-status" role="status" aria-live="polite" tabindex="-1"></p><div class="sig-body"></div></section>`,
    init(node) {
      const root = node.querySelector('.signals');
      if (!root || !BR.state.user) return;
      const main = root.querySelector('.sig-body');
      const status = root.querySelector('.sig-status');
      const nav = root.querySelector('.sig-nav');
      const user = BR.state.user;
      const views = Object.keys(tabs).filter(key => key !== 'review' || user.canAccessAdmin);
      let view = 'inbox', page = 1, filter = 'pending', sequence = 0, currentId = null, writing = false;
      const current = token => node.isConnected && token === sequence;
      const message = (text, error = false) => { status.textContent = text; status.classList.toggle('sig-error', error); };
      function heading() {
        root.querySelector('h1').textContent = tabs[view][1];
        root.querySelector('.page-head p').textContent = tabs[view][2];
        nav.innerHTML = views.map(v => btn(tabs[v][0], `data-view="${v}" aria-current="${v === view ? 'page' : 'false'}"`, 'button', v === view ? 'btn-primary' : 'btn-ghost')).join('');
      }
      async function load({ keepMessage = false, focus = false } = {}) {
        const token = ++sequence;
        currentId = null;
        if (!keepMessage) message('');
        heading();
        if (focus) {
          const active = nav.querySelector('[aria-current="page"]');
          active?.focus();
        }
        main.innerHTML = empty('Loading…');
        try {
          if (view === 'add') {
            main.innerHTML = addForms();
            if (user.canImportBandcampEmail) {
              const response = await api('email');
              if (current(token)) main.querySelector('[data-mail]').innerHTML = mailSettings(response);
            }
            return;
          }
          if (view === 'preferences') {
            const data = await api('preferences');
            if (current(token)) main.innerHTML = `<div class="sig-stack">${followsPanel(data.follows)}</div>`;
            return;
          }
          const data = await api(`${view}?page=${page}&status=${filter}`);
          if (!current(token)) return;
          if (!data.items.length && page > 1) { page--; return load({ keepMessage, focus }); }
          if (view === 'submissions' || view === 'review') {
            main.innerHTML = `<div class="sig-stack">${view === 'submissions' ? submissionForm() : ''}${submissionList(data.items, view === 'review')}${pageControls(data)}</div>`;
          } else {
            const intro = view === 'inbox' ? `<label class="sig-filter">Show <select class="input" data-filter aria-label="Inbox status">${options(statuses, filter)}</select></label>` : '';
            const emptyText = view === 'inbox' ? (filter === 'pending' ? 'No notices to review.' : `No ${filter} notices.`)
              : view === 'upcoming' ? 'No confirmed releases with upcoming dates.' : 'No notices match your follows and preferences yet.';
            main.innerHTML = `${intro}<div class="sig-stack">${data.items.length ? data.items.map(card).join('') : empty(emptyText)}${pageControls(data)}</div>`;
          }
        } catch (error) {
          if (current(token)) {
            message(error.message, true);
            if (view !== 'add') main.innerHTML = btn('Try again', 'data-back');
          }
        }
      }
      async function open(id, keepMessage = false) {
        const token = ++sequence;
        currentId = id;
        if (!keepMessage) message('');
        main.innerHTML = empty('Loading release…');
        try {
          const item = await api('items/' + idPath(id));
          if (current(token)) { main.innerHTML = editCard(item); main.querySelector('[data-focus]')?.focus(); }
        } catch (error) {
          if (current(token)) { message(error.message, true); main.innerHTML = btn('Back to list', 'data-back'); }
        }
      }
      async function write(target, action) {
        if (writing) return;
        const token = sequence;
        writing = true;
        const controls = [...root.querySelectorAll('button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled)')];
        for (const control of controls) control.disabled = true;
        message('Saving…');
        try {
          const finish = await action();
          if (current(token)) await finish?.();
        } catch (error) {
          if (current(token)) { message(error.message, true); status.focus(); }
        } finally {
          writing = false;
          for (const control of controls) control.disabled = false;
          if (current(token) && target.isConnected && document.activeElement === document.body) target.focus();
        }
      }
      root.addEventListener('change', event => {
        if (event.target.matches('[data-filter]')) { filter = event.target.value; page = 1; load(); }
      });
      root.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button || writing) return;
        const d = button.dataset;
        if (d.view) { view = d.view; page = 1; return load({ focus: true }); }
        if (d.routeLink) return BR.goTo(d.routeLink);
        if (d.back !== undefined) return load();
        if (d.page) { page = Number(d.page); return load({ focus: true }); }
        if (d.item) return open(d.item);
        if (d.edit && currentId) {
          if (d.edit === 'delete' && !window.confirm('Delete this release and its evidence? It can reappear if you import the source again.')) return;
          const path = 'items/' + idPath(currentId);
          return write(button, async () => {
            if (d.edit === 'delete') await api(path, 'DELETE');
            else await api(path, 'PATCH', { status: d.edit });
            return () => { message(d.edit === 'dismissed' ? 'Dismissed' : d.edit === 'delete' ? 'Evidence deleted' : 'Returned to review'); return load({ keepMessage: true }); };
          });
        }
        if (d.mailSync !== undefined) return write(button, async () => {
          const result = await api('email/sync', 'POST');
          const response = await api('email');
          return () => { main.querySelector('[data-mail]').innerHTML = mailSettings(response); message(counts(result)); };
        });
      });
      root.addEventListener('submit', event => {
        const form = event.target;
        const kind = form.dataset.form;
        if (!kind) return;
        event.preventDefault();
        const data = new FormData(form);
        const button = event.submitter || form.querySelector('button[type="submit"]');
        const value = key => str(data, key);
        const present = keys => Object.fromEntries(keys.map(k => [k, value(k)]).filter(([, v]) => v));
        write(button, async () => {
          if (kind === 'paste' || kind === 'feed') {
            let result;
            if (kind === 'paste') result = await api('paste', 'POST', present(['text', 'title', 'artist', 'artistProfile', 'label', 'releaseDate', 'phase', 'category', 'url']));
            else {
              const file = data.get('file');
              if (!file || file.size === 0 || file.size > 512000) throw new Error('Choose a nonempty feed file under 512 KB.');
              result = await api('feeds/import', 'POST', { xml: await file.text(), ...present(['label']) });
            }
            return () => { if (!result.skipped) form.reset(); message(counts(result)); };
          }
          if (kind === 'edit') {
            const id = form.dataset.id;
            await api('items/' + idPath(id), 'PATCH', { ...present(['title', 'phase', 'category']),
              releaseDate: value('releaseDate') || null, artist: value('artist') || null, label: value('label') || null, status: 'confirmed',
            });
            return () => { message('Confirmed'); return open(id, true); };
          }
          if (kind === 'follow') {
            const fields = ['enabled', 'remixes', 'compilations', 'unknown'];
            const input = Object.fromEntries(fields.filter(k => data.has(k) !== form.elements[k].defaultChecked).map(k => [k, data.has(k)]));
            if (value('aliases') !== form.elements.aliases.defaultValue) input.aliases = value('aliases').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const { follow } = await api(`preferences/${form.dataset.kind}/${idPath(form.dataset.id)}`, 'PUT', input);
            return () => {
              form.elements.aliases.value = form.elements.aliases.defaultValue = follow.aliases.join('\n');
              for (const k of fields) form.elements[k].checked = form.elements[k].defaultChecked = follow[k];
              message('Follow preferences saved');
            };
          }
          if (kind === 'mail') {
            const response = await api('email', 'PATCH', { mode: value('mode') });
            return () => { main.querySelector('[data-mail]').innerHTML = mailSettings(response); message('Email setting saved'); };
          }
          if (kind === 'submission') {
            await api('submissions', 'POST', present(['type', 'kind', 'name', 'url', 'note']));
            return () => { page = 1; message('Sent for review'); return load({ keepMessage: true }); };
          }
          if (kind === 'decision') {
            await api(`review/${idPath(form.dataset.id)}`, 'PATCH', { ...present(['reviewNote']), status: button.value });
            return () => { message('Review saved'); return load({ keepMessage: true }); };
          }
        });
      });
      load();
    },
  };
})();
