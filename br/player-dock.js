/* One page-owned transport. Provider frames are never moved or inspected. */
(function () {
  'use strict';

  function https(value) {
    if (typeof value !== 'string' || !/^https:\/\//.test(value) || /[\s\\]/.test(value)) return null;
    try {
      var url = new URL(value);
      return !url.username && !url.password && !url.port ? url : null;
    } catch { return null; }
  }

  function appleSource(value) {
    var url = https(value);
    if (!url || !['music.apple.com', 'embed.music.apple.com', 'itunes.apple.com'].includes(url.hostname)) return null;
    var match = url.pathname.match(/^(\/[a-z]{2}\/(album|song)\/)(?:[a-z0-9._~%()-]+\/)?(?:id)?([1-9]\d{0,19})\/?$/i);
    if (!match) return null;
    var track = url.searchParams.getAll('i');
    if (track.length && (track.length !== 1 || match[2] !== 'album' || !/^[1-9]\d{0,19}$/.test(track[0]))) return null;
    var path = (url.hostname === 'itunes.apple.com' || /\/id\d+\/?$/u.test(url.pathname) ? match[1] + match[3] : url.pathname.replace(/\/$/u, '')) +
      (track.length ? '?i=' + track[0] : '');
    return { key: 'apple', name: 'Apple Music', href: 'https://music.apple.com' + path,
      src: 'https://embed.music.apple.com' + path, height: track.length || match[2] === 'song' ? 175 : 450 };
  }

  function bandcampSource(value, albumId, trackId) {
    var url = https(value);
    var href = url && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.bandcamp\.com$/.test(url.hostname) &&
      /^\/(album|track)\/[a-z0-9][a-z0-9-]*\/?$/i.test(url.pathname) ? url.origin + url.pathname : null;
    var type = trackId ? 'track' : 'album';
    var rawId = trackId || albumId;
    var id = typeof rawId === 'string' || Number.isSafeInteger(rawId) ? String(rawId) : '';
    var src = /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 4294967295 ?
      'https://bandcamp.com/EmbeddedPlayer/' + type + '=' + id + '/size=large/bgcol=333333/linkcol=0f91ff/tracklist=false/artwork=small/transparent=true/' : null;
    return href || src ? { key: 'bandcamp', name: 'Bandcamp', href, src, height: 120 } : null;
  }

  function sources(rel) {
    if (window.BRDemo) return [];
    var links = rel.deepLinks || rel.deep_links || {};
    var manual = String(links._bc_manual_embed || '').match(/^(album|track):([1-9]\d{0,9})$/u);
    var bandcamp = manual && bandcampSource(links._bc_manual_url, manual[1] === 'album' && manual[2], manual[1] === 'track' && manual[2]);
    return [appleSource(links.apple_music) || appleSource(rel.appleMusicUrl) || appleSource(rel.amEmbedUrl || rel.am_embed_url),
      bandcamp || bandcampSource(links.bandcamp || rel.bandcampUrl, links.bc_album_id, links.bc_track_id)].filter(Boolean);
  }

  function demoClip(url) {
    return window.BRDemo && typeof url === 'string' && /^\/br\/demo-audio\/[1-4]\.mp3$/.test(url) ? url : null;
  }

  function init() {
    var BR = window.BR, IC = BR.IC, dock = BR.$('#playerDock');
    if (!dock) return;
    dock.innerHTML = `
      <div id="pdockBar" class="br-dock-bar">
        <button id="pdockArt" class="br-dock-art" type="button" aria-controls="pdockPanel"></button>
        <div id="pdockInfo" class="br-dock-info">
          <span id="pdockSource" class="br-dock-source"></span>
          <strong id="pdockTitle"></strong><span id="pdockSub"></span>
        </div>
        <button id="pdockPlay" class="br-dock-icon br-dock-play" type="button" hidden></button>
        <button id="pdockToggle" class="br-dock-icon" type="button" aria-controls="pdockPanel"></button>
        <button id="pdockClose" class="br-dock-icon" type="button" aria-label="Close player and stop playback" title="Close player">${IC.x}</button>
      </div>
      <div id="pdockPanel" class="br-dock-panel" hidden>
        <p id="pdockFullTitle" class="br-dock-full-title"></p>
        <div id="pdockProviders" class="br-dock-choices" role="group" aria-label="Playback providers"></div>
        <p id="pdockHint" class="br-dock-hint"></p>
        <div id="pdockEmbed"></div>
      </div>
      <div id="pdockTimeline" class="br-dock-timeline" hidden>
        <progress id="pdockProgress" max="1" value="0" aria-label="Demo preview progress"></progress>
        <span id="pdockTime" aria-hidden="true">0:00</span>
      </div>
      <p id="pdockError" class="br-dock-error" role="status" hidden></p>`;
    var $ = (id) => document.getElementById(id);
    player.dom = {
      dock, bar: $('pdockBar'), art: $('pdockArt'), title: $('pdockTitle'), sub: $('pdockSub'),
      embed: $('pdockEmbed'), pp: $('pdockPlay'), toggle: $('pdockToggle'), panel: $('pdockPanel'),
      source: $('pdockSource'), fullTitle: $('pdockFullTitle'), choices: $('pdockProviders'), hint: $('pdockHint'),
      timeline: $('pdockTimeline'), progress: $('pdockProgress'), time: $('pdockTime'), error: $('pdockError'),
    };
    $('pdockClose').onclick = () => player.hide();
    player.dom.toggle.onclick = player.dom.art.onclick = () => player.setExpanded(!player.expanded);
    player.dom.pp.onclick = () => player.togglePreview();
  }

  function releaseMeta(rel, kind, track) {
    return { id: rel.id, kind, track: track || '', title: rel.title || 'Untitled release',
      artist: rel.artistName || rel.artist_name || rel.artist || '', cover: rel.coverUrl || rel.cover_url || null };
  }

  function formatTime(value) {
    var secs = Math.floor(value || 0);
    return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  }

  var player = {
    cur: null, audio: null, engaged: false, playing: false, expanded: false, openSheetId: null,
    source: null, release: null, failed: false, invoker: null,
    els: function () { return this.dom || {}; },
    sources, demoClip,

    // Opening the chooser is separate from loading a provider. Nothing plays or
    // contacts a provider on release navigation, and merely opening a frame is not a play.
    open: function (rel, invoker) {
      if (!this.dom || !rel) return;
      if (invoker) this.invoker = invoker;
      if (!this.cur || this.cur.id !== rel.id || this.cur.kind === 'preview') {
        this.resetMedia();
        this.cur = releaseMeta(rel, 'source');
      }
      this.release = rel;
      this.renderMeta();
      this.show();
      this.setExpanded(true);
      if (invoker) this.dom.toggle.focus({ preventScroll: true });
    },

    // Retains the method but only accepts a named provider or a legacy iframe
    // string for that release's validated provider. Caller-supplied HTML is never inserted.
    showEmbed: function (rel, provider) {
      if (!this.dom) return;
      var legacy = typeof provider === 'string' && provider.match(/^<iframe\b[^>]*\ssrc="([^"<>]+)"[^>]*>[\s]*<\/iframe>$/i);
      var src = legacy && https(legacy[1]);
      var choice = sources(rel).find(option => option.src && (option.key === provider || (src &&
        (option.src === src.href || (option.key === 'bandcamp' && src.origin === 'https://bandcamp.com' &&
          src.pathname.split('/')[2] === new URL(option.src).pathname.split('/')[2])))));
      if (!choice) return;
      this.release = rel;
      if (!this.cur || this.cur.id !== rel.id || this.source?.src !== choice.src) {
        this.resetMedia();
        this.source = choice;
        this.cur = releaseMeta(rel, 'embed');
        var frame = document.createElement('iframe');
        frame.title = choice.name + ' player';
        frame.height = choice.height;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        if (choice.key === 'apple') frame.allow = 'encrypted-media';
        frame.src = choice.src;
        this.dom.embed.append(frame);
      }
      this.renderMeta();
      this.show();
      this.setExpanded(true);
    },

    playPreview: function (rel, trackName, url, invoker) {
      if (!this.dom || !demoClip(url)) return;
      if (invoker) this.invoker = invoker;
      if (this.cur?.kind === 'preview' && this.cur.id === rel.id && this.cur.track === trackName && this.clip === url) {
        this.togglePreview();
        return;
      }
      this.resetMedia();
      this.cur = releaseMeta(rel, 'preview', trackName);
      this.clip = url;
      const audio = new Audio();
      this.audio = audio;
      audio.preload = 'none';
      audio.src = url;
      audio.onplaying = () => { if (this.audio === audio) this.setPlaying(true); };
      audio.onpause = audio.onended = () => { if (this.audio === audio) this.setPlaying(false); };
      audio.onwaiting = () => { if (this.audio === audio) this.setPlaying(false); };
      audio.ontimeupdate = audio.ondurationchange = () => { if (this.audio === audio) this.updateProgress(); };
      audio.onerror = () => this.previewError(audio);
      this.renderMeta();
      this.show();
      this.setExpanded(false);
      this.startAudio();
    },

    startAudio: function () {
      const audio = this.audio;
      if (!audio) return;
      if (this.failed || audio.error) audio.load();
      this.failed = false;
      this.updateTransport();
      audio.play().catch(error => { if (error.name !== 'AbortError') this.previewError(audio); });
    },
    previewError: function (audio) {
      if (this.audio !== audio) return;
      this.failed = true;
      this.setPlaying(false);
    },
    togglePreview: function () {
      if (!this.audio) return;
      if (this.failed || this.audio.error || this.audio.paused || this.audio.ended) this.startAudio();
      else this.audio.pause();
    },
    updateProgress: function () {
      var e = this.dom, duration = this.audio?.duration, elapsed = this.audio?.currentTime || 0;
      var known = Number.isFinite(duration) && duration > 0;
      e.progress.max = known ? duration : 1;
      e.progress.value = known ? elapsed : 0;
      e.time.textContent = formatTime(elapsed) + (known ? ' / ' + formatTime(duration) : '');
    },
    updateTransport: function () {
      var e = this.dom, IC = window.BR.IC;
      var label = this.failed ? 'Retry preview' : this.playing ? 'Pause preview' : 'Play preview';
      e.pp.innerHTML = this.failed ? (IC.refresh || IC.playFill) : this.playing ? IC.pause : IC.playFill;
      e.pp.setAttribute('aria-label', label);
      e.pp.title = label;
      e.error.hidden = !this.failed;
      e.error.textContent = this.failed ? 'Preview unavailable' : '';
    },
    setPlaying: function (on) {
      this.playing = !!(on && this.cur?.kind === 'preview');
      if (!this.dom) return;
      this.dom.dock.classList.toggle('playing', this.playing);
      this.updateTransport();
      this.syncRows();
    },
    syncRows: function () {
      document.querySelectorAll('#sheet .track-playable').forEach(row => {
        var current = this.cur?.kind === 'preview' && row.dataset.releaseId === String(this.cur.id) &&
          row.dataset.preview === this.clip && row.querySelector('.track-name')?.textContent === this.cur.track;
        row.classList.toggle('playing', !!(current && this.playing));
        var button = row.querySelector('button');
        if (button) button.setAttribute('aria-label', (current && this.failed ? 'Retry preview: ' :
          current && this.playing ? 'Pause preview: ' : 'Play preview: ') + row.querySelector('.track-name').textContent);
      });
    },
    _clearRows: function () { this.setPlaying(false); },
    _stopAudio: function () {
      var audio = this.audio;
      if (!audio) return;
      this.audio = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    },
    resetMedia: function () {
      this._stopAudio();
      this.dom.embed.replaceChildren();
      this.source = null;
      this.clip = null;
      this.failed = false;
      this.engaged = false;
      this.setPlaying(false);
    },
    syncOpen: function (id) {
      if (this.cur?.id === id) this.show();
    },
    reopen: function () {
      if (this.cur && window.BR.openReleaseDetail) window.BR.openReleaseDetail(this.cur.id);
    },
    onSheetClose: function () { /* The dock owns its visibility, not the sheet. */ },
    setExpanded: function (on) {
      if (!this.dom) return;
      var e = this.dom;
      this.expanded = !!(on && this.cur);
      if (!this.expanded && e.panel.contains(document.activeElement)) e.toggle.focus({ preventScroll: true });
      e.dock.classList.toggle('expanded', this.expanded);
      e.panel.hidden = !this.expanded;
      this.updateToggle();
    },
    updateToggle: function () {
      var e = this.dom, IC = window.BR.IC;
      var label = this.expanded ? 'Collapse player' : 'Expand player';
      e.toggle.innerHTML = this.expanded ? IC.chevD : IC.chevU;
      for (const button of [e.toggle, e.art]) {
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-expanded', String(this.expanded));
      }
    },
    renderMeta: function () {
      var e = this.dom, c = this.cur, BR = window.BR;
      if (!e || !c) return;
      var preview = c.kind === 'preview';
      e.source.textContent = preview ? 'Demo preview' : this.source?.name || 'Release player';
      e.title.textContent = e.title.title = c.title;
      e.sub.textContent = e.sub.title = [c.artist, preview && c.track !== c.title && c.track].filter(Boolean).join(' · ');
      e.fullTitle.textContent = c.title;
      e.art.innerHTML = BR.vinylSVG;
      if (c.cover) {
        var art = document.createElement('img');
        art.src = c.cover;
        art.alt = '';
        art.onerror = () => art.remove();
        e.art.append(art);
      }
      e.timeline.hidden = !preview;
      e.pp.hidden = !preview;
      e.choices.replaceChildren();
      var choices = preview ? [] : sources(this.release);
      choices.forEach(option => {
        var actions = document.createElement('div');
        actions.className = 'br-dock-provider';
        var selected = this.source?.key === option.key;
        if (option.src) {
          var button = document.createElement('button');
          button.className = 'br-dock-choice';
          button.type = 'button';
          button.textContent = selected ? option.name : 'Load ' + option.name;
          button.setAttribute('aria-pressed', String(selected));
          button.onclick = () => {
            if (selected) return;
            this.showEmbed(this.release, option.key);
            e.choices.querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
          };
          actions.append(button);
        }
        if (option.href) {
          var original = document.createElement('a');
          original.className = 'br-dock-original';
          original.href = option.href;
          original.target = '_blank';
          original.rel = 'noopener noreferrer';
          original.textContent = 'Open on ' + option.name;
          actions.append(original);
        }
        e.choices.append(actions);
      });
      e.choices.hidden = !e.choices.childElementCount;
      e.hint.textContent = preview ? c.track : this.source ?
        'If the player doesn’t load, open the original.' :
        choices.some(option => option.src) ? 'Choose a service to load its player.' :
        choices.length ? 'This release is available on the original site.' : 'No playback source is available for this release.';
      if (this.source && !this.source.href) e.hint.textContent = 'Use the ' + this.source.name + ' controls to listen.';
      e.hint.hidden = !e.hint.textContent;
      this.updateProgress();
      this.updateTransport();
    },
    show: function () {
      if (!this.dom || !this.cur) return;
      this.dom.dock.hidden = false;
      this.dom.dock.classList.add('show');
      this.dom.dock.setAttribute('aria-hidden', 'false');
    },
    hide: function () {
      if (!this.dom) return;
      var e = this.dom, returning = e.dock.contains(document.activeElement);
      this.resetMedia();
      this.cur = this.release = null;
      this.setExpanded(false);
      e.dock.classList.remove('show');
      e.dock.hidden = true;
      e.dock.setAttribute('aria-hidden', 'true');
      if (returning) {
        var fallback = document.querySelector('#sheet.show .sheet-close, #main .view-enter button, #main .view-enter a');
        var invoker = this.invoker;
        (invoker?.isConnected && !invoker.closest('[aria-hidden="true"]') ? invoker : fallback)?.focus({ preventScroll: true });
      }
      this.invoker = null;
    },
  };
  window.BRPlayerDock = Object.assign(player, { init });
})();
