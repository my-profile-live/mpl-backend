import nodemailer from "nodemailer";
import { getSetting, getSecret } from "./settings.js";

/** Builds an SMTP transport from the saved settings (password decrypted only here, on the server). */
function transportFromSettings(override = null) {
  const saved = getSetting("email").smtp || {};
  const cfg = { ...saved, ...(override || {}) };
  const pass = override?.pass !== undefined && override.pass !== "" ? override.pass : getSecret("email", "smtpPass");
  if (!cfg.host) throw new Error("SMTP host is not set.");
  return {
    cfg,
    transport: nodemailer.createTransport({
      host: cfg.host,
      port: Number(cfg.port) || 587,
      secure: Boolean(cfg.secure), // true = implicit TLS (port 465); false = STARTTLS when the server offers it
      auth: cfg.user ? { user: cfg.user, pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    }),
  };
}

export function smtpFrom(override = null) {
  const cfg = { ...(getSetting("email").smtp || {}), ...(override || {}) };
  const email = cfg.fromEmail || cfg.user;
  if (!email) throw new Error("Set a sender email for SMTP.");
  return cfg.fromName ? { name: cfg.fromName, address: email } : email;
}

export async function sendViaSmtp({ to, subject, html, text, attachments, replyTo }) {
  const { transport } = transportFromSettings();
  try {
    return await transport.sendMail({
      from: smtpFrom(),
      to,
      subject,
      html,
      text,
      replyTo: replyTo?.email ? (replyTo.name ? { name: replyTo.name, address: replyTo.email } : replyTo.email) : undefined,
      attachments: (attachments || []).map((a) => ({ filename: a.name, content: a.content, encoding: "base64" })),
    });
  } finally {
    transport.close();
  }
}

/** Tries to connect and log in without sending anything. */
export async function verifySmtp(override = null) {
  const { transport } = transportFromSettings(override);
  const started = Date.now();
  try {
    await transport.verify();
    return { ok: true, ms: Date.now() - started };
  } finally {
    transport.close();
  }
}

export async function sendTestViaSmtp(to, override = null) {
  const { transport } = transportFromSettings(override);
  try {
    return await transport.sendMail({
      from: smtpFrom(override),
      to,
      subject: "SMTP test from the My Profile Live control center",
      text: "This is a test message. If you can read it, your SMTP settings work.",
    });
  } finally {
    transport.close();
  }
}
