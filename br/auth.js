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

    function authButtonText() {
      return mode === "login" ? "Sign in" : "Start free";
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
              <button class="btn btn-ghost" data-m="login">Sign in</button>
              <button class="btn btn-primary shimmer" data-m="register" data-auth-jump>Start free</button>
            </div>
          </header>

          <main id="top">
            <section class="landing-hero" aria-labelledby="landingHeroTitle">
              <div class="landing-hero-copy">
                <div class="eyebrow">Release radar for DJs and collectors</div>
                <h1 id="landingHeroTitle">Never miss the records that actually <span class="serif">matter.</span></h1>
                <p class="landing-lede">BandRaven watches the artists and labels you care about, pulls new and upcoming releases into one clean feed, and keeps the signal louder than the noise.</p>
                <div class="landing-hero-actions">
                  <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start free</button>
                  <a class="btn btn-lg" href="#preview">See the radar</a>
                </div>
                <div class="landing-proof">
                  <span><b>Apple Music</b> release matching</span>
                  <span><b>Bandcamp</b> source checks</span>
                  <span><b>Discogs</b> catalog context</span>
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
                    <div class="field"><input type="email" id="afEmail" placeholder=" " autocomplete="email" /><label for="afEmail">Email</label></div>
                    <div class="field"><input type="password" id="afPass" placeholder=" " autocomplete="${mode === "login" ? "current-password" : "new-password"}" /><label for="afPass">Password</label></div>
                    ${mode === "register" ? `<div class="field"><input type="password" id="afConfirm" placeholder=" " autocomplete="new-password" /><label for="afConfirm">Confirm password</label></div><div class="field"><input type="text" id="afInvite" placeholder=" " autocomplete="off" /><label for="afInvite">Invite code</label></div>` : ""}
                    <div class="auth-err" id="authErr"></div>
                    <button type="submit" class="btn btn-primary btn-lg shimmer auth-submit">${authButtonText()}</button>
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
              <div><strong>196</strong><span>new releases surfaced in a real radar feed</span></div>
              <div><strong>1,327</strong><span>artists tracked from a collector library</span></div>
              <div><strong>$6</strong><span>Pro when your watchlist gets serious</span></div>
              <div><strong>One</strong><span>place to follow drops across services</span></div>
            </section>

            <section class="landing-section landing-preview" id="preview" aria-labelledby="previewTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Product preview</div>
                  <h2 id="previewTitle">A release feed built for people who dig.</h2>
                </div>
                <p>Month groups, source badges, cover art, label context, and upcoming dates stay readable at a glance. Open the app, scan the crate, move on.</p>
              </div>
              <div class="preview-shell">
                <img src="/br/assets/product-preview-releases.png" loading="lazy" alt="BandRaven release radar showing upcoming and recent releases grouped by month" />
              </div>
            </section>

            <section class="landing-section landing-benefits" aria-labelledby="benefitsTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Why it converts chaos into signal</div>
                  <h2 id="benefitsTitle">Follow the music, not the feed.</h2>
                </div>
              </div>
              <div class="benefit-grid">
                <article>
                  <span class="benefit-icon">${IC.releases}</span>
                  <h3>Track drops before they disappear</h3>
                  <p>Upcoming releases, fresh albums, EPs, and singles land in one radar instead of scattered tabs and half-remembered notes.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.library}</span>
                  <h3>Start from your real library</h3>
                  <p>Follow artists and labels you already collect, then let BandRaven keep watch as their catalogs move.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.search}</span>
                  <h3>Filter for the records worth hearing</h3>
                  <p>Source badges, label data, release dates, and clean grouping make it easy to skip noise and catch the right drop.</p>
                </article>
                <article>
                  <span class="benefit-icon">${IC.purchase}</span>
                  <h3>Turn discovery into action</h3>
                  <p>Send finds to a purchase list, prep listening queues, and keep your digging workflow moving without rebuilding context.</p>
                </article>
              </div>
            </section>

            <section class="landing-section landing-how" aria-labelledby="howTitle">
              <div class="signal-card">
                <img src="/br/assets/landing-signal-map-raven-v2.png" loading="lazy" alt="" />
              </div>
              <div>
                <div class="eyebrow">How it works</div>
                <h2 id="howTitle">A cleaner loop for obsessive listeners.</h2>
                <ol class="how-list">
                  <li><span>01</span><div><h3>Add artists and labels</h3><p>Seed the radar with the names you actually care about, from major artists to deep catalog staples.</p></div></li>
                  <li><span>02</span><div><h3>BandRaven checks release sources</h3><p>Apple Music, Bandcamp, Discogs, and Spotify context come together in one release-aware view.</p></div></li>
                  <li><span>03</span><div><h3>Act on the right drops</h3><p>Scan by month, source, label, or urgency, then save what belongs in your next listen or purchase run.</p></div></li>
                </ol>
              </div>
            </section>

            <section class="landing-section landing-pricing" id="pricing" aria-labelledby="pricingTitle">
              <div class="landing-section-head">
                <div>
                  <div class="eyebrow">Pricing</div>
                  <h2 id="pricingTitle">Start narrow. Go Pro when the radar earns it.</h2>
                </div>
                <p>No bloated plan grid. Free for a focused watchlist, $6/month when you want the full collector workflow.</p>
              </div>
              <div class="pricing-grid">
                <article class="price-card">
                  <div class="price-kicker">Free</div>
                  <h3>$0</h3>
                  <p>For testing the radar with a tight circle of artists.</p>
                  <ul>
                    <li>Limited tracked artists</li>
                    <li>Basic new release feed</li>
                    <li>Basic notifications</li>
                    <li>Clean artist and label library</li>
                  </ul>
                  <button class="btn btn-lg" data-m="register" data-auth-jump>Start free</button>
                </article>
                <article class="price-card featured">
                  <div class="price-kicker">Pro</div>
                  <h3>$6<span>/month</span></h3>
                  <p>For DJs, collectors, and serious fans tracking enough music to need a system.</p>
                  <ul>
                    <li>Expanded artist and label tracking</li>
                    <li>Upcoming release radar</li>
                    <li>Smarter filters and source context</li>
                    <li>Advanced organization and purchase workflow</li>
                  </ul>
                  <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start free</button>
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
                  <summary>Is BandRaven only for DJs?</summary>
                  <p>No. It is built for anyone who follows artists closely: DJs, collectors, label heads, radio people, writers, and fans who want fewer missed releases.</p>
                </details>
                <details>
                  <summary>What does the free tier include?</summary>
                  <p>A focused watchlist, a basic release feed, and basic notifications so you can prove the radar fits your digging habits.</p>
                </details>
                <details>
                  <summary>Why not just use streaming app alerts?</summary>
                  <p>Streaming alerts are fragmented and algorithmic. BandRaven starts with your chosen artists and labels, then organizes releases by date, source, and context.</p>
                </details>
                <details>
                  <summary>Can I replace the preview with real testimonials later?</summary>
                  <p>Yes. The stats, quote row, and product preview are intentionally modular so real quotes, screenshots, and launch metrics can drop in cleanly.</p>
                </details>
              </div>
            </section>

            <section class="landing-final" aria-labelledby="finalTitle">
              <div class="eyebrow">Signal over noise</div>
              <h2 id="finalTitle">Build the radar your release calendar is missing.</h2>
              <p>Start with the artists you care about. Let BandRaven watch the rest.</p>
              <button class="btn btn-primary btn-lg shimmer" data-m="register" data-auth-jump>Start free</button>
            </section>
          </main>

          <footer class="landing-footer">
            <div class="landing-word"><b>band</b><i>Raven</i></div>
            <span>Music release tracking for people with a real wantlist.</span>
          </footer>
        </div>`;
      $$("#authScreen [data-m]").forEach(b => b.onclick = () => {
        mode = b.dataset.m;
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
            '<div class="auth-simple-title">Check with your admin</div>' +
            '<p class="auth-simple-copy">A reset link has been generated. Your admin will send it to you shortly.</p>' +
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
      if (!email.includes("@") || pass.length < 4) {
        [fEmail, fPass].forEach(f => { f.classList.add("error", "flash"); setTimeout(() => f.classList.remove("flash"), 240); });
        err.textContent = "Wrong email or password"; err.classList.add("show");
        const card = $("#authCard"); card.classList.add("shake"); setTimeout(() => card.classList.remove("shake"), 440);
        return;
      }
      err.classList.remove("show");
      if (btn) { btn.disabled = true; btn.textContent = "…"; }

      if (mode === "register") {
        var username = email.split("@")[0].replace(/[^a-z0-9]/gi, "").slice(0, 20).toLowerCase() || "user";
        var inviteEl = document.querySelector("#afInvite");
        var inviteCode = inviteEl ? inviteEl.value.trim() : "";
        window.API.register(email, username, pass, email.split("@")[0], inviteCode).then(function(res) {
          if (res.ok) { BR.state.user = res.data.user; BR.toast("Welcome to BandRaven", "", "ok"); BR.enterApp(); }
          else { showErr(err, res.data.error); }
          if (btn) { btn.disabled = false; btn.textContent = authButtonText(); }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = authButtonText(); } });
      } else {
        window.API.login(email, pass).then(function(res) {
          if (res.ok) { BR.state.user = res.data.user; BR.toast("Signed in", "", "ok"); BR.enterApp(); }
          else { showErr(err, res.data.error); }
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

  /* ══ ONBOARDING — blank slate, go straight in ═ */
  BR.showOnboarding = function () {
    // New users skip onboarding and go straight into the app — blank slate.
    BR.enterApp();
  };
})();
