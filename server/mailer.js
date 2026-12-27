import nodemailer from 'nodemailer';

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isMailerConfigured() {
  const host = String(process.env.SMTP_HOST ?? '').trim();
  const user = String(process.env.SMTP_USER ?? '').trim();
  const pass = String(process.env.SMTP_PASS ?? '');
  return Boolean(host && user && pass);
}

function getFromAddress() {
  const explicit = String(process.env.SMTP_FROM ?? '').trim();
  if (explicit) return explicit;
  const user = String(process.env.SMTP_USER ?? '').trim();
  return user ? `"CABIDE BOM" <${user}>` : 'CABIDE BOM <contato@cabidebom.com.br>';
}

function getBaseSiteUrl() {
  const raw = String(process.env.APP_URL ?? '').trim().replace(/\/+$/, '');
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to canonical domain
    }
  }
  return 'https://cabidebom.com.br';
}

function createTransport() {
  const host = String(process.env.SMTP_HOST ?? '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secureEnv = String(process.env.SMTP_SECURE ?? '').trim().toLowerCase();
  const secure = secureEnv ? secureEnv === 'true' : port === 465;
  const user = String(process.env.SMTP_USER ?? '').trim();
  const pass = String(process.env.SMTP_PASS ?? '');

  return nodemailer.createTransport({
    host,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

export async function sendPasswordResetEmail({ to, fullName, resetToken, expiresInMinutes = 30 }) {
  if (!isMailerConfigured()) {
    return { sent: false, reason: 'smtp_not_configured' };
  }

  const firstName = String(fullName || 'cliente').trim().split(/\s+/)[0] || 'cliente';
  const resetUrl = `${getBaseSiteUrl()}/?resetToken=${encodeURIComponent(resetToken)}`;

  const safeName = escapeHtml(firstName);
  const safeToken = escapeHtml(resetToken);
  const safeUrl = escapeHtml(resetUrl);

  const subject = 'CABIDE BOM — Código para redefinir sua senha';
  const text = [
    `Olá, ${firstName}!`,
    '',
    'Recebemos uma solicitação para redefinir a senha da sua conta na CABIDE BOM.',
    `Seu código de redefinição (válido por ${expiresInMinutes} minutos):`,
    resetToken,
    '',
    'Ou acesse diretamente pelo link abaixo:',
    resetUrl,
    '',
    'Se você não solicitou essa alteração, ignore este e-mail com tranquilidade. Sua senha atual permanece ativa.',
    '',
    'Atenciosamente,',
    'Equipe CABIDE BOM',
  ].join('\n');

  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background:#f6f5f2;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#141413;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid rgba(20,20,19,.12);border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px 16px;border-bottom:1px solid rgba(20,20,19,.08);">
          <strong style="font-size:18px;letter-spacing:-0.02em;">CABIDE BOM</strong>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;">
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">Redefinição de senha</h1>
          <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6;color:#4a4843;">
            Olá, <strong>${safeName}</strong>! Recebemos uma solicitação para criar uma nova senha na sua conta.
          </p>
          <p style="margin:0 0 8px;font-size:13px;color:#62605a;">
            Use o código abaixo (válido por ${expiresInMinutes} minutos):
          </p>
          <div style="margin:0 0 20px;padding:12px 14px;background:#f6f5f2;border:1px solid rgba(20,20,19,.14);border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;word-break:break-all;color:#141413;">
            ${safeToken}
          </div>
          <p style="margin:0 0 22px;">
            <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#141413;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
              Redefinir minha senha
            </a>
          </p>
          <p style="margin:0;font-size:12.5px;line-height:1.5;color:#73706a;">
            Se você não fez esta solicitação, pode ignorar este e-mail com segurança. Sua senha atual continuará funcionando.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const transporter = createTransport();
  await transporter.sendMail({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });

  return { sent: true };
}
