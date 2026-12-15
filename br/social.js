/* BandRaven Friends and artist sharing. No social requests in the visitor demo. */
(() => {
  'use strict';
  if (new URLSearchParams(location.search).get('demo') === '1') return;
  const BR = window.BR;
  const root = document.getElementById('socialPreview');
  const prefix = '/api/social';
  const codePattern = /^[a-zA-Z0-9_-]{32}$/;
  const providers = { apple_music: 'Apple Music', bandcamp: 'Bandcamp', discogs: 'Discogs', musicbrainz: 'MusicBrainz', spotify: 'Spotify' };

  function el(tag, text = '', attrs = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
    return node;
  }
  const note = text => el('p',text,{ class: 'social-muted' });
  const status = () => el('p','',{ class: 'social-status',role: 'status' });
  function button(text, fn, primary = false) {
    const node = el('button',text,{ type: 'button',class: `btn btn-sm ${primary ? 'btn-primary' : 'btn-ghost'}` });
    node.onclick = fn;
    return node;
  }
  function field(label, value, readOnly = false) {
    const node = el('label',label,{ class: 'social-field' });
    const input = el('input','',{ class: 'input',type: 'text',autocomplete: 'off',spellcheck: 'false' });
    input.value = value;
    input.readOnly = readOnly;
    node.append(input);
    return { node,input };
  }
  function section(title) {
    const box = el('section','',{ class: 'social-box','aria-label': title });
    box.append(el('h2',title));
    return box;
  }
  function row(...children) {
    const node = el('div','',{ class: 'social-actions' });
    node.append(...children);
    return node;
  }
  async function api(path, body, code, signal) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (code) headers['X-BR-Share'] = code;
    const res = await fetch(prefix + path,{ method: body === undefined ? 'GET' : 'POST',body: body === undefined ? undefined : JSON.stringify(body),
      headers,cache: 'no-store',credentials: 'same-origin',signal: signal || AbortSignal.timeout(6000) });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw Object.assign(new Error(payload.error || 'Friends is unavailable. Try again.'),{ status: res.status });
    }
    return res.headers.get('Content-Type')?.startsWith('image/png') ? res.blob() : res.json();
  }
  async function act(control, message, work) {
    control.disabled = true;
    message.textContent = '';
    try { await work(); }
    catch (error) { message.textContent = error.message || 'Try again.'; }
    finally { control.disabled = false; }
  }
  function copyButton(label, fields, message) {
    return button(label, async () => {
      const input = fields.input;
      try {
        await navigator.clipboard.writeText(input.value);
        message.textContent = 'Copied.';
      } catch {
        input.focus(); input.select();
        message.textContent = 'Link selected. Copy it from the text field.';
      }
    });
  }
  function forgetFragment(expected, replacement = '') {
    if (location.hash === expected) history.replaceState(history.state,'',location.pathname + location.search + replacement);
  }
  function artistCard(artist, follow, signIn, onComplete, onSignIn) {
    const card = el('article','',{ class: 'social-artist' });
    const message = status();
    card.append(el('h3',artist.name),el('a',providers[artist.identity.provider],{
      href: artist.identity.url,target: '_blank',rel: 'noopener noreferrer',class: 'social-provider',
    }));
    if (follow) {
      const actions = row();
      const control = button('Follow',() => submit(control),true);
      const finish = result => {
        const messages = { duplicate: 'Already in your library.', added: 'Added to your library.', linked: 'Linked the profile to your existing artist.' };
        if (!Object.hasOwn(messages,result.status)) throw new Error('Could not confirm the library change. Try again.');
        message.textContent = messages[result.status];
        actions.remove();
        onComplete?.();
        if (BR?.state.user && window.API?.getArtists) {
          window.API.getArtists().then(data => {
            if (Array.isArray(data.artists)) BR.state.libArtists = data.artists;
          }).catch(() => {});
        }
      };
      const submit = (trigger, entry) => act(trigger,message,async () => {
        const result = await follow(entry ? { linkExisting: entry } : {});
        if (result.status !== 'confirmation_required') { finish(result); return; }
        message.textContent = `You already follow “${result.entry.name}” without a profile. Link only if it’s the same artist on ${providers[artist.identity.provider]}.`;
        const link = button('Link existing artist',() => {
          cancel.disabled = true;
          submit(link,result.entry).finally(() => { cancel.disabled = false; });
        },true);
        const cancel = button('Cancel',() => {
          message.textContent = 'Your existing artist was not changed.';
          actions.replaceChildren(control);
          control.focus();
        });
        actions.replaceChildren(link,cancel);
        cancel.focus();
      });
      actions.append(control);
      card.append(actions);
    } else if (signIn) {
      const link = el('a','Sign in to follow',{ class: 'btn btn-sm btn-primary',href: signIn });
      link.addEventListener('click',e => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) onSignIn?.();
      });
      card.append(row(link));
    }
    card.append(message);
    return card;
  }
  async function loadPreview(target, code, standalone = false) {
    const wait = target.querySelector('[role="status"]');
    if (!codePattern.test(code)) { wait.textContent = 'This artist link is not available.'; return; }
    try {
      const { artist } = await api('/preview',undefined,code);
      const signedIn = !standalone || await api('/session').then(() => true).catch(() => false);
      if (!target.isConnected) return;
      const expected = standalone ? `#${code}` : `#artist-share=${code}`;
      const consumed = () => forgetFragment(expected,standalone ? '' : '#friends');
      const card = artistCard(artist,signedIn ? body => api('/follow',body,code) : null,
        `/app.html#artist-share=${code}`,consumed,consumed);
      if (standalone) {
        const heading = card.querySelector('h3');
        heading.replaceWith(el('h2',heading.textContent));
      }
      wait.replaceWith(card);
    } catch (error) { wait.textContent = error.status === 404 ? 'This artist link is not available.' : 'Could not load this artist. Reload to try again.'; }
  }
  if (root) { loadPreview(root,location.hash.slice(1),true); return; }
  if (!BR) return;

  const consentUpdates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('br-listening-consent') : null;
  function revokeInThisTab(userId) {
    if (!userId || BR.state.user?.id !== userId) return;
    BR.state.user.listeningConsent = null;
    document.querySelectorAll('[data-listening-share]').forEach(control => { control.disabled = true; });
    document.querySelectorAll('[data-listening-enable]').forEach(control => { control.hidden = false; });
    document.querySelectorAll('.social-listening-control [role="status"]').forEach(status => { status.textContent = ''; });
  }
  if (consentUpdates) consentUpdates.onmessage = ({ data }) => revokeInThisTab(data?.revokedFor);

  const inviteCode = (value) => {
    const raw = value.trim();
    if (codePattern.test(raw)) return raw;
    try {
      const url = new URL(raw);
      const match = /^#friend=([a-zA-Z0-9_-]{32})$/.exec(url.hash);
      if (url.origin === location.origin && url.pathname === '/app.html') return match?.[1] || '';
    } catch { /* Invalid input stays in the field. */ }
    return '';
  };
  function showActivity(host, id) {
    const panel = section('Friend activity');
    const content = el('div');
    const stop = button('Close activity',() => { panel.remove(); cleanup(); });
    panel.append(stop,content);
    host.replaceChildren(panel);
    let generation = 0;
    let running = false;
    let active = true;
    async function update() {
      if (!panel.isConnected) { cleanup(); return; }
      if (!active || running || document.hidden) return;
      running = true;
      const request = ++generation;
      const expiry = setTimeout(() => { if (request === generation) content.replaceChildren(note('Refreshing activity…')); },2800);
      try {
        const { name,following,listening } = await api(`/friends/${id}/activity`,undefined,undefined,AbortSignal.timeout(3000));
        if (request !== generation || document.hidden || !panel.isConnected) return;
        const followingBlock = el('div');
        followingBlock.append(el('h3','Following'));
        const listeningBlock = el('div');
        listeningBlock.append(el('h3','Listening shared by your friend'));
        function list(parent, values, unavailable, empty, render) {
          if (!values?.length) { parent.append(note(values === null ? unavailable : empty)); return; }
          const ul = el('ul');
          for (const v of values) ul.append(el('li',render(v)));
          parent.append(ul);
        }
        list(followingBlock,following,'Following is private.','No followed artists.',name => name);
        list(listeningBlock,listening?.filter(item => item.kind === 'user-shared') ?? null,
          'Listening is private.','No recent listening shares.',v =>
            `User-shared · ${v.release} · ${v.artist} · ${new Date(v.sharedAt).toLocaleDateString()}`);
        const next = el('div','',{ class: 'social-activity' });
        next.append(note(name),followingBlock,listeningBlock);
        if (content.textContent !== next.textContent) content.replaceChildren(...next.childNodes);
      } catch (error) {
        if (request !== generation) return;
        content.replaceChildren(note(error.status === 404 ? 'This friendship is no longer available.' : 'Activity is unavailable.'));
        if (error.status === 404) cleanup();
      } finally { running = false; clearTimeout(expiry); }
    }
    function visibility() {
      if (document.hidden) { generation++; content.replaceChildren(); }
      else update();
    }
    function cleanup() {
      generation++; active = false; clearInterval(timer);
      document.removeEventListener('visibilitychange',visibility);
    }
    const timer = setInterval(update,3000);
    document.addEventListener('visibilitychange',visibility);
    content.append(note('Loading activity…'));
    panel.scrollIntoView({ block: 'nearest' });
    update();
  }

  function renderFriends(node) {
    const loading = node.querySelector('[data-social-content]');
    const message = node.querySelector('[role="status"]');
    const join = field('Invite code or link',inviteCode(location.origin + '/app.html' + location.hash));
    const secret = el('div');
    const activity = el('div');
    const updates = el('div');
    const invites = section('Private invites');
    invites.append(note('Send an invite to someone you know. It works once and expires in 24 hours.'),
      note('When you send a request, the invite owner can see your generated Friends name even if your activity stays private. Share that name with them so they can check it.'),join.node);
    const request = button('Send request',() => act(request,message,async () => {
      const code = inviteCode(join.input.value);
      if (!code) throw new Error('Enter a valid invite code or link.');
      await api('/requests',{ code });
      join.input.value = '';
      forgetFragment(`#friend=${code}`,'#friends');
      await refresh('Request sent.');
    }),true);
    const create = button('Create invite',() => act(create,message,async () => {
      const data = await api('/invites',{});
      const link = field('Invite link',data.url,true);
      const code = field('Invite code',data.code,true);
      secret.replaceChildren(link.node,code.node,row(copyButton('Copy invite link',link,message),copyButton('Copy invite code',code,message)));
      await refresh('Invite ready.');
    }));
    const revoke = button('Revoke invite',() => act(revoke,message,async () => {
      await api('/invites/revoke',{});
      secret.replaceChildren();
      message.textContent = 'Invite revoked.';
    }));
    invites.append(row(request,create,revoke),secret);
    loading.replaceChildren(invites,updates,activity);
    let version = 0;
    async function refresh(success) {
      const current = ++version;
      try {
        const view = await api('/friends');
        if (current !== version || !node.isConnected) return;
        if (BR.state.user) BR.state.user.listeningConsent = view.listeningConsent;
        const controls = section('Sharing controls');
        controls.append(note(view.alias ? `Your generated Friends name is ${view.alias}.` : 'BandRaven creates a Friends name when you first use these controls.'),
          note('Friends and people you exchange requests with see your generated Friends name, not your account name or email.'),
          note('Wiping your library in Settings also clears your Friends connections, invites and shares.'));
        function toggle(label, detail, name) {
          const descriptionId = `social-help-${name}`;
          const control = el('input','',{ type: 'checkbox','aria-describedby': descriptionId });
          control.checked = view.settings[name];
          control.onchange = () => act(control,message,async () => {
            const previous = !control.checked;
            try {
              const result = await api('/settings',{ [name]: control.checked });
              if (name === 'listening' && BR.state.user) {
                if (result.listeningConsent) BR.state.user.listeningConsent = result.listeningConsent;
                else {
                  const revokedFor = BR.state.user.id;
                  revokeInThisTab(revokedFor);
                  consentUpdates?.postMessage({ revokedFor });
                }
              }
            }
            catch (err) { control.checked = previous; throw err; }
            message.textContent = 'Sharing updated.';
          });
          const wrap = el('div','',{ class: 'social-toggle' });
          const named = el('label');
          named.append(control,document.createTextNode(label));
          const description = note(detail);
          description.id = descriptionId;
          wrap.append(named,description);
          return wrap;
        }
        controls.append(toggle('Share who I follow','Accepted friends can see the artist names saved in your library, including any nicknames you entered.','following'),
          toggle('Allow manual listening shares','Share individual releases with accepted friends. Nothing is reported automatically. Turning this off clears your listening shares.','listening'));
        const friends = section('Connections');
        if (!view.connections.length) friends.append(note('No friends or requests yet.'));
        for (const item of view.connections) {
          const line = el('div','',{ class: 'social-line' });
          line.append(el('strong',item.name));
          if (item.state === 'incoming') line.append(note('Incoming request. Compare this name with the one your friend gives you before accepting.'));
          if (item.state === 'outgoing') line.append(note('Request sent. Waiting for acceptance.'));
          function action(name, method, result) {
            const control = button(name,() => act(control,message,async () => {
              if (method === 'accept' && !confirm(`Accept ${item.name}? Check that this is the generated Friends name your friend gave you.`)) return;
              if (method === 'remove' && !confirm('Remove this friend? You will lose access to their activity and artist shares.')) return;
              await api(`/friends/${item.id}/${method}`,{});
              if (method === 'remove') activity.replaceChildren();
              await refresh(result);
            }));
            return control;
          }
          if (item.state === 'accepted') line.append(row(button('View activity',() => showActivity(activity,item.id)),action('Remove friend','remove','Friend removed.')));
          if (item.state === 'incoming') line.append(row(action('Accept','accept','Friend added.'),action('Decline','decline','Request declined.')));
          if (item.state === 'outgoing') line.append(row(action('Cancel request','cancel','Request cancelled.')));
          friends.append(line);
        }
        const inbox = section('Shared with you');
        if (!view.inbox.length) inbox.append(note('No artist shares yet.'));
        for (const item of view.inbox) inbox.append(artistCard(item.artist,body => api(`/shares/${item.id}/follow`,body)));
        const links = section('Your share links');
        if (!view.links.length) links.append(note('No active links. Create one from an artist in your library.'));
        for (const item of view.links) {
          const control = button('Revoke link',() => act(control,message,async () => {
            await api(`/shares/${item.id}/revoke`,{});
            await refresh('Link revoked.');
          }));
          const line = el('div','',{ class: 'social-line' });
          line.append(el('strong',item.name), note(`Expires ${new Date(item.expiresAt).toLocaleDateString()}`),control);
          links.append(line);
        }
        updates.replaceChildren(controls,friends,inbox,links);
        if (success) message.textContent = success;
      } catch (error) {
        if (current === version) {
          message.textContent = error.message;
          updates.replaceChildren(button('Reload Friends',() => refresh()));
        }
      }
    }
    const match = /^#artist-share=([a-zA-Z0-9_-]{32})$/.exec(location.hash);
    if (match) {
      const preview = section('Shared artist');
      preview.dataset.socialLinkPreview = '';
      const loading = status(); loading.textContent = 'Loading artist…';
      preview.append(loading);
      previews(node).replaceChildren(preview);
      loadPreview(preview,match[1]);
    }
    refresh();
  }
  const previews = node => node.querySelector('[data-social-preview]');
  BR.pages.friends = {
    render: () => `<div class="social-view"><header><p class="eyebrow">BandRaven</p><h1>Friends</h1></header><p role="status" class="social-status"></p><div data-social-preview></div><div data-social-content></div></div>`,
    init: renderFriends,
  };

  async function shareDialog(artistId,name) {
    if (!BR.state.user || document.querySelector('.social-dialog')) return;
    const dialog = el('dialog','',{ class: 'social-dialog','aria-labelledby': 'socialDialogTitle' });
    const close = button('Close',() => dialog.close());
    const message = status();
    const direct = section('Send to a friend');
    const publicLink = section('Share a link');
    const tools = el('div','',{ class: 'social-link-tools' });
    let imageUrl;
    dialog.addEventListener('close',() => { if (imageUrl) URL.revokeObjectURL(imageUrl); dialog.remove(); });
    dialog.append(el('h2','Share artist',{ id: 'socialDialogTitle' }),note(name),close,message,direct,publicLink);
    document.body.append(dialog);
    dialog.showModal();
    const linkButton = button('Create share link',() => act(linkButton,message,async () => {
      const share = await api('/shares',{ artistId });
      if (!dialog.open) return;
      const fieldset = field('Artist share link',share.url,true);
      const copy = copyButton('Copy link',fieldset,message);
      const qr = button('Show QR code',() => act(qr,message,async () => {
        const blob = await api('/qr',undefined,share.code);
        if (!dialog.open) return;
        if (imageUrl) URL.revokeObjectURL(imageUrl);
        imageUrl = URL.createObjectURL(blob);
        tools.querySelector('img')?.remove();
        tools.append(el('img','',{ src: imageUrl,alt: 'QR code for the artist share link',width: '240',height: '240' }));
      }));
      const actions = row(copy,qr);
      if (navigator.share) actions.append(button('Share…', async () => {
        try { await navigator.share({ title: share.artist.name,url: share.url }); }
        catch (error) { if (error.name !== 'AbortError') message.textContent = 'Could not open sharing. Copy the link instead.'; }
      }));
      tools.replaceChildren(note(share.artist.name),fieldset.node,actions);
      linkButton.remove();
      copy.focus();
      message.textContent = 'Link ready.';
    }),true);
    publicLink.append(note('Anyone with the link can see this artist and their public provider profile for 7 days. Revoke the link in Friends.'),linkButton,tools);
    direct.append(note('Loading friends…'));
    try {
      const { connections } = await api('/friends');
      if (!dialog.open) return;
      direct.lastChild.remove();
      const accepted = connections.filter(f => f.state === 'accepted');
      if (!accepted.length) { direct.append(note('Add a friend first to send an artist privately.')); return; }
      const label = el('label','Friend',{ class: 'social-field' });
      const select = el('select','',{ class: 'input' });
      select.append(el('option','Choose a friend',{ value: '' }));
      for (const friend of accepted) select.append(el('option',friend.name,{ value: friend.id }));
      label.append(select);
      const send = button('Send artist',() => act(send,message,async () => {
        if (!select.value) throw new Error('Choose a friend.');
        await api('/shares',{ artistId,friendship: select.value });
        select.value = '';
        message.textContent = 'Artist sent.';
      }),true);
      direct.append(note('They will see the artist, not your account details.'),label,row(send));
    } catch { direct.lastChild.replaceWith(note('Could not load friends. Close this panel to try again.')); }
  }

  // This is a manual declaration about one saved release, not a player event.
  function mountListeningShare(anchor, release) {
    const userId = BR.state.user?.id;
    if (!anchor || !release || !userId) return;
    const box = el('div','',{ class: 'social-listening-control' });
    const message = status();
    const help = note('Accepted friends see this as user-shared, not as a verified play.');
    const control = button('Share what I’m listening to',async () => {
      const user = BR.state.user;
      if (control.disabled || user?.id !== userId || !user.listeningConsent) return;
      control.disabled = true;
      const consent = user.listeningConsent;
      try {
        await api('/listening-shares',{ consent,release });
        if (BR.state.user?.listeningConsent === consent) message.textContent = 'Shared with accepted friends.';
      } catch (error) {
        if (error.status === 403 && BR.state.user?.listeningConsent === consent) revokeInThisTab(userId);
        control.disabled = !BR.state.user?.listeningConsent || BR.state.user?.id !== userId;
        message.textContent = error.message;
      }
    });
    control.dataset.listeningShare = '';
    control.disabled = !BR.state.user.listeningConsent;
    const enable = button('Enable in Friends',() => BR.goTo('friends'));
    enable.dataset.listeningEnable = '';
    enable.hidden = !control.disabled;
    box.append(control,help,message,enable);
    anchor.after(box);
  }
  BR.social = {
    initialRoute: () => /^#(?:friends$|friend=[a-zA-Z0-9_-]{32}$|artist-share=[a-zA-Z0-9_-]{32}$)/.test(location.hash) ? 'friends' : null,
    shareButton: (item) => `<button type="button" class="btn btn-sm btn-ghost social-library-share" data-social-artist="${BR.esc(item.id)}" data-social-name="${BR.esc(item.name)}">Share artist</button>`,
    mountListeningShare,
  };

  document.addEventListener('click',e => {
    const control = e.target.closest('[data-social-artist]');
    if (control) shareDialog(control.dataset.socialArtist,control.dataset.socialName);
  });
})();
