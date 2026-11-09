import { Injectable } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const BRAND = {
  name: 'Orbit',
  initial: 'O',
  color: '#4f46e5',
  company: 'Paarsiv Technologies',
};

interface LayoutOptions {
  preheader: string;
  heading: string;
  bodyHtml: string;
  cta?: { label: string; url: string };
  note?: string;
}

/** One responsive, table-based layout used for every Orbit email. */
function layout({ preheader, heading, bodyHtml, cta, note }: LayoutOptions): string {
  const button = cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 6px"><tr><td style="border-radius:8px;background:${BRAND.color}">
        <a href="${cta.url}" style="display:inline-block;padding:13px 26px;font:600 15px Arial,Helvetica,sans-serif;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(cta.label)}</a>
      </td></tr></table>
      <p style="margin:18px 0 0;font:400 12px/1.6 Arial,Helvetica,sans-serif;color:#6b7280">Button not working? Copy and paste this link into your browser:<br><a href="${cta.url}" style="color:${BRAND.color};word-break:break-all">${cta.url}</a></p>`
    : '';
  const noteHtml = note
    ? `<div style="margin-top:24px;padding-top:18px;border-top:1px solid #eceef3;font:400 13px/1.6 Arial,Helvetica,sans-serif;color:#6b7280">${note}</div>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f8">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f8"><tr><td align="center" style="padding:32px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    <tr><td style="padding:0 4px 16px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:34px;height:34px;border-radius:9px;background:${BRAND.color};color:#ffffff;text-align:center;font:700 17px/34px Arial,Helvetica,sans-serif">${BRAND.initial}</td>
        <td style="padding-left:10px;font:600 18px Arial,Helvetica,sans-serif;color:#111827">${BRAND.name}</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e6e8ef;border-radius:14px;padding:34px 30px">
      <h1 style="margin:0 0 14px;font:700 22px/1.3 Arial,Helvetica,sans-serif;color:#111827">${escapeHtml(heading)}</h1>
      <div style="font:400 15px/1.65 Arial,Helvetica,sans-serif;color:#374151">${bodyHtml}</div>
      ${button}
      ${noteHtml}
    </td></tr>
    <tr><td style="padding:20px 8px;text-align:center;font:400 12px/1.7 Arial,Helvetica,sans-serif;color:#9ca3af">
      Sent by ${BRAND.name} &middot; ${BRAND.company}<br>This is an automated message. Please do not reply.
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** Sends mail through the Postfix on this server (loopback only, DKIM-signed by OpenDKIM). */
@Injectable()
export class MailService {
  private readonly from = process.env.MAIL_FROM ?? `${BRAND.name} <noreply@mail.paarsiv.com>`;
  private readonly transport: Transporter = createTransport({
    host: process.env.SMTP_HOST ?? '127.0.0.1',
    port: Number(process.env.SMTP_PORT ?? 25),
    secure: false,
    ignoreTLS: true,
  });

  async sendPasswordReset(to: string, name: string, link: string): Promise<void> {
    const first = escapeHtml(name.split(' ')[0] || 'there');
    await this.transport.sendMail({
      from: this.from,
      to,
      subject: `Reset your ${BRAND.name} password`,
      text:
        `Hi ${name},\n\n` +
        `We received a request to reset the password for your ${BRAND.name} account. ` +
        `Open this link to choose a new password. It is valid for 1 hour:\n\n${link}\n\n` +
        `If you did not ask for this, you can ignore this email. Your password will not change.\n\n` +
        `${BRAND.name} - ${BRAND.company}\n`,
      html: layout({
        preheader: `Use this link within 1 hour to choose a new ${BRAND.name} password.`,
        heading: 'Reset your password',
        bodyHtml:
          `<p style="margin:0 0 12px">Hi ${first},</p>` +
          `<p style="margin:0">We received a request to reset the password for your ${BRAND.name} account. ` +
          `Click the button below to choose a new one. The link is valid for <strong>1 hour</strong>.</p>`,
        cta: { label: 'Reset password', url: link },
        note: `If you did not request this, you can safely ignore this email. Your password will not change.`,
      }),
    });
  }
}
