/**
 * Brevo transactional email.
 * Templates: email OTP, password reset code, welcome, password reset link.
 * Env is read at send time so dotenv can load after this module is imported.
 *
 * SECURITY: talks to Brevo's REST API with fetch instead of the @getbrevo/brevo SDK. The SDK pulled in
 * the deprecated "request" client and old form-data/qs/tough-cookie/uuid packages with published advisories.
 * Endpoint: POST https://api.brevo.com/v3/smtp/email (same JSON fields the SDK sent).
 */

import EmailLog from "../models/EmailLog.js";
import { getSetting, getSecret } from "../services/settings.js";
import { sendViaSmtp } from "../services/mailer.js";

const LOGO_URL = "https://myprofilelive.com/email-logo.jpg";
const SUPPORT_EMAIL = "info@myprofilelive.com";
const BREVO_TIMEOUT_MS = 15000;

function getApiKey() {
  /* A key saved in the control center wins over the environment one. */
  const apiKey = getSecret("email", "brevoApiKey") || process.env.BREVO_API_KEY;
  if (!apiKey) {
    throw new Error("Brevo is not configured (BREVO_API_KEY missing).");
  }
  return apiKey;
}

/* Only overridable for local tests (a fake server). Production always uses Brevo. */
function brevoEndpoint() {
  const base = process.env.NODE_ENV !== "production" && process.env.BREVO_API_BASE ? process.env.BREVO_API_BASE : "https://api.brevo.com";
  return `${base.replace(/\/$/, "")}/v3/smtp/email`;
}

