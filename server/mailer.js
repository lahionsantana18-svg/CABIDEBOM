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

function formatBRL(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 'R$ 0,00';
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export async function sendOrderCreatedEmail({
  to,
  fullName,
  orderCode,
  items = [],
  total = 0,
  shippingAmount = null,
  originalShippingAmount = null,
  shippingRuleLabel = null,
  shippingCarrier = null,
}) {
  if (!isMailerConfigured()) {
    return { sent: false, reason: 'smtp_not_configured' };
  }
  const recipient = String(to ?? '').trim();
  if (!recipient || !recipient.includes('@')) {
    return { sent: false, reason: 'missing_recipient' };
  }

  const firstName =
    String(fullName || 'cliente').trim().split(/\s+/)[0] || 'cliente';
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  const siteUrl = getBaseSiteUrl();
  const totalText = formatBRL(total);

  const safeItems = Array.isArray(items) ? items.slice(0, 25) : [];
  const itemsTextLines = safeItems.map((it) => {
    const qty = Math.max(1, Number(it?.qty || 1));
    const name = String(it?.productName || 'Produto').trim();
    const label = String(it?.label || '').trim();
    const lineTotal = formatBRL(Number(it?.price || 0) * qty);
    return `- ${qty}x ${name}${label ? ` (${label})` : ''} — ${lineTotal}`;
  });
  const itemsHtmlRows = safeItems
    .map((it) => {
      const qty = Math.max(1, Number(it?.qty || 1));
      const name = escapeHtml(String(it?.productName || 'Produto').trim());
      const label = escapeHtml(String(it?.label || '').trim());
      const lineTotal = escapeHtml(formatBRL(Number(it?.price || 0) * qty));
      return `<tr>
        <td style="padding:8px 0;border-bottom:1px solid rgba(20,20,19,.08);font-size:13.5px;color:#141413;">
          ${qty}x ${name}${label ? ` <span style="color:#62605a;">(${label})</span>` : ''}
        </td>
        <td style="padding:8px 0;border-bottom:1px solid rgba(20,20,19,.08);font-size:13.5px;color:#141413;text-align:right;white-space:nowrap;">
          ${lineTotal}
        </td>
      </tr>`;
    })
    .join('');

  const hasShippingLine =
    typeof shippingAmount === 'number' && Number.isFinite(shippingAmount) && shippingAmount >= 0;
  const hasOriginalShipping =
    hasShippingLine &&
    typeof originalShippingAmount === 'number' &&
    Number.isFinite(originalShippingAmount) &&
    originalShippingAmount > shippingAmount + 0.004;
  const cleanRuleLabel =
    typeof shippingRuleLabel === 'string' && shippingRuleLabel.trim()
      ? shippingRuleLabel.trim()
      : '';
  const cleanCarrier =
    typeof shippingCarrier === 'string' && shippingCarrier.trim()
      ? shippingCarrier.trim()
      : '';
  const shippingTextLine = hasShippingLine
    ? `Frete: ${shippingAmount === 0 ? 'Frete grátis' : formatBRL(shippingAmount)}${
        hasOriginalShipping ? ` (era ${formatBRL(originalShippingAmount)})` : ''
      }${cleanCarrier ? ` · ${cleanCarrier}` : ''}${
        cleanRuleLabel ? ` — ${cleanRuleLabel}` : ''
      }`
    : '';
  const shippingHtmlRow = hasShippingLine
    ? `<div style="margin:0 0 10px;font-size:13.5px;line-height:1.45;text-align:right;color:#141413;">
        <span style="color:#62605a;">Frete:</span>
        ${
          shippingAmount === 0
            ? `<strong style="color:#128c4b;">Frete grátis</strong>`
            : `<strong>${escapeHtml(formatBRL(shippingAmount))}</strong>`
        }${
          hasOriginalShipping
            ? ` <span style="color:#73706a;text-decoration:line-through;font-size:12px;">(era ${escapeHtml(
                formatBRL(originalShippingAmount)
              )})</span>`
            : ''
        }${
          cleanCarrier
            ? `<div style="font-size:11.5px;color:#73706a;">${escapeHtml(cleanCarrier)}</div>`
            : ''
        }${
          cleanRuleLabel
            ? `<div style="font-size:12px;color:#128c4b;">${escapeHtml(cleanRuleLabel)}</div>`
            : ''
        }
      </div>`
    : '';

  const safeName = escapeHtml(firstName);
  const safeCode = escapeHtml(cleanCode);
  const safeTotal = escapeHtml(totalText);
  const safeUrl = escapeHtml(siteUrl);

  const subject = `CABIDE BOM — Pedido #${cleanCode} recebido`;
  const text = [
    `Olá, ${firstName}!`,
    '',
    `Recebemos seu pedido na CABIDE BOM.`,
    `Número do pedido: #${cleanCode}`,
    '',
    ...(itemsTextLines.length > 0 ? ['Resumo dos itens:', ...itemsTextLines, ''] : []),
    ...(shippingTextLine ? [shippingTextLine] : []),
    `Total do pedido: ${totalText}`,
    '',
    'Para acompanhar o status da sua encomenda, acesse o site e abra a opção "Meus pedidos", informando este número do pedido e o e-mail usado na compra.',
    siteUrl,
    '',
    'Se você não realizou este pedido, ignore este e-mail com tranquilidade.',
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
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">Pedido recebido!</h1>
          <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6;color:#4a4843;">
            Olá, <strong>${safeName}</strong>! Guarde o número do seu pedido para acompanhar a entrega:
          </p>
          <div style="margin:0 0 20px;padding:14px 16px;background:#f6f5f2;border:1px solid rgba(20,20,19,.14);border-radius:8px;text-align:center;">
            <div style="font-size:12px;color:#62605a;margin-bottom:4px;">Número do pedido</div>
            <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:22px;font-weight:700;letter-spacing:0.04em;color:#141413;">
              #${safeCode}
            </div>
          </div>
          ${
            itemsHtmlRows
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 12px;">
                  ${itemsHtmlRows}
                </table>`
              : ''
          }
          ${shippingHtmlRow}
          <p style="margin:0 0 20px;font-size:14.5px;color:#141413;text-align:right;">
            <strong>Total: ${safeTotal}</strong>
          </p>
          <p style="margin:0 0 18px;font-size:13.5px;line-height:1.55;color:#4a4843;">
            Para acompanhar o status e o rastreio, abra <strong>Meus pedidos</strong> no site e informe o número <strong>#${safeCode}</strong> com este e-mail.
          </p>
          <p style="margin:0 0 20px;">
            <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#141413;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
              Acessar a loja
            </a>
          </p>
          <p style="margin:0;font-size:12.5px;line-height:1.5;color:#73706a;">
            Se você não realizou esta compra, pode ignorar este e-mail com tranquilidade.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const transporter = createTransport();
  await transporter.sendMail({
    from: getFromAddress(),
    to: recipient,
    subject,
    text,
    html,
  });

  return { sent: true };
}

export async function sendOrderLookupCodeEmail({
  to,
  fullName,
  orderCode,
  code,
  expiresInMinutes = 10,
}) {
  if (!isMailerConfigured()) {
    return { sent: false, reason: 'smtp_not_configured' };
  }
  const recipient = String(to ?? '').trim();
  if (!recipient || !recipient.includes('@')) {
    return { sent: false, reason: 'missing_recipient' };
  }

  const firstName =
    String(fullName || 'cliente').trim().split(/\s+/)[0] || 'cliente';
  const cleanOrderCode = String(orderCode || '').trim().toUpperCase();
  const cleanOtp = String(code || '').trim();

  const safeName = escapeHtml(firstName);
  const safeOrderCode = escapeHtml(cleanOrderCode);
  const safeOtp = escapeHtml(cleanOtp);

  const subject = `CABIDE BOM — Código para ver o pedido #${cleanOrderCode}`;
  const text = [
    `Olá, ${firstName}!`,
    '',
    `Alguém solicitou acesso aos detalhes do pedido #${cleanOrderCode} em "Meus pedidos".`,
    `Seu código de confirmação (válido por ${expiresInMinutes} minutos):`,
    cleanOtp,
    '',
    'Não compartilhe este código com ninguém.',
    'Se você não fez esta solicitação, ignore este e-mail com segurança.',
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
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">Código de confirmação</h1>
          <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6;color:#4a4843;">
            Olá, <strong>${safeName}</strong>! Use o código abaixo para consultar o pedido <strong>#${safeOrderCode}</strong> em <strong>Meus pedidos</strong>:
          </p>
          <div style="margin:0 0 18px;padding:16px;background:#f6f5f2;border:1px solid rgba(20,20,19,.14);border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:0.22em;color:#141413;">
            ${safeOtp}
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#62605a;">
            Este código vale por <strong>${expiresInMinutes} minutos</strong> e só pode ser usado uma vez. Não compartilhe com ninguém.
          </p>
          <p style="margin:0;font-size:12.5px;line-height:1.5;color:#73706a;">
            Se você não pediu para ver este pedido, ignore este e-mail com tranquilidade.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const transporter = createTransport();
  await transporter.sendMail({
    from: getFromAddress(),
    to: recipient,
    subject,
    text,
    html,
  });

  return { sent: true };
}

