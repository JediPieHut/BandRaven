import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.FROM_EMAIL || "";
if (resend && !FROM) throw new Error("FROM_EMAIL env var is required when RESEND_API_KEY is set");
const APP_NAME = "BandRaven";

/** Escape untrusted text (artist/title/label come from external APIs) for safe HTML email. */
function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (m) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] as string
  ));
}

function appBaseUrl(): string {
  return process.env.PUBLIC_HOST ? `https://${process.env.PUBLIC_HOST}` : "http://localhost:3000";
}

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

export async function sendVerificationEmail(toEmail: string, verifyUrl: string): Promise<void> {
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — verify link for ${toEmail}: ${verifyUrl}`);
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Confirm your email</title>
  <style>
    body { margin: 0; padding: 0; background: #0d0d0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .wrap { max-width: 480px; margin: 40px auto; padding: 0 24px; }
    .card { background: #18181b; border: 1px solid #27272a; border-radius: 16px; padding: 40px 36px; }
    .logo { display: flex; align-items: center; gap: 10px; margin-bottom: 32px; }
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
      <div class="logo"><div class="logo-word"><b>band</b><i>Raven</i></div></div>
      <h1>Confirm your email</h1>
      <p>Welcome to BandRaven. Click the button below to verify your email address and activate your account.</p>
      <a href="${verifyUrl}" class="btn">Verify email</a>
      <div class="url">${verifyUrl}</div>
      <p style="margin-top:24px;font-size:13px">If you didn't create a BandRaven account, you can ignore this email.</p>
    </div>
    <div class="footer">BandRaven · Every release, matched and on rotation.</div>
  </div>
</body>
</html>`;

  const text = `Welcome to BandRaven\n\nVerify your email address by visiting:\n${verifyUrl}\n\nIf you didn't sign up, ignore this email.`;

  const { error } = await resend.emails.send({
    from: FROM,
    to: toEmail,
    subject: "Confirm your BandRaven email",
    html,
    text,
  });

  if (error) throw new Error(`[email] Resend error: ${JSON.stringify(error)}`);
}

export interface DigestRelease {
  artistName: string;
  title: string;
  releaseDate: string;
  releaseType: string;
  label?: string;
  coverUrl?: string;
  deepLinks?: Record<string, string>;
}

function fmtDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00Z" : ""));
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function bestLink(links?: Record<string, string>): { url: string; label: string } | null {
  if (!links) return null;
  if (links.bandcamp) return { url: links.bandcamp, label: "Bandcamp" };
  if (links.apple_music) return { url: links.apple_music, label: "Apple Music" };
  if (links.discogs) return { url: links.discogs, label: "Discogs" };
  if (links.beatport) return { url: links.beatport, label: "Beatport" };
  return null;
}

/** Pure builder for the weekly digest email — returns subject + html + text. */
export function buildWeeklyDigestEmail(
  displayName: string,
  releases: DigestRelease[]
): { subject: string; html: string; text: string } {
  const base = appBaseUrl();
  const list = releases.slice(0, 30);

  const items = list.map((r) => {
    const link = bestLink(r.deepLinks);
    const titleHtml = link
      ? `<a href="${esc(link.url)}" style="color:#fff;text-decoration:none">${esc(r.title)}</a>`
      : esc(r.title);
    const cover = r.coverUrl
      ? `<img src="${esc(r.coverUrl)}" width="52" height="52" alt="" style="display:block;width:52px;height:52px;border-radius:8px;object-fit:cover;background:#27272a" />`
      : `<div style="width:52px;height:52px;border-radius:8px;background:linear-gradient(135deg,#312e81,#18181b)"></div>`;
    const metaParts = [
      r.label ? esc(r.label) : "",
      r.releaseType ? esc(r.releaseType) : "",
      fmtDate(r.releaseDate),
    ].filter(Boolean).join(" &middot; ");
    return `
      <tr>
        <td width="52" valign="top" style="padding:0 14px 16px 0">${cover}</td>
        <td valign="top" style="padding:0 0 16px 0;border-bottom:1px solid #1f1f23">
          <div style="color:#a1a1aa;font-size:12px;font-weight:500;letter-spacing:.01em">${esc(r.artistName)}</div>
          <div style="color:#fff;font-size:15px;font-weight:600;margin:1px 0 3px;letter-spacing:-0.01em">${titleHtml}</div>
          <div style="color:#71717a;font-size:12px">${metaParts}${link ? ` &middot; <a href="${esc(link.url)}" style="color:#818cf8;text-decoration:none">Listen on ${esc(link.label)} &rsaquo;</a>` : ""}</div>
        </td>
      </tr>`;
  }).join("");

  const count = releases.length;
  const heading = `${count} new release${count === 1 ? "" : "s"} this week`;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Your weekly release digest</title>
</head>
<body style="margin:0;padding:0;background:#0d0d0f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:40px 24px 56px">
    <div style="background:#141416;border:1px solid #27272a;border-radius:18px;padding:36px 32px">
      <div style="font-size:18px;font-weight:700;color:#fff;letter-spacing:-0.03em;margin-bottom:28px"><b>band</b><i style="color:#6366f1">Raven</i></div>
      <div style="font-size:11px;color:#52525b;text-transform:uppercase;letter-spacing:.14em;font-weight:600;margin-bottom:6px">Weekly digest</div>
      <h1 style="font-size:23px;font-weight:600;color:#fff;margin:0 0 6px;letter-spacing:-0.02em">${esc(heading)}</h1>
      <p style="font-size:14px;color:#a1a1aa;line-height:1.6;margin:0 0 28px">Hey ${esc(displayName || "there")}, here's what dropped from the artists and labels you follow.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
        <tbody>${items}</tbody>
      </table>
      ${count > list.length ? `<p style="font-size:12px;color:#52525b;margin:20px 0 0">+ ${count - list.length} more in the app.</p>` : ""}
      <a href="${base}/app.html" style="display:inline-block;background:#6366f1;color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 28px;border-radius:10px;margin-top:28px">Open BandRaven</a>
    </div>
    <div style="margin-top:20px;font-size:12px;color:#52525b;text-align:center;line-height:1.6">
      You're receiving this because you enabled the weekly digest.<br/>
      <a href="${base}/app.html" style="color:#52525b">Manage email preferences in Settings &rsaquo; Notifications</a>
    </div>
  </div>
</body>
</html>`;

  const text = `Your weekly BandRaven digest — ${heading}\n\n`
    + list.map((r) => {
        const link = bestLink(r.deepLinks);
        return `• ${r.artistName} — ${r.title}${r.label ? ` [${r.label}]` : ""} (${fmtDate(r.releaseDate)})${link ? `\n  ${link.url}` : ""}`;
      }).join("\n")
    + `\n\nManage your email preferences: ${base}/app.html`;

  return { subject: `${heading} — BandRaven`, html, text };
}

export async function sendWeeklyDigest(
  toEmail: string,
  displayName: string,
  releases: DigestRelease[]
): Promise<void> {
  if (!releases.length) return;
  if (!resend) {
    console.log(`[email] RESEND_API_KEY not set — skipping weekly digest for ${toEmail}`);
    return;
  }
  const { subject, html, text } = buildWeeklyDigestEmail(displayName, releases);
  const { error } = await resend.emails.send({ from: FROM, to: toEmail, subject, html, text });
  if (error) throw new Error(`[email] Resend error: ${JSON.stringify(error)}`);
}