function getSender() {
  const saved = getSetting("email").brevo || {};
  const email = saved.senderEmail || process.env.BREVO_SENDER_EMAIL;
  const name = saved.senderName || process.env.BREVO_SENDER_NAME || "My Profile Live";

  if (!email) {
    throw new Error("Brevo is not configured (BREVO_SENDER_EMAIL missing).");
  }

  return { email, name };
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function emailLayout({ preheader, title, bodyHtml, footerNote }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f7fb;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fb;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="height:6px;background:#1e3b8c;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td align="center" style="padding:28px 32px 18px;">
              <img src="${LOGO_URL}" width="240" height="172" alt="My Profile Live" style="display:block;width:240px;max-width:70%;height:auto;border:0;outline:none;text-decoration:none;" />
            </td>
          </tr>
          <tr>
            <td style="padding:4px 32px 0;font-family:Arial,Helvetica,sans-serif;">
              <h1 style="margin:0;font-size:22px;line-height:1.3;color:#0f172a;">${escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 32px 28px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#334155;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 32px 22px;background:#f8fafc;border-top:1px solid #e2e8f0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#64748b;">
              <strong style="color:#1e3b8c;">My Profile Live</strong><br />
              <a href="mailto:${SUPPORT_EMAIL}" style="color:#1e3b8c;text-decoration:none;">${SUPPORT_EMAIL}</a><br />
              ${footerNote || "This is a service message. Please do not reply to this email."}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function codeBlock(code) {
  return `<p style="margin:22px 0;text-align:center;">
    <span style="display:inline-block;background:#f8fafc;border:1px solid #dbe3ef;border-radius:12px;padding:14px 28px;font-size:30px;font-weight:700;letter-spacing:8px;color:#1e3b8c;">${escapeHtml(code)}</span>
  </p>`;
}

/**
 * Sends a branded HTML email through Brevo.
 * @param {{to: string, subject: string, html: string}} params
 */
function plainText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function sendViaBrevo({ to, subject, html, text, attachments, replyTo }) {
  const body = {
    sender: getSender(),
    to: [{ email: to }],
    subject,
    htmlContent: html,
    textContent: text || plainText(html),
  };
  if (replyTo) body.replyTo = { email: replyTo.email, ...(replyTo.name ? { name: replyTo.name } : {}) };
  if (attachments?.length) body.attachment = attachments.map((a) => ({ name: a.name, content: a.content }));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BREVO_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(brevoEndpoint(), {
      method: "POST",
      headers: { "api-key": getApiKey(), accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    console.error("[brevo] send failed:", { message: err.message });
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) {
    console.error("[brevo] send failed:", { status: response.status, code: data?.code, message: data?.message });
    const error = new Error(data?.message || `Brevo responded with ${response.status}`);
    error.statusCode = response.status;
    throw error;
  }
  return data;
}

/**
 * Sends one email through the provider chosen in the control center (Brevo or SMTP) and logs the result.
 * The log keeps only the recipient, subject and outcome, never the message itself.
 */
export async function sendEmail(options) {
  const provider = getSetting("email").provider === "smtp" ? "smtp" : "brevo";
  const started = Date.now();
  const entry = { to: String(options.to || "").slice(0, 200), subject: String(options.subject || "").slice(0, 200), provider, kind: options.kind || "system" };
  try {
    const result = provider === "smtp" ? await sendViaSmtp(options) : await sendViaBrevo(options);
    EmailLog.create({ ...entry, status: "sent", durationMs: Date.now() - started }).catch(() => {});
    return result;
  } catch (err) {
    EmailLog.create({ ...entry, status: "failed", error: String(err.message || err).slice(0, 300), durationMs: Date.now() - started }).catch(() => {});
    throw err;
  }
}

/* Templates edited in the control center. {{name}}, {{otp}} and {{resetUrl}} are replaced with safe text. */
export const TEMPLATE_KEYS = {
  emailOtp: { label: "Email verification code", vars: ["otp"] },
  passwordResetOtp: { label: "Password reset code", vars: ["otp"] },
  welcome: { label: "Welcome email", vars: ["name"] },
  passwordResetLink: { label: "Password reset link", vars: ["name", "resetUrl"] },
};

function customTemplate(key, vars) {
  const t = getSetting("email").templates?.[key];
  if (!t || t.enabled === false || (!t.subject && !t.body)) return null;
  const fill = (text, safe) => String(text || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => (name in vars ? (safe ? escapeHtml(vars[name]) : String(vars[name])) : ""));
  return { subject: fill(t.subject, false).replace(/[\r\n]+/g, " "), body: fill(t.body, true) };
}

export async function sendEmailOtp(to, otp) {
  const custom = customTemplate("emailOtp", { otp });
  if (custom) {
    return sendEmail({ to, kind: "emailOtp", subject: custom.subject || "Your My Profile Live verification code", html: emailLayout({ preheader: `Your verification code is ${otp}.`, title: "Verify your email", bodyHtml: custom.body }) });
  }
  return sendEmail({
    to,
    kind: "emailOtp",
    subject: "Your My Profile Live verification code",
    html: emailLayout({
      preheader: `Your verification code is ${otp}. It expires in 10 minutes.`,
      title: "Verify your email",
      bodyHtml: `
        <p style="margin:0 0 12px;">Use this code to confirm your email address on My Profile Live.</p>
        ${codeBlock(otp)}
        <p style="margin:0;font-size:13px;color:#64748b;">This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>
      `,
    }),
  });
}

export async function sendPasswordResetEmail(to, otp) {
  const custom = customTemplate("passwordResetOtp", { otp });
  if (custom) {
    return sendEmail({ to, kind: "passwordResetOtp", subject: custom.subject || "Reset your My Profile Live password", html: emailLayout({ preheader: `Your password reset code is ${otp}.`, title: "Reset your password", bodyHtml: custom.body }) });
  }
  return sendEmail({
    to,
    kind: "passwordResetOtp",
    subject: "Reset your My Profile Live password",
    html: emailLayout({
      preheader: `Your password reset code is ${otp}. It expires in 10 minutes.`,
      title: "Reset your password",
      bodyHtml: `
        <p style="margin:0 0 12px;">Use this code to set a new password for your My Profile Live account.</p>
        ${codeBlock(otp)}
        <p style="margin:0;font-size:13px;color:#64748b;">This code expires in 10 minutes. If you did not request a reset, you can ignore this email. Your password will stay the same.</p>
      `,
    }),
  });
}

export async function sendWelcomeEmail(to, name) {
  const safeName = escapeHtml(name || "there");
  const custom = customTemplate("welcome", { name: name || "there" });
  if (custom) {
    return sendEmail({ to, kind: "welcome", subject: custom.subject || "Welcome to My Profile Live", html: emailLayout({ preheader: "Your My Profile Live account is ready.", title: `Welcome, ${name || "there"}`, bodyHtml: custom.body }) });
  }
  return sendEmail({
    to,
    kind: "welcome",
    subject: "Welcome to My Profile Live",
    html: emailLayout({
      preheader: "Your My Profile Live account is ready.",
      title: `Welcome, ${name || "there"}`,
      bodyHtml: `
        <p style="margin:0 0 12px;">Hi ${safeName},</p>
        <p style="margin:0 0 12px;">Your account is ready. A complete profile helps the right company find you faster, and helps a company reach the right executive.</p>
        <p style="margin:0 0 12px;font-size:13px;color:#64748b;">Sign in to My Profile Live to finish your profile and choose a plan.</p>
        <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">You have agreed to the <a href="https://myprofilelive.com/privacy-policy" style="color:#64748b;text-decoration:underline;">Privacy Policy</a>.</p>
      `,
    }),
  });
}

export async function sendPasswordResetLink(to, name, resetUrl) {
  const safeName = escapeHtml(name || "there");
  const safeUrl = escapeHtml(resetUrl);
  const custom = customTemplate("passwordResetLink", { name: name || "there", resetUrl });
  if (custom) {
    return sendEmail({ to, kind: "passwordResetLink", subject: custom.subject || "Reset your My Profile Live password", html: emailLayout({ preheader: "Reset your My Profile Live password.", title: "Reset your password", bodyHtml: custom.body }) });
  }
  return sendEmail({
    to,
    kind: "passwordResetLink",
    subject: "Reset your My Profile Live password",
    html: emailLayout({
      preheader: "Reset your My Profile Live password. This link is valid for 30 minutes.",
      title: "Reset your password",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hi ${safeName},</p>
        <p style="margin:0 0 12px;">We received a request to reset your password. Use the button below to choose a new one. This link is valid for <strong>30 minutes</strong>.</p>
        <p style="margin:24px 0;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;background:#1e3b8c;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;">Reset password</a>
        </p>
        <p style="margin:0 0 12px;font-size:13px;color:#64748b;">If the button does not open, copy this link into your browser:<br />
          <a href="${safeUrl}" style="color:#1e3b8c;word-break:break-all;">${safeUrl}</a>
        </p>
        <p style="margin:0;font-size:13px;color:#64748b;">If you did not request this, you can ignore this email. Your password will not change.</p>
      `,
    }),
  });
}
