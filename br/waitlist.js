/* BandRaven — launch waiting list, separate from accounts and demo state */
(function () {
  const publicPath = "/api/launch-waitlist";
  const ownerPath = "/admin/launch-waitlist";
  // When the consent below changes, update the version in the server route too.
  const consentVersion = "launch-email-v1";

  function renderLanding() {
    return `<form class="launch-waitlist" id="launchWaitlistForm" method="post" action="${publicPath}">
      <label for="launchWaitlistEmail">Email address</label>
      <div class="launch-waitlist-row">
        <input class="input" id="launchWaitlistEmail" type="email" autocomplete="email" maxlength="254" required aria-describedby="launchWaitlistConsent launchWaitlistStatus" />
        <button class="btn" type="submit">Add to waiting list</button>
      </div>
      <div hidden><label>Leave blank <input name="website" tabindex="-1" autocomplete="off" /></label></div>
      <p id="launchWaitlistConsent">By joining, you agree to one email when BandRaven launches. You can <a href="/privacy#launch-waitlist">withdraw anytime</a>. <a href="/privacy#launch-waitlist">Privacy</a></p>
      <p id="launchWaitlistStatus" role="status" aria-live="polite"></p>
    </form>`;
  }

  async function send(path, body, credentials) {
    const response = await fetch(path, {
      method: "POST", credentials, cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    return { response, data: await response.json() };
  }

  function bindLanding(root) {
    const form = root.querySelector("#launchWaitlistForm");
    if (!form) return;
    const input = form.querySelector("#launchWaitlistEmail");
    const button = form.querySelector("button");
    const status = form.querySelector("#launchWaitlistStatus");
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      status.textContent = "Adding your email…";
      button.disabled = input.readOnly = true;
      try {
        const { response, data } = await send(publicPath, { email: input.value, website: form.elements.website.value, consentVersion }, "omit");
        if (response.ok && data.ok === true) {
          form.reset();
          status.textContent = "Thanks. We’ll use this address for the launch email only.";
        } else if (data.code === "consent") {
          status.textContent = "Reload the page to see the current consent notice.";
        } else if (response.status === 400) {
          status.textContent = "Enter a valid email address.";
        } else if (response.status === 429) {
          status.textContent = "Too many requests. Wait a minute and try again.";
        } else {
          throw new Error("Unavailable");
        }
      } catch {
        status.textContent = "Could not add your email. Try again.";
      } finally {
        button.disabled = input.readOnly = false;
      }
    };
  }

  function renderOwner() {
    return `<section class="admin-users launch-waitlist-owner" aria-labelledby="launchWaitlistTitle">
      <div class="admin-section-head">
        <div><h2 id="launchWaitlistTitle">Launch waiting list</h2><p data-waitlist-count>Loading count…</p></div>
        <a class="btn btn-sm" href="${ownerPath}.csv" download>Download CSV</a>
      </div>
      <p>Use this list for the one-off launch email only. Keep exports private and delete them when you no longer need them.</p>
      <form method="post" action="${ownerPath}/remove">
        <label for="launchWaitlistRemove">Email to remove</label>
        <div class="launch-waitlist-row">
          <input class="input" id="launchWaitlistRemove" type="email" autocomplete="off" maxlength="254" required />
          <button type="submit" class="btn">Remove address</button>
        </div>
        <p data-waitlist-status role="status"></p>
      </form>
    </section>`;
  }

  function bindOwner(root) {
    const panel = root.querySelector(".launch-waitlist-owner");
    if (!panel) return;
    const count = panel.querySelector("[data-waitlist-count]");
    const status = panel.querySelector("[data-waitlist-status]");
    const form = panel.querySelector("form");
    const input = form.querySelector("input");
    const button = form.querySelector("button");

    function updateCount() {
      return fetch(ownerPath, { cache: "no-store", signal: AbortSignal.timeout(10000) }).then(async (r) => {
        const data = await r.json();
        if (!r.ok || !Number.isInteger(data.count)) throw new Error("Unavailable");
        count.textContent = `${data.count} ${data.count === 1 ? "address" : "addresses"}`;
      }).catch(() => { count.textContent = "Count unavailable"; });
    }

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (button.disabled || !window.confirm("Remove this address from the launch waiting list?")) return;
      button.disabled = input.readOnly = true;
      try {
        const { response, data } = await send(`${ownerPath}/remove`, { email: input.value }, "same-origin");
        if (response.status === 400) {
          status.textContent = "Enter a valid email address.";
        } else {
          if (!response.ok || typeof data.removed !== "boolean") throw new Error("Unavailable");
          input.value = "";
          status.textContent = data.removed ? "Address removed. Remove it from any exports too." : "Address not on the list.";
          await updateCount();
        }
      } catch {
        status.textContent = "Could not remove the address. Try again.";
      } finally {
        button.disabled = input.readOnly = false;
      }
    };
    void updateCount();
  }

  window.BR.launchWaitlist = { renderLanding, bindLanding, renderOwner, bindOwner };
})();
