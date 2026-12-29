// Sends account email through Resend's HTTP API (or a compatible endpoint).
// Set RESEND_API_KEY and EMAIL_FROM to turn on password reset emails.
// EMAIL_API_URL is optional and only needed for a compatible relay.
const DEFAULT_EMAIL_API_URL = 'https://api.resend.com/emails';

export function emailConfigured() {
  return Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.EMAIL_FROM || '').trim());
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    if (char === '&') return '&amp;';
    if (char === '<') return '&lt;';
    if (char === '>') return '&gt;';
    if (char === '"') return '&quot;';
    return '&#39;';
  });
}

export async function sendPasswordResetEmail({ to, displayName, resetUrl, expiresMinutes }) {
  if (!emailConfigured()) throw new Error('Email is not configured.');
  const apiUrl = (process.env.EMAIL_API_URL || '').trim() || DEFAULT_EMAIL_API_URL;
  const name = displayName || 'there';
  const subject = 'Reset your Hanging Out password';
  const text = [
    `Hi ${name},`,
    '',
    'Use this link to choose a new password for your Hanging Out account:',
    resetUrl,
    '',
    `The link works once and expires in ${expiresMinutes} minutes.`,
    'If you did not ask for this, you can ignore this email. Your password stays the same.',
    '',
    'Hanging Out',
  ].join('\n');
  const html =
    `<p>Hi ${escapeHtml(name)},</p>` +
    '<p>Use this link to choose a new password for your Hanging Out account:</p>' +
    `<p><a href="${escapeHtml(resetUrl)}">Reset your password</a></p>` +
    `<p>The link works once and expires in ${expiresMinutes} minutes. ` +
    'If you did not ask for this, you can ignore this email. Your password stays the same.</p>' +
    '<p>Hanging Out</p>';

  let response;
  try {
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${(process.env.RESEND_API_KEY || '').trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: (process.env.EMAIL_FROM || '').trim(),
        to: [to],
        subject,
        text,
        html,
      }),
    });
  } catch (error) {
    throw new Error(`Could not reach the email service: ${error.message}`);
  }
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 200);
    } catch {
      // No body to report.
    }
    throw new Error(`Email service answered ${response.status}${detail ? `: ${detail}` : ''}`);
  }
}
