import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.FROM_EMAIL || "";
if (resend && !FROM) throw new Error("FROM_EMAIL env var is required when RESEND_API_KEY is set");
const APP_NAME = "BandRaven";

export async function sendPasswordReset(toEmail: string, resetUrl: string): Promise<void> {
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — reset link for ${toEmail}: ${resetUrl}`);
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Reset your password</title>
  <style>
    body { margin: 0; padding: 0; background: #0d0d0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .wrap { max-width: 480px; margin: 40px auto; padding: 0 24px; }
    .card { background: #18181b; border: 1px solid #27272a; border-radius: 16px; padding: 40px 36px; }
    .logo { display: flex; align-items: center; gap: 10px; margin-bottom: 32px; }
    .logo-mark { width: 36px; height: 36px; }
    .logo-word { font-size: 18px; font-weight: 700; color: #fff; letter-spacing: -0.03em; }
    .logo-word i { color: #6366f1; font-style: italic; }
    h1 { font-size: 22px; font-weight: 600; color: #fff; margin: 0 0 8px; letter-spacing: -0.02em; }
    p { font-size: 14px; color: #a1a1aa; line-height: 1.6; margin: 0 0 24px; }
    .btn { display: inline-block; background: #ffffff; color: #18181b; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 10px; letter-spacing: -0.01em; }
    .url { margin-top: 24px; padding: 14px 16px; background: #0d0d0f; border: 1px solid #27272a; border-radius: 8px; font-size: 11px; font-family: monospace; color: #71717a; word-break: break-all; }
    .footer { margin-top: 24px; font-size: 12px; color: #52525b; text-align: center; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="logo">
        <svg class="logo-mark" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="36" height="36" rx="8" fill="#0d0d0f"/>
          <circle cx="18" cy="18" r="12" stroke="#6366f1" stroke-width="1.5"/>
          <circle cx="18" cy="18" r="8" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
          <circle cx="18" cy="18" r="2.5" fill="#6366f1"/>
          <circle cx="18" cy="18" r="1" fill="#0d0d0f"/>
          <line x1="25" y1="12" x2="25" y2="17" stroke="#6366f1" stroke-width="1.5" stroke-linecap="round"/>
          <line x1="27.5" y1="14" x2="27.5" y2="17" stroke="#6366f1" stroke-width="1.5" stroke-linecap="round"/>
          <line x1="22.5" y1="11" x2="22.5" y2="17" stroke="#6366f1" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        <div class="logo-word"><b>band</b><i>Raven</i></div>
      </div>

      <h1>Reset your password</h1>
      <p>Someone requested a password reset for your BandRaven account. Click the button below to choose a new password. This link expires in <strong style="color:#e4e4e7">1 hour</strong>.</p>

      <a href="${resetUrl}" class="btn">Reset password</a>

      <div class="url">${resetUrl}</div>

      <p style="margin-top:24px;font-size:13px">If you didn't request this, you can ignore this email — your password won't change.</p>
    </div>
    <div class="footer">${APP_NAME} · Every release, matched and on rotation.</div>
  </div>
</body>
</html>`;

  const text = `Reset your BandRaven password\n\nClick the link below to set a new password. It expires in 1 hour.\n\n${resetUrl}\n\nIf you didn't request this, ignore this email.`;

  const { error } = await resend.emails.send({
    from: FROM,
    to: toEmail,
    subject: "Reset your BandRaven password",
    html,
    text,
  });

  if (error) throw new Error(`[email] Resend error: ${JSON.stringify(error)}`);
}

export async function sendWeeklyDigest(
  toEmail: string,
  displayName: string,
  releases: Array<{ artistName: string; title: string; releaseDate: string; releaseType: string; deepLinks?: Record<string, string> }>
): Promise<void> {
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — skipping weekly digest for ${toEmail}`);
    return;
  }
  if (!releases.length) return;

  const rows = releases.slice(0, 20).map(r => {
    const link = (r.deepLinks?.bandcamp || r.deepLinks?.apple_music || r.deepLinks?.discogs || "");
    const title = link ? `<a href="${link}" style="color:#6366f1;text-decoration:none">${r.title}</a>` : r.title;
    return `<tr>
      <td style="padding:10px 0;border-bottom:1px solid #27272a;color:#e4e4e7;font-size:13px">${r.artistName}</td>
      <td style="padding:10px 0;border-bottom:1px solid #27272a;font-size:13px">${title}</td>
      <td style="padding:10px 0;border-bottom:1px solid #27272a;color:#71717a;font-size:12px;white-space:nowrap">${r.releaseDate || ""}</td>
    </tr>`;
  }).join("");

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Your weekly release digest</title>
  <style>
    body { margin: 0; padding: 0; background: #0d0d0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .wrap { max-width: 520px; margin: 40px auto; padding: 0 24px; }
    .card { background: #18181b; border: 1px solid #27272a; border-radius: 16px; padding: 40px 36px; }
    .logo { display: flex; align-items: center; gap: 10px; margin-bottom: 32px; }
    .logo-word { font-size: 18px; font-weight: 700; color: #fff; letter-spacing: -0.03em; }
    .logo-word i { color: #6366f1; font-style: italic; }
    h1 { font-size: 22px; font-weight: 600; color: #fff; margin: 0 0 8px; letter-spacing: -0.02em; }
    p { font-size: 14px; color: #a1a1aa; line-height: 1.6; margin: 0 0 20px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 11px; color: #52525b; text-transform: uppercase; letter-spacing: .06em; padding-bottom: 8px; border-bottom: 1px solid #3f3f46; }
    .btn { display: inline-block; background: #6366f1; color: #fff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 10px; margin-top: 28px; }
    .footer { margin-top: 24px; font-size: 12px; color: #52525b; text-align: center; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="logo"><div class="logo-word"><b>band</b><i>Raven</i></div></div>
      <h1>Your weekly digest</h1>
      <p>Hey ${displayName || "there"}, here's what dropped from your tracked artists this week.</p>
      <table>
        <thead><tr>
          <th>Artist</th><th>Release</th><th>Date</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <a href="${process.env.PUBLIC_HOST ? `https://${process.env.PUBLIC_HOST}` : "http://localhost:3000"}" class="btn">Open BandRaven</a>
    </div>
    <div class="footer">BandRaven · <a href="${process.env.PUBLIC_HOST ? `https://${process.env.PUBLIC_HOST}` : "http://localhost:3000"}" style="color:#52525b">Manage preferences</a></div>
  </div>
</body>
</html>`;

  const text = `Your weekly BandRaven digest\n\n${releases.slice(0, 20).map(r => `${r.artistName} — ${r.title} (${r.releaseDate || ""})`).join("\n")}`;

  const { error } = await resend.emails.send({
    from: FROM,
    to: toEmail,
    subject: `Your weekly release digest — ${releases.length} new release${releases.length === 1 ? "" : "s"}`,
    html,
    text,
  });

  if (error) throw new Error(`[email] Resend error: ${JSON.stringify(error)}`);
}
