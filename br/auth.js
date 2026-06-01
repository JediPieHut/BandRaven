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

    function draw() {
      if (forgotMode) { drawForgot(); return; }
      a.innerHTML = `
        <div class="auth-inner">
          <div class="auth-logo">
            <div class="auth-mark">${BR.vinylSVG}</div>
            <div class="auth-word"><b>band</b><i>Raven</i></div>
            <div class="auth-tag">Every release, matched and <span class="serif" style="color:var(--accent)">on rotation.</span></div>
          </div>
          <div class="auth-card" id="authCard">
            <div class="auth-tabs">
              <button class="auth-tab ${mode === "login" ? "active" : ""}" data-m="login">Sign in</button>
              <button class="auth-tab ${mode === "register" ? "active" : ""}" data-m="register">Create account</button>
            </div>
            <form id="authForm" novalidate>
              <div class="field"><input type="email" id="afEmail" placeholder=" " autocomplete="email" /><label for="afEmail">Email</label></div>
              <div class="field"><input type="password" id="afPass" placeholder=" " autocomplete="current-password" /><label for="afPass">Password</label></div>
              ${mode === "register" ? `<div class="field"><input type="password" id="afConfirm" placeholder=" " /><label for="afConfirm">Confirm password</label></div><div class="field"><input type="text" id="afInvite" placeholder=" " autocomplete="off" /><label for="afInvite">Invite code</label></div>` : ""}
              <div class="auth-err" id="authErr"></div>
              <button type="submit" class="btn btn-primary btn-lg shimmer" style="width:100%">${mode === "login" ? "Sign in" : "Create account"}</button>
            </form>
            <div class="auth-foot">
              ${mode === "login"
                ? `New to BandRaven? <button class="link" data-m="register" style="color:var(--accent)">Create an account</button> &nbsp;·&nbsp; <button class="link" id="authForgot">Forgot password?</button>`
                : `Already have one? <button class="link" data-m="login" style="color:var(--accent)">Sign in</button>`}
            </div>
          </div>
        </div>`;
      $$("#authScreen [data-m]").forEach(b => b.onclick = () => { mode = b.dataset.m; draw(); });
      var forgotBtn = document.getElementById("authForgot");
      if (forgotBtn) forgotBtn.onclick = function() { forgotMode = true; draw(); };
      $("#authForm").onsubmit = submit;
    }

    function drawForgot() {
      a.innerHTML = `
        <div class="auth-inner">
          <div class="auth-logo">
            <div class="auth-mark">${BR.vinylSVG}</div>
            <div class="auth-word"><b>band</b><i>Raven</i></div>
          </div>
          <div class="auth-card" id="authCard">
            <div style="font-size:15px;font-weight:600;margin-bottom:4px">Reset password</div>
            <p style="font-size:13px;color:var(--text-3);margin-bottom:16px">Enter your email and we'll send a reset link.</p>
            <form id="forgotForm" novalidate>
              <div class="field"><input type="email" id="afForgotEmail" placeholder=" " autocomplete="email" /><label for="afForgotEmail">Email</label></div>
              <div class="auth-err" id="forgotErr"></div>
              <button type="submit" class="btn btn-primary btn-lg" style="width:100%">Send reset link</button>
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
            '<div style="text-align:center;padding:20px 0"><div style="font-size:22px;margin-bottom:12px">📬</div>' +
            '<div style="font-weight:600;margin-bottom:8px">Check with your admin</div>' +
            '<p style="font-size:13px;color:var(--text-3)">A reset link has been generated. Your admin will send it to you shortly.</p>' +
            '<button class="btn btn-sm" style="margin-top:16px" id="resetDone">Back to sign in</button></div>';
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
          if (btn) { btn.disabled = false; btn.textContent = "Create account"; }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = "Create account"; } });
      } else {
        window.API.login(email, pass).then(function(res) {
          if (res.ok) { BR.state.user = res.data.user; BR.toast("Signed in", "", "ok"); BR.enterApp(); }
          else { showErr(err, res.data.error); }
          if (btn) { btn.disabled = false; btn.textContent = "Sign in"; }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = "Sign in"; } });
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
      <div class="auth-inner">
        <div class="auth-logo">
          <div class="auth-mark">${window.BR.vinylSVG}</div>
          <div class="auth-word"><b>band</b><i>Raven</i></div>
        </div>
        <div class="auth-card" id="authCard">
          <div style="font-size:15px;font-weight:600;margin-bottom:4px">Set new password</div>
          <form id="resetForm" novalidate>
            <div class="field"><input type="password" id="afNewPass" placeholder=" " autocomplete="new-password" /><label for="afNewPass">New password</label></div>
            <div class="field"><input type="password" id="afNewPass2" placeholder=" " /><label for="afNewPass2">Confirm password</label></div>
            <div class="auth-err" id="resetErr"></div>
            <button type="submit" class="btn btn-primary btn-lg" style="width:100%">Set password</button>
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
            '<div style="text-align:center;padding:20px 0"><div style="font-size:22px;margin-bottom:12px">✓</div>' +
            '<div style="font-weight:600;margin-bottom:8px">Password updated</div>' +
            '<button class="btn btn-primary" style="margin-top:12px" id="resetLogin">Sign in</button></div>';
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
