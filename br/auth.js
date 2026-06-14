/* BandRaven — auth screen + onboarding wizard */
(function () {
  const BR = window.BR, IC = BR.IC, $ = BR.$, $$ = BR.$$;

  /* ══ AUTH ════════════════════════════════════ */
  BR.showAuth = function (opts) {
    opts = opts || {};
    BR.closeSheet();
    $("#appStage").classList.add("hidden");
    $("#onbScreen").classList.add("hidden");
    const a = $("#authScreen");
    a.classList.remove("hidden");
    let mode = opts.mode || "login";
    let forgotMode = false;
    let requires2FA = false;
    let pendingEmail = "";
    let pendingPass = "";

    function authButtonText() {
      if (mode === "login" && requires2FA) return "Verify & sign in";
      return mode === "login" ? "Sign in" : "Start free";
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
              <a href="#pricing">Pricing</a>
              <a href="#faq">FAQ</a>
            </nav>
            <div class="landing-nav-actions">
              <button class="btn btn-ghost" data-m="login" data-auth-jump>Sign in</button>
              <button class="btn btn-primary shimmer" data-m="register" data-auth-jump>Start free</button>
            </div>
          </header>

          <main id="top">
            <section class="landing-hero" aria-labelledby="landingHeroTitle">
              <div class="landing-hero-copy">
                <div class="eyebrow">A release radar for the artists and labels you actually follow</div>
                <h1 id="landingHeroTitle">Stop finding out about releases two months after they <span class="serif">dropped.</span></h1>
                <p class="landing-lede">I kept missing records from artists I love, so I built BandRaven to do the boring checking for me. It watches every artist and label on your list across Bandcamp, Apple Music, and Discogs, and puts every new release in one dated feed — with source links on every card so you can see exactly where a match came from. No recommendations, no ranking. Just what actually came out.</p>
                <div class="landing-hero-actions">
                  <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start following</button>
                  <a class="btn btn-lg" href="#preview">See how it works</a>
                </div>
                <div class="landing-proof">
                  <span><b>Artists + labels</b> on one watchlist</span>
                  <span><b>Source links</b> on every card</span>
                  <span><b>Bandcamp</b> · Apple Music · Discogs</span>
                </div>
              </div>

              <aside class="auth-panel" aria-label="${mode === "login" ? "Sign in" : "Create account"}">
                <div class="auth-panel-head">
                  <span class="chip ok"><span class="dot"></span>Free radar</span>
                  <p>Track a focused set of artists now. Upgrade only when your library outgrows the crate.</p>
                </div>
                <div class="auth-card" id="authCard">
                  <div class="auth-tabs">
                    <button class="auth-tab ${mode === "login" ? "active" : ""}" data-m="login">Sign in</button>
                    <button class="auth-tab ${mode === "register" ? "active" : ""}" data-m="register">Create account</button>
                  </div>
                  <form id="authForm" novalidate>
                    <div class="field"><input type="email" id="afEmail" placeholder=" " autocomplete="email" value="${mode === "login" && pendingEmail ? escAttr(pendingEmail) : ""}" ${mode === "login" && requires2FA ? "readonly" : ""} /><label for="afEmail">Email</label></div>
                    <div class="field"><input type="password" id="afPass" placeholder=" " autocomplete="${mode === "login" ? "current-password" : "new-password"}" value="${mode === "login" && pendingPass ? escAttr(pendingPass) : ""}" ${mode === "login" && requires2FA ? "readonly" : ""} /><label for="afPass">Password</label></div>
                    ${mode === "register" ? `<div class="field"><input type="password" id="afConfirm" placeholder=" " autocomplete="new-password" /><label for="afConfirm">Confirm password</label></div><p class="auth-hint">At least 8 characters.</p>` : ""}
                    ${mode === "login" && requires2FA ? `<div class="field"><input type="text" id="afCode" placeholder=" " autocomplete="one-time-code" inputmode="numeric" maxlength="6" /><label for="afCode">2FA code</label></div><p class="auth-hint">Enter the 6-digit code from your authenticator or passkey app.</p>` : ""}
                    <div class="auth-err" id="authErr"></div>
                    <button type="submit" class="btn btn-primary btn-lg shimmer auth-submit">${authButtonText()}</button>
                    ${mode === "login" ? `<button type="button" class="btn btn-ghost auth-passkey" style="margin-top:8px;width:100%;font-size:12px">Sign in with passkey instead</button>` : ""}
                  </form>
                  <div class="auth-foot">
                    ${mode === "login"
                      ? `New to BandRaven? <button class="link auth-link-strong" data-m="register" data-auth-jump>Create an account</button> <span class="auth-dot">·</span> <button class="link" id="authForgot">Forgot password?</button>`
                      : `No card required. Keep the artists that matter, leave the rest. <button class="link auth-link-strong" data-m="login" data-auth-jump>Sign in instead</button>`}
                  </div>
                </div>
              </aside>

              <figure class="landing-hero-art" aria-label="BandRaven release tracking concept">
                <img src="/br/assets/landing-hero-raven-dj-v3.png" alt="" />
              </figure>
            </section>

            <section class="landing-trust" aria-label="Product highlights">
              <div><strong>$6</strong><span>Pro when your library gets serious</span></div>
              <div><strong>Zero</strong><span>algorithmic gatekeeping, ever</span></div>
              <div><strong>3</strong><span>sources: Apple Music, Bandcamp, Discogs</span></div>
              <div><strong>Free</strong><span>to start, no card required</span></div>
            </section>

            <section class="landing-section landing-preview" id="preview" aria-labelledby="previewTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Product preview</div>
                  <h2 id="previewTitle">A release feed built for people who actually follow music.</h2>
                </div>
                <p>Month groups, source badges, cover art, label context, and upcoming dates stay readable at a glance. Open the app, see what dropped, decide what to act on.</p>
              </div>
              <div class="preview-shell">
                <img src="/br/assets/product-preview-releases.png" loading="lazy" alt="BandRaven release radar showing upcoming and recent releases grouped by month" />
              </div>
            </section>

            <section class="landing-section landing-benefits" aria-labelledby="benefitsTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Why it works</div>
                  <h2 id="benefitsTitle">Your artists. Every release. Nothing hidden.</h2>
                </div>
              </div>
              <div class="benefit-grid">
                <article>
                  <span class="benefit-icon">${IC.releases}</span>
                  <h3>Everything, unfiltered</h3>
                  <p>Every release from every artist and label you add. No algorithmic sorting, no promoted content, no invisible ranking deciding what you see.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.library}</span>
                  <h3>Your library, your choices</h3>
                  <p>Add the artists and labels you actually care about. BandRaven doesn&rsquo;t suggest who you should follow or weight results by popularity.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.search}</span>
                  <h3>All your sources in one place</h3>
                  <p>Apple Music, Bandcamp, and Discogs context collated into one clean feed. Stop checking five different places to know what came out.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.purchase}</span>
                  <h3>From radar to record bag</h3>
                  <p>Preview on Bandcamp or Apple Music, flag releases for your purchase list, and queue them for your next order. The Friday check, without the tab pile.</p>
                </article>
              </div>
            </section>

            <section class="landing-section landing-how" aria-labelledby="howTitle">
              <div class="signal-card">
                <img src="/br/assets/landing-signal-map-raven-v2.png" loading="lazy" alt="" />
              </div>
              <div>
                <div class="eyebrow">How it works</div>
                <h2 id="howTitle">Simple. You add artists, BandRaven watches them.</h2>
                <ol class="how-list">
                  <li><span>01</span><div><h3>Add the artists and labels you follow</h3><p>Seed the radar with the names you actually care about. No suggestions. No recommendations. Just the artists you chose.</p></div></li>
                  <li><span>02</span><div><h3>BandRaven checks for new releases</h3><p>Apple Music, Bandcamp, and Discogs are all checked. Every release surfaces, regardless of whether an algorithm thinks you should see it.</p></div></li>
                  <li><span>03</span><div><h3>See everything, decide what to act on</h3><p>A clean dated feed, grouped by month. Everything is there. Nothing is hidden. You decide what matters.</p></div></li>
                </ol>
              </div>
            </section>

            <section class="landing-section landing-pricing" id="pricing" aria-labelledby="pricingTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Pricing</div>
                  <h2 id="pricingTitle">Start free. Support the radar when it becomes part of your workflow.</h2>
                </div>
                <p>Track up to 10 artists and 2 labels free, with a 3-month window. Go Pro for an unlimited watchlist, the full 12-month lookback, auto-sync, and Apple Music playlist export — and to keep a one-person project running.</p>
              </div>
              <div class="pricing-grid">
                <article class="price-card">
                  <div class="price-kicker">Free</div>
                  <h3>$0</h3>
                  <p>For testing the radar with a tight circle of artists.</p>
                  <ul>
                    <li>10 artists and 2 labels</li>
                    <li>3-month release window</li>
                    <li>Weekly email digest</li>
                    <li>Purchase list (10 items)</li>
                  </ul>
                  <button class="btn btn-lg" data-m="register" data-auth-jump>Start free</button>
                </article>
                <article class="price-card featured">
                  <div class="price-kicker">Pro</div>
                  <h3>$6<span>/month</span></h3>
                  <p>For DJs, collectors, and label-followers who check for new music every week — and want the checking done for them.</p>
                  <ul>
                    <li>Unlimited artists and labels</li>
                    <li>12-month lookback and label deep-dives</li>
                    <li>Auto-sync on every visit</li>
                    <li>Apple Music playlist export</li>
                    <li>Unlimited purchase list</li>
                  </ul>
                  <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start free</button>
                  <p style="margin-top:10px;font-size:12px;color:var(--text-3)">or $60/year — two months free</p>
                </article>
              </div>
            </section>

            <section class="landing-section landing-faq" id="faq" aria-labelledby="faqTitle">
              <div>
                <div class="eyebrow">FAQ</div>
                <h2 id="faqTitle">Questions before you hand it your watchlist.</h2>
              </div>
              <div class="faq-list">
                <details open>
                  <summary>Who is BandRaven for?</summary>
                  <p>DJs, crate-diggers, collectors, and people who follow labels as closely as artists. If you&rsquo;ve ever found out about a release weeks after it dropped and wished you&rsquo;d known sooner, this is for you.</p>
                </details>
                <details>
                  <summary>Why not just use streaming app notifications?</summary>
                  <p>Streaming apps use algorithms to decide what to surface. Even if you follow an artist, their release might not reach you if it doesn&rsquo;t fit the platform&rsquo;s priorities that week. BandRaven shows you every release from every artist you add — the decision about what matters stays with you.</p>
                </details>
                <details>
                  <summary>What does the free tier include?</summary>
                  <p>A focused watchlist, a basic release feed, and basic notifications. Try the radar with a handful of artists and see whether it fits how you follow music before deciding whether to go Pro.</p>
                </details>
                <details>
                  <summary>What sources does BandRaven check?</summary>
                  <p>Apple Music for catalog matching and album embeds, Bandcamp for direct release links, and Discogs for catalog context. Connect Apple Music in Settings to get track previews and playlist sync.</p>
                </details>
              </div>
            </section>

            <section class="landing-final" aria-labelledby="finalTitle">
              <div class="eyebrow">Your artists. Your labels. Every week.</div>
              <h2 id="finalTitle">You chose the artists. The checking should be automatic.</h2>
              <p>Add your watchlist, run a sync, and see what you&rsquo;ve missed. Takes about two minutes.</p>
              <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start following</button>
            </section>
          </main>

          <footer class="landing-footer">
            <div class="landing-word"><b>band</b><i>Raven</i></div>
            <span>Music release tracking for people who&rsquo;d rather hear about things on their own terms.</span>
            <div class="landing-footer-legal">
              <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
              <span>&middot;</span>
              <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
              <span>&middot;</span>
              <a href="#" onclick="brOpenCookieSettings();return false;">Cookie settings</a>
              <span>&middot;</span>
              <span>New Zealand</span>
            </div>
          </footer>
        </div>`;
      $$("#authScreen [data-m]").forEach(b => b.onclick = () => {
        mode = b.dataset.m;
        requires2FA = false;
        pendingEmail = "";
        pendingPass = "";
        const shouldJump = b.hasAttribute("data-auth-jump");
        draw();
        if (shouldJump) {
          const card = document.getElementById("authCard");
          if (card) card.scrollIntoView({ block: "center", behavior: "smooth" });
          const email = document.getElementById("afEmail");
          if (email) setTimeout(function() { email.focus(); }, 180);
        }
      });
      var forgotBtn = document.getElementById("authForgot");
      if (forgotBtn) forgotBtn.onclick = function() { forgotMode = true; draw(); };
      $("#authForm").onsubmit = submit;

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
      var minLen = mode === "register" ? 8 : 1;
      if (!email.includes("@") || pass.length < minLen) {
        [fEmail, fPass].forEach(f => { f.classList.add("error", "flash"); setTimeout(() => f.classList.remove("flash"), 240); });
        err.textContent = mode === "register" ? "Password must be at least 8 characters" : "Wrong email or password"; err.classList.add("show");
        const card = $("#authCard"); card.classList.add("shake"); setTimeout(() => card.classList.remove("shake"), 440);
        return;
      }
      if (mode === "register") {
        var confirmVal = (document.getElementById("afConfirm") || {}).value || "";
        if (pass !== confirmVal) {
          err.textContent = "Passwords don't match"; err.classList.add("show");
          const card2 = $("#authCard"); card2.classList.add("shake"); setTimeout(() => card2.classList.remove("shake"), 440);
          return;
        }
      }
      err.classList.remove("show");
      if (btn) { btn.disabled = true; btn.textContent = "…"; }

      if (mode === "register") {
        var username = email.split("@")[0].replace(/[^a-z0-9]/gi, "").slice(0, 20).toLowerCase() || "user";
        window.API.register(email, username, pass, email.split("@")[0]).then(function(res) {
          if (res.ok) {
            BR.state.user = res.data.user; BR.toast("Welcome to BandRaven", "", "ok");
            // A successful register is always a brand-new account, so onboard
            // unconditionally. (Gating on the localStorage `onboarded` flag was
            // browser-scoped and would wrongly skip a new signup in a browser
            // where a previous account had already onboarded.) Existing users
            // reach the app via login and never hit this path.
            BR.showOnboarding();
          }
          else { showErr(err, res.data.error); }
          if (btn) { btn.disabled = false; btn.textContent = authButtonText(); }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = authButtonText(); } });
      } else {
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

  /* ══ ONBOARDING — 4-step first-run wizard (new signups only) ═══════════════
     Gated on the register path, so existing users (who log in) never see it.
     Every step is skippable. Reuses the existing add-artist search + ingest and
     the release sync/progress endpoints. */
  BR.showOnboarding = function () {
    var state = BR.state, esc = BR.esc, IC = BR.IC || {};
    var onb = document.getElementById("onbScreen");
    if (!onb) { BR.enterApp(); return; }
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("appStage").classList.add("hidden");
    onb.classList.remove("hidden");

    var SPINE = ["Follow", "Add artists", "Sync", "Done"];
    var added = [];          // artist names added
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
        '<p class="onb-sub">Search and add a few — we&rsquo;ll find their latest releases.</p>' +
        '<div class="search"><span>' + (IC.search || "") + '</span><input class="input" id="onbSearch" placeholder="Search artists…" autocomplete="off" /></div>' +
        '<div id="onbResults" class="seed-chips" style="margin-top:12px"></div>' +
        '<p class="onb-sub" style="margin-top:14px"><span id="onbCount">0</span> added</p>' +
        '<div class="onb-foot"><button class="btn btn-primary" id="onbNext1"' + (added.length ? "" : " disabled") + '>Continue &rarr;</button>' +
        '<button class="link onb-skip" id="onbSkip1">Skip for now</button></div>' +
      '</div>');
      var input = onb.querySelector("#onbSearch");
      var results = onb.querySelector("#onbResults");
      function refreshCount() {
        onb.querySelector("#onbCount").textContent = added.length;
        onb.querySelector("#onbNext1").disabled = added.length === 0;
      }
      function renderResults(list) {
        results.innerHTML = (list || []).slice(0, 8).map(function (a) {
          var on = added.indexOf(a.name) > -1;
          return '<button type="button" class="seed-chip' + (on ? " sel" : "") + '" data-name="' + esc(a.name) + '">' + esc(a.name) + '</button>';
        }).join("");
        results.querySelectorAll(".seed-chip").forEach(function (chip) {
          chip.onclick = function () {
            var name = chip.dataset.name;
            if (added.indexOf(name) > -1) return;
            added.push(name); chip.classList.add("sel"); refreshCount();
            if (window.API.ingestArtists) window.API.ingestArtists([name]).catch(function () {});
          };
        });
      }
      input.oninput = function () {
        clearTimeout(searchTimer);
        var q = input.value.trim();
        if (q.length < 2) { results.innerHTML = ""; return; }
        searchTimer = setTimeout(function () {
          if (window.API.searchArtists) window.API.searchArtists(q).then(function (res) { renderResults(res && res.results); }).catch(function () {});
        }, 300);
      };
      onb.querySelector("#onbNext1").onclick = step2;
      onb.querySelector("#onbSkip1").onclick = step2;
    }

    function step2() {
      clearTimeout(searchTimer); // cancel any pending step-1 search so it can't fire against a detached node
      shell(2, '<div class="onb-step">' +
        '<h2 class="onb-q">Finding <i>releases</i>…</h2>' +
        '<p class="onb-sub">Scanning Bandcamp, Apple Music and Discogs for your artists.</p>' +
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
      var startSync = window.API.syncArtists ? window.API.syncArtists().catch(function () { return null; }) : Promise.resolve();
      startSync.then(function () { return window.API.startReleaseSync ? window.API.startReleaseSync().catch(function () { return null; }) : null; });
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
