/* BandRaven — auth screen + onboarding wizard */
(function () {
  const BR = window.BR, IC = BR.IC, $ = BR.$, $$ = BR.$$;

  /* ══ AUTH ════════════════════════════════════ */
  BR.showAuth = function () {
    BR.closeSheet();
    $("#appStage").classList.add("hidden");
    $("#onbScreen").classList.add("hidden");
    const a = $("#authScreen");
    a.classList.remove("hidden");
    let forgotMode = false;
    let requires2FA = false;
    let pendingEmail = "";
    let pendingPass = "";

    function authButtonText() {
      return requires2FA ? "Verify & sign in" : "Sign in";
    }

    function escAttr(s) {
      return String(s || "").replace(/"/g, "&quot;");
    }

    function arrayBufferToBase64Url(buf) {
      var bytes = new Uint8Array(buf);
      var str = "";
      for (var i = 0; i < bytes.byteLength; i++) str += String.fromCharCode(bytes[i]);
      return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }

    function base64UrlToArrayBuffer(base64url) {
      if (!base64url) return new ArrayBuffer(0);
      var b64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var str = atob(b64);
      var buf = new ArrayBuffer(str.length);
      var view = new Uint8Array(buf);
      for (var i = 0; i < str.length; i++) view[i] = str.charCodeAt(i);
      return buf;
    }

    function prepareAuthenticationOptions(opts) {
      var publicKey = Object.assign({}, opts);
      publicKey.challenge = base64UrlToArrayBuffer(publicKey.challenge);
      if (publicKey.allowCredentials) {
        publicKey.allowCredentials = publicKey.allowCredentials.map(function(c) {
          return Object.assign({}, c, {
            id: base64UrlToArrayBuffer(c.id),
            type: c.type || "public-key"
          });
        });
      }
      return publicKey;
    }

    function draw() {
      if (forgotMode) { drawForgot(); return; }
      a.innerHTML = `
        <div class="landing" id="signedOut">
          <header class="landing-nav" aria-label="BandRaven">
            <a class="landing-brand" href="#top" aria-label="BandRaven home">
              <span class="landing-mark">${BR.vinylSVG}</span>
              <span class="landing-word"><b>band</b><i>Raven</i></span>
            </a>
            <nav class="landing-links" aria-label="Landing page">
              <a href="#preview">Product</a>
              <a href="#faq">FAQ</a>
            </nav>
            <div class="landing-nav-actions">
              <button class="btn btn-ghost" data-m="login" data-auth-jump>Sign in</button>
            </div>
          </header>

          <main id="top">
            <section class="landing-hero" aria-labelledby="landingHeroTitle">
              <div class="landing-hero-copy">
                <div class="eyebrow">BandRaven by Brooke Whatnall</div>
                <h1 id="landingHeroTitle">A music feed for the artists I follow, <span class="serif">unfiltered by any algorithm.</span></h1>
                <p class="landing-lede">I love keeping up to date with the artists and labels I follow in the underground music scene.</p>
                <p class="landing-lede">But I find the feed on Bandcamp is not very good. I get so many new release emails that I never get through them all. I built BandRaven so I could stop missing the releases that get buried.</p>
                <div class="landing-hero-actions">
                  <a class="btn btn-primary btn-lg shimmer" href="/app.html?demo=1">Try the demo</a>
                  <a class="btn btn-lg" href="https://jedipiehut.com/#bandraven-case">Read the case study</a>
                </div>
                <p class="demo-invite">The artists and labels in the demo are fictional. Anything you save stays in this browser.</p>
                ${BR.launchWaitlist?.renderLanding() || ""}

              </div>

              <aside class="auth-panel" aria-label="Sign in">
                <div class="auth-card" id="authCard">
                  <div class="auth-panel-head">
                    <h2>Existing accounts</h2>
                    <p>I have closed sign-ups. You do not need an account to try the demo.</p>
                  </div>
                  <form id="authForm" novalidate>
                    <div class="field"><input type="email" id="afEmail" placeholder=" " autocomplete="email" value="${pendingEmail ? escAttr(pendingEmail) : ""}" ${requires2FA ? "readonly" : ""} /><label for="afEmail">Email</label></div>
                    <div class="field"><input type="password" id="afPass" placeholder=" " autocomplete="current-password" value="${pendingPass ? escAttr(pendingPass) : ""}" ${requires2FA ? "readonly" : ""} /><label for="afPass">Password</label></div>
                    ${requires2FA ? `<div class="field"><input type="text" id="afCode" placeholder=" " autocomplete="one-time-code" inputmode="numeric" maxlength="6" /><label for="afCode">2FA code</label></div><p class="auth-hint">Enter the 6-digit code from your authenticator or passkey app.</p>` : ""}
                    <div class="auth-err" id="authErr"></div>
                    <button type="submit" class="btn btn-lg auth-submit">${authButtonText()}</button>
                    <button type="button" class="btn btn-ghost auth-passkey" style="margin-top:8px;width:100%;font-size:12px">Sign in with passkey instead</button>
                  </form>
                  <div class="auth-foot">
                    <button class="link" id="authForgot">Forgot password?</button>
                  </div>
                </div>
              </aside>

              <figure class="landing-hero-art" aria-label="BandRaven release tracking concept">
                <img src="/br/assets/landing-hero-raven-dj-v3.png" alt="" />
              </figure>
            </section>

            <section class="landing-section landing-preview" id="preview" aria-labelledby="previewTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Releases</div>
                  <h2 id="previewTitle">I wanted to choose what was in my feed.</h2>
                </div>
                <p>I wanted one place where I could see what all the artists and labels I follow had released. If I wanted to filter by artist or label, that was up to me. I did not want an algorithm deciding what to show me or another archaic email newsletter to go through. <a class="link" href="/app.html?demo=1">Open the demo</a></p>
              </div>
              <div class="preview-shell">
                <img src="/br/assets/product-preview-releases.png" loading="lazy" alt="BandRaven showing record covers grouped by month" />
              </div>
            </section>

            <section class="landing-section landing-benefits" aria-labelledby="benefitsTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">My library</div>
                  <h2 id="benefitsTitle">How I used BandRaven</h2>
                </div>
              </div>
              <div class="benefit-grid">
                <article>
                  <span class="benefit-icon">${IC.releases}</span>
                  <h3>Importing artists</h3>
                  <p>As a DJ I already had a list of artists in my DJ software, so I imported them. At one stage I was following a few hundred artists.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.library}</span>
                  <h3>Listening on the go</h3>
                  <p>Every week BandRaven added new releases to an Apple Music playlist for me. That way I could listen to them on the go.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.search}</span>
                  <h3>Finding other releases on the same label</h3>
                  <p>One of the bits I like is being able to go from a track to the label and have a look through their back catalogue.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.purchase}</span>
                  <h3>Keeping a track for later</h3>
                  <p>If there is a preview I can listen to it while I keep looking. Anything I want to buy goes on a separate list.</p>
                </article>
              </div>
            </section>

            <section class="landing-section landing-how" aria-labelledby="howTitle">
              <div class="signal-card">
                <img src="/br/assets/landing-signal-map-raven-v2.png" loading="lazy" alt="" />
              </div>
              <div>
                <div class="eyebrow">In the demo</div>
                <h2 id="howTitle">Try adding Night Relay.</h2>
                <ol class="how-list">
                  <li><span>01</span><div><h3>Open Library</h3><p>Search for Night Relay and add them to your library.</p></div></li>
                  <li><span>02</span><div><h3>Go back to Releases</h3><p>You should now see their EP, Service Entrance.</p></div></li>
                  <li><span>03</span><div><h3>Have a listen</h3><p>Only some of the tracks have clips. Select With previews and open Pressure Lines by Mira Static.</p></div></li>
                </ol>
              </div>
            </section>

            <section class="landing-section landing-faq" id="faq" aria-labelledby="faqTitle">
              <div>
                <div class="eyebrow">FAQ</div>
                <h2 id="faqTitle">A bit more about BandRaven</h2>
              </div>
              <div class="faq-list">
                <details open>
                  <summary>Can I add my own artists?</summary>
                  <p>The demo only has the artists and labels I put in it. You can remove them or add others from the same list. Reset puts it back to how it was.</p>
                </details>
                <details>
                  <summary>Where do the releases come from?</summary>
                  <p>BandRaven checks MusicBrainz, Discogs and Apple Music and puts the releases it finds in date order. If two artists have the same name, I can give it a link to the right one.</p>
                </details>
                <details>
                  <summary>What happened to the Apple Music playlist?</summary>
                  <p>The Apple Music connection stopped working when I moved servers. You can still try putting a playlist together in the demo, but it will not appear in your Apple Music account.</p>
                </details>
              </div>
            </section>

            <section class="landing-final" aria-labelledby="finalTitle">
              <div class="eyebrow">Berlin, 2026</div>
              <h2 id="finalTitle">Why I kept BandRaven as a personal project</h2>
              <p>A couple of friends tried BandRaven and gave me some really good feedback. I should have checked the terms and conditions a bit earlier. Charging for it would have broken Bandcamp’s and Apple Music’s terms, so I now run it on my own server as a demo.</p>
              <a class="btn btn-primary btn-lg shimmer" href="https://jedipiehut.com/#bandraven-case">Read the case study</a>
            </section>
          </main>

          <footer class="landing-footer">
            <div class="landing-word"><b>band</b><i>Raven</i></div>
            <span>Brooke Whatnall</span>
            <div class="landing-footer-legal">
              <a href="/privacy" target="_blank" rel="noopener">Privacy</a>
              <span>&middot;</span>
              <span>Berlin</span>
            </div>
          </footer>
        </div>`;
      $$("#authScreen [data-m=login]").forEach(b => b.onclick = () => {
        requires2FA = false;
        pendingEmail = "";
        pendingPass = "";
        const shouldJump = b.hasAttribute("data-auth-jump");
        draw();
        if (shouldJump) {
          const email = document.getElementById("afEmail");
          if (email) {
            email.focus({ preventScroll: true });
            email.scrollIntoView({ block: "center", behavior: "instant" });
          }
        }
      });
      var forgotBtn = document.getElementById("authForgot");
      if (forgotBtn) forgotBtn.onclick = function() { forgotMode = true; draw(); };
      $("#authForm").onsubmit = submit;
      BR.launchWaitlist?.bindLanding(a);

      // Passkey sign-in (login only)
      var pkBtn = document.querySelector(".auth-passkey");
      if (pkBtn) pkBtn.onclick = function() {
        pkBtn.disabled = true; pkBtn.textContent = "Waiting for passkey…";
        var errEl = $("#authErr");
        errEl.classList.remove("show");
        var challenge = "";
        window.API.getPasskeyAuthOptions().then(function(opts) {
          if (!opts || !opts.challenge) throw new Error("bad options");
          challenge = opts.challenge;
          return navigator.credentials.get({ publicKey: prepareAuthenticationOptions(opts) });
        }).then(function(assertion) {
          if (!assertion) throw new Error("no assertion");
          var payload = {
            id: assertion.id,
            rawId: arrayBufferToBase64Url(assertion.rawId),
            response: {
              clientDataJSON: arrayBufferToBase64Url(assertion.response.clientDataJSON),
              authenticatorData: arrayBufferToBase64Url(assertion.response.authenticatorData),
              signature: arrayBufferToBase64Url(assertion.response.signature),
              userHandle: assertion.response.userHandle ? arrayBufferToBase64Url(assertion.response.userHandle) : null
            },
            type: assertion.type,
            clientExtensionResults: assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {}
          };
          return window.API.verifyPasskey(payload, challenge);
        }).then(function(res) {
          if (res.ok) {
            requires2FA = false; pendingEmail = ""; pendingPass = "";
            BR.state.user = res.data.user; BR.toast("Signed in with passkey", "", "ok"); BR.enterApp();
          } else {
            showErr(errEl, (res.data && res.data.error) || "Passkey sign-in failed");
          }
        }).catch(function(e) {
          console.error("passkey login", e);
          showErr(errEl, "Passkey sign-in failed or was canceled");
        }).finally(function() {
          if (pkBtn) { pkBtn.disabled = false; pkBtn.textContent = "Sign in with passkey instead"; }
        });
      };
    }

    function drawForgot() {
      a.innerHTML = `
        <div class="auth-simple">
          <div class="auth-logo">
            <div class="auth-mark">${BR.vinylSVG}</div>
            <div class="auth-word"><b>band</b><i>Raven</i></div>
          </div>
          <div class="auth-card" id="authCard">
            <div class="auth-simple-title">Reset password</div>
            <p class="auth-simple-copy">Enter your email and we'll send a reset link.</p>
            <form id="forgotForm" novalidate>
              <div class="field"><input type="email" id="afForgotEmail" placeholder=" " autocomplete="email" /><label for="afForgotEmail">Email</label></div>
              <div class="auth-err" id="forgotErr"></div>
              <button type="submit" class="btn btn-primary btn-lg auth-submit">Send reset link</button>
            </form>
            <div class="auth-foot"><button class="link" id="forgotBack">Back to sign in</button></div>
          </div>
        </div>`;
      document.getElementById("forgotBack").onclick = function() { forgotMode = false; draw(); };
      document.getElementById("forgotForm").onsubmit = function(e) {
        e.preventDefault();
        var email = (document.getElementById("afForgotEmail") || {}).value || "";
        var err = document.getElementById("forgotErr");
        var btn = document.querySelector("#forgotForm button[type=submit]");
        if (!email.includes("@")) { err.textContent = "Enter a valid email"; err.classList.add("show"); return; }
        btn.disabled = true; btn.textContent = "Sending…";
        window.API.forgotPassword(email).then(function(res) {
          err.classList.remove("show");
          btn.textContent = "Sent";
          document.getElementById("authCard").innerHTML =
            '<div class="auth-result"><div class="auth-result-icon">OK</div>' +
            '<div class="auth-simple-title">Check your inbox</div>' +
            '<p class="auth-simple-copy">If that email has a BandRaven account, a reset link is on the way.</p>' +
            '<button class="btn btn-sm" id="resetDone">Back to sign in</button></div>';
          document.getElementById("resetDone").onclick = function() { forgotMode = false; draw(); };
        }).catch(function() {
          err.textContent = "Something went wrong. Try again."; err.classList.add("show");
          btn.disabled = false; btn.textContent = "Send reset link";
        });
      };
    }

    function submit(e) {
      e.preventDefault();
      const email = $("#afEmail").value.trim(), pass = $("#afPass").value;
      const fEmail = $("#afEmail").closest(".field"), fPass = $("#afPass").closest(".field");
      [fEmail, fPass].forEach(f => f.classList.remove("error"));
      const err = $("#authErr");
      const btn = document.querySelector("#authForm button[type=submit]");
      if (!email.includes("@") || !pass) {
        [fEmail, fPass].forEach(f => { f.classList.add("error", "flash"); setTimeout(() => f.classList.remove("flash"), 240); });
        err.textContent = !email.includes("@") ? "Enter a valid email address" : "Enter your password";
        err.classList.add("show");
        const card = $("#authCard"); card.classList.add("shake"); setTimeout(() => card.classList.remove("shake"), 440);
        return;
      }
      err.classList.remove("show");
      if (btn) { btn.disabled = true; btn.textContent = "…"; }

      var code = requires2FA ? (document.getElementById("afCode") || {}).value || "" : undefined;
      if (requires2FA && !/^\d{6}$/.test(code || "")) {
        err.textContent = "Enter a valid 6-digit code"; err.classList.add("show");
        if (btn) { btn.disabled = false; btn.textContent = authButtonText(); }
        return;
      }
      window.API.login(email, pass, code).then(function(res) {
        const body = res.data || {};
        if (res.ok && !body.requiresTwoFactor && (body.id || body.user)) {
          requires2FA = false; pendingEmail = ""; pendingPass = "";
          BR.state.user = body.user || body; BR.toast("Signed in", "", "ok"); BR.enterApp();
        } else if (body.requiresTwoFactor) {
          pendingEmail = email; pendingPass = pass; requires2FA = true;
          draw();
          // focus the code field
          setTimeout(function() {
            var c = document.getElementById("afCode"); if (c) c.focus();
          }, 50);
        } else {
          // if we were in 2fa mode and got invalid code, keep the state so user can retry
          if (requires2FA && /2fa|factor/i.test(body.error || "")) {
            // keep requires
          } else {
            requires2FA = false; pendingEmail = ""; pendingPass = "";
          }
          showErr(err, body.error);
        }
        if (btn) { btn.disabled = false; btn.textContent = authButtonText(); }
      }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = authButtonText(); } });
    }
    function showErr(el, msg) {
      el.textContent = (msg || "Login failed").replace(/_/g, " ");
      el.classList.add("show");
      $("#authCard").classList.add("shake"); setTimeout(function() { $("#authCard").classList.remove("shake"); }, 440);
    }

    // Check for password reset token in URL
    var resetToken = new URLSearchParams(location.search).get("reset");
    if (resetToken) { drawReset(resetToken); return; }

    draw();
  };

  /* ══ PASSWORD RESET (from reset link) ═══════ */
  function drawReset(token) {
    var a = document.getElementById("authScreen");
    if (!a) return;
    a.innerHTML = `
      <div class="auth-simple">
        <div class="auth-logo">
          <div class="auth-mark">${window.BR.vinylSVG}</div>
          <div class="auth-word"><b>band</b><i>Raven</i></div>
        </div>
        <div class="auth-card" id="authCard">
          <div class="auth-simple-title">Set new password</div>
          <form id="resetForm" novalidate>
            <div class="field"><input type="password" id="afNewPass" placeholder=" " autocomplete="new-password" /><label for="afNewPass">New password</label></div>
            <div class="field"><input type="password" id="afNewPass2" placeholder=" " /><label for="afNewPass2">Confirm password</label></div>
            <div class="auth-err" id="resetErr"></div>
            <button type="submit" class="btn btn-primary btn-lg auth-submit">Set password</button>
          </form>
        </div>
      </div>`;
    document.getElementById("resetForm").onsubmit = function(e) {
      e.preventDefault();
      var p1 = (document.getElementById("afNewPass") || {}).value || "";
      var p2 = (document.getElementById("afNewPass2") || {}).value || "";
      var err = document.getElementById("resetErr");
      var btn = document.querySelector("#resetForm button[type=submit]");
      if (p1.length < 8) { err.textContent = "Password must be at least 8 characters"; err.classList.add("show"); return; }
      if (p1 !== p2) { err.textContent = "Passwords don't match"; err.classList.add("show"); return; }
      btn.disabled = true; btn.textContent = "Saving…";
      window.API.resetPassword(token, p1).then(function(res) {
        if (res.ok) {
          // Clear token from URL and go to login
          history.replaceState({}, "", "/");
          document.getElementById("authCard").innerHTML =
            '<div class="auth-result"><div class="auth-result-icon">OK</div>' +
            '<div class="auth-simple-title">Password updated</div>' +
            '<button class="btn btn-primary" id="resetLogin">Sign in</button></div>';
          document.getElementById("resetLogin").onclick = function() { window.BR.showAuth(); };
        } else {
          err.textContent = res.error || "Invalid or expired reset link";
          err.classList.add("show");
          btn.disabled = false; btn.textContent = "Set password";
        }
      }).catch(function() {
        err.textContent = "Something went wrong. Try again.";
        err.classList.add("show");
        btn.disabled = false; btn.textContent = "Set password";
      });
    };
  }

  /* ══ ONBOARDING — 4-step first-run wizard (preview only) ═══════════════════
     Portfolio mode does not start onboarding during sign-in.
     Every step is skippable. Reuses profile search and confirmed follows, plus
     the release sync/progress endpoints. */
  BR.showOnboarding = function () {
    var state = BR.state, esc = BR.esc, IC = BR.IC || {};
    var onb = document.getElementById("onbScreen");
    if (!onb) { BR.enterApp(); return; }
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("appStage").classList.add("hidden");
    onb.classList.remove("hidden");

    var SPINE = ["Follow", "Add artists", "Sync", "Done"];
    var added = [];          // confirmed artist IDs
    var followMode = "artists";
    var foundCount = 0;
    var searchTimer = null;

    function spineHTML(active) {
      var steps = SPINE.map(function (lbl, i) {
        var cls = i < active ? "done" : (i === active ? "active" : "");
        return '<div class="spine-step ' + cls + '"><span class="spine-dot">' + (IC.check || "") + '</span><span class="spine-label">' + esc(lbl) + '</span></div>';
      }).join("");
      var fillPct = SPINE.length > 1 ? (active / (SPINE.length - 1)) * 100 : 0;
      return '<div class="onb-spine"><div class="auth-word"><b>band</b><i>Raven</i></div>' +
        '<div class="spine-steps"><div class="spine-line"></div><div class="spine-fill" style="height:' + fillPct + '%"></div>' + steps + '</div></div>';
    }
    function shell(active, inner) {
      onb.innerHTML = spineHTML(active) + '<div class="onb-main"><div class="onb-stage">' + inner + '</div></div>';
      var step = onb.querySelector(".onb-step");
      requestAnimationFrame(function () { if (step) step.classList.add("in"); });
    }
    function finish() {
      state.onboarded = true; if (BR.persist) BR.persist();
      onb.classList.add("hidden"); onb.innerHTML = "";
      BR.enterApp();
      if (BR.goTo) BR.goTo("releases");
      BR.toast("Welcome", foundCount ? (foundCount + " new release" + (foundCount === 1 ? "" : "s") + " waiting.") : "Your radar is live.", "ok");
    }

    function svc(mode, name, sub) {
      return '<div class="svc' + (followMode === mode ? " sel" : "") + '" data-mode="' + mode + '">' +
        '<div class="svc-ico" style="background:var(--accent-soft);color:var(--accent)">' + (IC.user || "") + '</div>' +
        '<div><div class="svc-name">' + name + '</div><div class="svc-sub">' + sub + '</div></div>' +
        '<span class="svc-check">' + (IC.check || "") + '</span></div>';
    }
    function step0() {
      shell(0, '<div class="onb-step">' +
        '<h2 class="onb-q">What do you <i>follow</i>?</h2>' +
        '<p class="onb-sub">BandRaven finds new releases from the artists and labels you care about.</p>' +
        '<div class="svc-grid">' + svc("artists", "Artists", "Track individual artists") + svc("labels", "Labels", "Track whole labels") + svc("both", "Both", "Artists and labels") + '</div>' +
        '<div class="onb-foot"><button class="btn btn-primary" id="onbNext0">Continue &rarr;</button></div>' +
      '</div>');
      onb.querySelectorAll(".svc").forEach(function (c) {
        c.onclick = function () { followMode = c.dataset.mode; onb.querySelectorAll(".svc").forEach(function (x) { x.classList.toggle("sel", x === c); }); };
      });
      onb.querySelector("#onbNext0").onclick = step1;
    }

    function step1() {
      shell(1, '<div class="onb-step">' +
        '<h2 class="onb-q">Add your first <i>artists</i></h2>' +
        '<p class="onb-sub">Search for an artist, then choose and confirm their profile.</p>' +
        '<div class="search"><span>' + (IC.search || "") + '</span><input class="input" id="onbSearch" placeholder="Search artists…" autocomplete="off" /></div>' +
        '<div id="onbResults" class="seed-chips" style="margin-top:12px"></div>' +
        '<p class="onb-sub" style="margin-top:14px"><span id="onbCount">0</span> added</p>' +
        '<div class="onb-foot"><button class="btn btn-primary" id="onbNext1"' + (added.length ? "" : " disabled") + '>Continue &rarr;</button>' +
        '<button class="link onb-skip" id="onbSkip1">Skip for now</button></div>' +
      '</div>');
      var input = onb.querySelector("#onbSearch");
      var results = onb.querySelector("#onbResults");
      var revision = 0;
      var account = state.user?.id;
      var review = BR.follow.mount(results, async function (saved) {
        const library = await window.API.getArtists();
        if (state.user?.id !== account || !results.isConnected || !library?.artists?.some(a => a.id === saved.id)) return false;
        if (!added.includes(saved.id)) added.push(saved.id);
        refreshCount();
        return true;
      });
      function refreshCount() {
        onb.querySelector("#onbCount").textContent = added.length;
        onb.querySelector("#onbNext1").disabled = added.length === 0;
      }
      function renderResults(data) {
        var profiles = data.results.filter(a => a.kind === 'artist').slice(0, 8);
        results.hidden = false;
        results.innerHTML = (data.partial || !data.available ? '<p role="status">Some catalogues did not respond.</p>' : '') +
          (!profiles.length && data.available && !data.partial && !data.truncated ? '<p role="status">No artist profiles found.</p>' : '') +
          profiles.map(function (a, i) {
            return '<button type="button" class="seed-chip" data-profile="' + i + '">' + esc(a.name) +
              ' · ' + esc(BR.follow.candidateCaption(a)) + '</button>';
        }).join("");
        results.querySelectorAll(".seed-chip").forEach(function (chip) {
          chip.onclick = function () { review.review({ ...profiles[Number(chip.dataset.profile)], fixedProfile: true }, () => renderResults(data)); };
        });
      }
      input.oninput = function () {
        clearTimeout(searchTimer);
        review.reset();
        var current = ++revision;
        var q = input.value.trim();
        if (q.length < 2) return;
        searchTimer = setTimeout(function () {
          const render = data => { if (current === revision && results.isConnected && state.user?.id === account) renderResults(data); };
          BR.follow.search(q).then(render, () => render({ results: [], available: false }));
        }, 300);
      };
      onb.querySelector("#onbNext1").onclick = step2;
      onb.querySelector("#onbSkip1").onclick = step2;
      refreshCount();
    }

    function step2() {
      clearTimeout(searchTimer); // cancel any pending step-1 search so it can't fire against a detached node
      shell(2, '<div class="onb-step">' +
        '<h2 class="onb-q">Finding <i>releases</i>…</h2>' +
        '<p class="onb-sub">Checking MusicBrainz, Apple Music and Discogs for releases.</p>' +
        '<div class="onb-counter"><span id="onbFound" class="onb-found">0</span> releases found</div>' +
        '<div class="onb-foot"><button class="btn btn-primary" id="onbNext2" disabled>See my releases &rarr;</button></div>' +
      '</div>');
      var cta = onb.querySelector("#onbNext2");
      var foundEl = onb.querySelector("#onbFound");
      if (!added.length) { cta.disabled = false; cta.onclick = step3; return; }

      var poll = null, done = false;
      function complete(n) {
        if (done) return; done = true;
        clearInterval(poll); foundCount = n || foundCount;
        if (foundEl) foundEl.textContent = foundCount;
        cta.disabled = false;
      }
      window.API.startReleaseSync?.().catch(function () { return null; });
      poll = setInterval(function () {
        if (!window.API.getSyncProgress) { complete(0); return; }
        window.API.getSyncProgress().then(function (p) {
          if (!p) return;
          if (foundEl && typeof p.added === "number") { foundEl.textContent = p.added; foundCount = p.added; }
          if (p.phase === "done") complete(p.added || foundCount);
        }).catch(function () {});
      }, 1500);
      // Fallback so the user is never stuck if progress never reports done.
      setTimeout(function () { complete(foundCount); }, 25000);
      cta.onclick = step3;
    }

    function step3() {
      shell(3, '<div class="onb-step">' +
        '<h2 class="onb-q">Your radar is <i>live</i>.</h2>' +
        '<p class="onb-sub">' + foundCount + ' release' + (foundCount === 1 ? "" : "s") + ' found across ' + added.length + ' artist' + (added.length === 1 ? "" : "s") + '.</p>' +
        '<div class="onb-foot"><button class="btn btn-primary btn-lg" id="onbDone">Open BandRaven</button></div>' +
      '</div>');
      onb.querySelector("#onbDone").onclick = finish;
    }

    step0();
  };
})();