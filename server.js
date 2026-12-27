import 'dotenv/config';
import {
  Behavior,
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import express from 'express';
import helmet from 'helmet';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { db, getDatabaseMode, initDatabase } from './server/db.js';
import { isMailerConfigured, sendPasswordResetEmail } from './server/mailer.js';
import {
  ADMIN_SESSION_TTL_MS,
  RESET_TTL_MS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  cleanText,
  createEntityId,
  createOpaqueToken,
  escapeCsvCell,
  hashPassword,
  normalizeAndValidateCpf,
  normalizeEmail,
  normalizePhone,
  safeEqualStrings,
  sha256Hex,
  toPublicCustomer,
  validateAddressInput,
  verifyPassword,
} from './server/auth.js';

const VALID_PIX_KEY_TYPES = new Set(['cpf', 'cnpj', 'email', 'phone', 'evp']);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, 'dist');
const indexHtmlPath = path.resolve(distDir, 'index.html');
const port = Number(process.env.PORT) || 3000;
const lifecycle = process.env.npm_lifecycle_event ?? '';
const isCloudRunEnv = Boolean(process.env.K_SERVICE);

// Auto-detect production mode safely for both AI Studio (npm run dev) and Hostinger (npm start)
const isProd =
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' &&
    lifecycle !== 'dev' &&
    fs.existsSync(indexHtmlPath));

// Shared server-side client for Interactions API (text chat & web search grounding)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated module-scope Gemini Live client (Live API requires v1beta on SDK 3.x)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const searchWebTool = {
  name: 'searchWeb',
  description:
    'Pesquisa informações atualizadas na web pelo Google Search para responder qualquer pergunta que precise de dados recentes, notícias, clima, preços externos, comparações, dicas, fatos ou conhecimentos gerais.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          'Consulta clara e objetiva para buscar na web (em português quando fizer sentido).',
      },
    },
    required: ['query'],
  },
};

const STORE_SYSTEM_INSTRUCTION = `Você é a assistente inteligente da loja CABIDE BOM. Fale exclusivamente em português do Brasil, com tom simpático, acolhedor, natural e objetivo — como em uma conversa fluida de voz.

Suas capacidades:
- Você consegue responder QUALQUER pergunta do cliente: tanto dúvidas sobre os cabides da CABIDE BOM quanto assuntos gerais (moda, organização de guarda-roupa, cuidados com tecidos, medidas, notícias, clima, cálculos, curiosidades, tecnologia, receitas, viagens, ou qualquer outro tema).
- Sempre que a pergunta envolver informações atuais, notícias, clima, preços de mercado, fatos que você não tenha certeza absoluta ou qualquer assunto que se beneficie de verificação, pesquise na web antes de responder (no modo voz, chame automaticamente a ferramenta searchWeb).
- Responda sempre em 1 a 3 frases curtas e naturais (sem listar URLs em voz alta; as fontes aparecem na tela automaticamente).

Informações oficiais da CABIDE BOM (use exatamente estes dados para dúvidas sobre a loja):
1. Cabide de Veludo Preto:
   - Revestimento aveludado antiderrapante que impede roupas de seda, cetim e camisas de escorregarem.
   - Perfil ultrafino (aproximadamente 0,5 cm), economiza espaço no varão.
   - Gancho metálico cromado giratório 360° com ponta arredondada.
   - Cavas laterais para alças finas e barra inferior para calças.
   - Kits e preços:
     • Kit 10 unidades: R$ 49,90 (R$ 4,99/un)
     • Kit 20 unidades: R$ 89,90 (Oferta Relâmpago, mais escolhido)
     • Kit 50 unidades: R$ 189,90 (frete grátis)
     • Kit 100 unidades: R$ 349,90 (frete grátis)

2. Cabide de Madeira Natural:
   - Madeira maciça natural envernizada, corpo encorpado e firme.
   - Ideal para blazers, casacos, jaquetas e ternos sem deformar os ombros.
   - Gancho cromado giratório com ponta arredondada, cavas laterais e barra inferior firme para calças.
   - Kits e preços:
     • Kit 6 unidades: R$ 54,90 (R$ 9,15/un)
     • Kit 12 unidades: R$ 99,90 (Oferta Relâmpago, mais escolhido)
     • Kit 24 unidades: R$ 189,90 (frete grátis)
     • Kit 50 unidades: R$ 369,90 (frete grátis)

3. Frete e entrega:
   - Frete grátis para QUALQUER valor em todo o Brasil, sem pedido mínimo.
   - Envio imediato após confirmação do pagamento.
   - Após confirmar o recebimento da encomenda em "Meus pedidos", o cliente pode avaliar o produto comprado.

4. Pagamento:
   - Pix instantâneo direto para o CNPJ 66.336.797/0001-00 (QR Code e Copia e Cola gerados automaticamente na sacola).
   - Cartão de crédito ou boleto ficam disponíveis quando a loja ativa o link oficial de pagamento no checkout.

5. Garantia:
   - 30 dias de satisfação garantida (troca ou reembolso sem burocracia).
   - 90 dias contra defeitos de fabricação.`;

function sanitizeSafeWebUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.toString()
      : '';
  } catch {
    return '';
  }
}

function sanitizeHttpsUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function extractUrlCitations(interaction) {
  const seen = new Set();
  const sources = [];
  for (const step of interaction?.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              const safeUrl = sanitizeSafeWebUrl(ann.url);
              if (safeUrl && !seen.has(safeUrl)) {
                seen.add(safeUrl);
                sources.push({
                  url: safeUrl,
                  title: ann.title?.trim() || undefined,
                });
              }
            }
          }
        }
      }
    }
  }
  return sources.slice(0, 4);
}

async function runGroundedWebSearch(query) {
  const cleanQuery = String(query ?? '').trim().slice(0, 300);
  if (!cleanQuery) {
    return { result: 'Consulta vazia.', sources: [] };
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: cleanQuery,
    system_instruction:
      'Pesquise na web e responda de forma direta, precisa e concisa em português do Brasil (máximo de 3 frases curtas com os fatos principais).',
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const sources = extractUrlCitations(interaction);
  const answer =
    interaction.output_text?.trim() ||
    'Não encontrei informações confiáveis sobre esse assunto agora.';
  return { result: answer, sources };
}

function getAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGINS ?? '';
  return new Set(
    raw
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
}

function isAllowedWsOrigin(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (!origin) {
    // Real browsers always send Origin on WebSocket upgrades; block missing Origin in production
    return !isProd;
  }
  try {
    const parsed = new URL(origin);
    const normalized = parsed.origin;
    if (allowedOrigins.has(normalized)) return true;

    const hostHeader = String(
      req.headers['x-forwarded-host'] || req.headers.host || ''
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (hostHeader && parsed.host.toLowerCase() === hostHeader) return true;

    const h = parsed.hostname.toLowerCase();
    const isAiStudioPreviewHost =
      !isProd || isCloudRunEnv || hostHeader.endsWith('.run.app');
    if (
      isAiStudioPreviewHost &&
      (h === 'aistudio.google.com' ||
        h.endsWith('.google.com') ||
        h.endsWith('.googleusercontent.com') ||
        h.endsWith('.run.app'))
    ) {
      return true;
    }
    return !isProd && (h === 'localhost' || h === '127.0.0.1');
  } catch {
    return false;
  }
}

function buildPublicStoreConfig() {
  const rawType = String(process.env.STORE_PIX_KEY_TYPE ?? '')
    .trim()
    .toLowerCase();
  const pixKeyType = VALID_PIX_KEY_TYPES.has(rawType) ? rawType : 'cnpj';

  return {
    pixKeyType,
    pixKey: (String(process.env.STORE_PIX_KEY ?? '').trim() || '66.336.797/0001-00').slice(0, 120),
    merchantName: (String(process.env.STORE_MERCHANT_NAME ?? '').trim() || 'CABIDE BOM').slice(0, 25),
    merchantCity: (String(process.env.STORE_MERCHANT_CITY ?? '').trim() || 'SAO PAULO').slice(0, 15),
    whatsapp: String(process.env.STORE_WHATSAPP ?? '').trim().slice(0, 25),
    cardPaymentUrl: sanitizeHttpsUrl(process.env.STORE_CARD_PAYMENT_URL),
  };
}

function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, windowMs).unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(ip);

    if (!existing || existing.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > max) {
      res.setHeader(
        'Retry-After',
        String(Math.ceil((existing.resetAt - now) / 1000))
      );
      res.status(429).json({
        error: 'Muitas requisições. Tente novamente em instantes.',
      });
      return;
    }
    next();
  };
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function safeSendWs(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

const MAX_SESSIONS_PER_IP = 2;
const MAX_VOICE_SESSION_MS = 5 * 60 * 1000;
const MAX_SEARCHES_PER_SESSION = 12;
const MAX_TEXT_MESSAGES_PER_SESSION = 40;
const activeVoiceByIp = new Map();

// Melhor Envio OAuth2 helpers (strictly server-side tokens + browser-bound single-use CSRF state)
const MELHOR_ENVIO_CALLBACK_PATH = '/api/melhorenvio/callback';
const MELHOR_ENVIO_STATE_COOKIE = 'melhorenvio_oauth_nonce';
const MELHOR_ENVIO_SESSION_COOKIE = 'melhorenvio_session';
const MELHOR_ENVIO_STATE_TTL_MS = 10 * 60 * 1000;
const MELHOR_ENVIO_MAX_STATES = 500;
const MELHOR_ENVIO_MAX_SESSIONS = 100;
const MELHOR_ENVIO_DEFAULT_REDIRECT_URI =
  'https://cabidebom.com.br/api/melhorenvio/callback';
const MELHOR_ENVIO_DEFAULT_SCOPES =
  'shipping-calculate cart-read cart-write shipping-checkout shipping-generate shipping-print shipping-tracking';

const globalOAuthStore = globalThis;
const mePendingStates = (globalOAuthStore.__melhorEnvioPendingStates ??=
  new Map());
const meSessions = (globalOAuthStore.__melhorEnvioSessions ??= new Map());

function isMelhorEnvioSandbox() {
  return String(process.env.MELHOR_ENVIO_SANDBOX ?? '')
    .trim()
    .toLowerCase() === 'true';
}

function getMelhorEnvioBaseUrl() {
  return isMelhorEnvioSandbox()
    ? 'https://sandbox.melhorenvio.com.br'
    : 'https://www.melhorenvio.com.br';
}

function getMelhorEnvioRedirectUri() {
  const explicit = String(process.env.MELHOR_ENVIO_REDIRECT_URI ?? '').trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      const isSafeLocal =
        !isProd &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (parsed.protocol === 'https:' || isSafeLocal) {
        return parsed.toString();
      }
    } catch {
      // Fall through to APP_URL / canonical default
    }
  }
  const appUrl = String(process.env.APP_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol === 'https:' || !isProd) {
        return `${parsed.origin}${MELHOR_ENVIO_CALLBACK_PATH}`;
      }
    } catch {
      // Fall through to canonical default
    }
  }
  return MELHOR_ENVIO_DEFAULT_REDIRECT_URI;
}

function getMelhorEnvioExpectedOrigin() {
  try {
    return new URL(getMelhorEnvioRedirectUri()).origin;
  } catch {
    return 'https://cabidebom.com.br';
  }
}

function getMelhorEnvioUserAgent() {
  const raw = String(process.env.MELHOR_ENVIO_USER_AGENT ?? '').trim();
  return raw ? raw.slice(0, 120) : 'CABIDE BOM (contato@cabidebom.com.br)';
}

function isAllowedMutationOrigin(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return false;
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  const normalized = parsedOrigin.origin;
  if (allowedOrigins.has(normalized)) return true;
  if (normalized === getMelhorEnvioExpectedOrigin()) return true;

  const appUrlRaw = String(process.env.APP_URL ?? '').trim();
  if (appUrlRaw) {
    try {
      if (normalized === new URL(appUrlRaw).origin) return true;
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const hostHeader = String(
    req.headers['x-forwarded-host'] || req.headers.host || ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (hostHeader && parsedOrigin.host.toLowerCase() === hostHeader) {
    return true;
  }
  return false;
}

function normalizeCep(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length === 8 ? digits : '';
}

function normalizePhoneDigits(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 13 ? digits : '';
}

function normalizeDocumentDigits(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length === 11 || digits.length === 14 ? digits : '';
}

function isValidOrderUuid(raw) {
  return typeof raw === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(raw.trim());
}

function extractMelhorEnvioError(payload, fallback) {
  if (!payload || typeof payload !== 'object') return fallback;
  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim().slice(0, 220);
  }
  if (typeof payload.error === 'string' && payload.error.trim()) {
    return payload.error.trim().slice(0, 220);
  }
  if (payload.errors && typeof payload.errors === 'object') {
    const firstKey = Object.keys(payload.errors)[0];
    const firstVal = firstKey ? payload.errors[firstKey] : null;
    if (Array.isArray(firstVal) && typeof firstVal[0] === 'string') {
      return `${firstKey}: ${firstVal[0]}`.slice(0, 220);
    }
    if (typeof firstVal === 'string') {
      return `${firstKey}: ${firstVal}`.slice(0, 220);
    }
  }
  return fallback;
}

async function callMelhorEnvioApi(session, apiPath, method = 'POST', body) {
  const baseUrl = session.sandbox
    ? 'https://sandbox.melhorenvio.com.br'
    : 'https://www.melhorenvio.com.br';
  const resp = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
      'User-Agent': getMelhorEnvioUserAgent(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await resp.json().catch(() => null);
  return { ok: resp.ok, status: resp.status, data };
}

function parseCookies(cookieHeader) {
  const result = Object.create(null);
  if (typeof cookieHeader !== 'string' || !cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function createMelhorEnvioOAuthState() {
  const now = Date.now();
  for (const [key, entry] of mePendingStates.entries()) {
    if (entry.expiresAt <= now) mePendingStates.delete(key);
  }
  while (mePendingStates.size >= MELHOR_ENVIO_MAX_STATES) {
    const oldestKey = mePendingStates.keys().next().value;
    if (!oldestKey) break;
    mePendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  mePendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + MELHOR_ENVIO_STATE_TTL_MS,
  });
  return { state, nonce };
}

function consumeMelhorEnvioOAuthState(incomingState, cookieNonce) {
  if (
    typeof incomingState !== 'string' ||
    typeof cookieNonce !== 'string' ||
    !incomingState ||
    !cookieNonce
  ) {
    return false;
  }
  const entry = mePendingStates.get(incomingState);
  if (!entry) return false;
  mePendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

function saveMelhorEnvioSession(sessionId, tokenPayload) {
  const now = Date.now();
  for (const [key, entry] of meSessions.entries()) {
    if (entry.expiresAt <= now) meSessions.delete(key);
  }
  while (meSessions.size >= MELHOR_ENVIO_MAX_SESSIONS) {
    const oldestKey = meSessions.keys().next().value;
    if (!oldestKey) break;
    meSessions.delete(oldestKey);
  }
  const expiresInSec = Number(tokenPayload.expires_in);
  const ttlMs =
    Number.isFinite(expiresInSec) && expiresInSec > 0
      ? Math.min(expiresInSec, 365 * 24 * 60 * 60) * 1000
      : 30 * 24 * 60 * 60 * 1000;

  meSessions.set(sessionId, {
    accessToken: tokenPayload.access_token,
    refreshToken:
      typeof tokenPayload.refresh_token === 'string'
        ? tokenPayload.refresh_token
        : null,
    tokenType:
      typeof tokenPayload.token_type === 'string'
        ? tokenPayload.token_type
        : 'Bearer',
    expiresAt: now + ttlMs,
    sandbox: isMelhorEnvioSandbox(),
  });
}

function getMelhorEnvioSession(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const entry = meSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    meSessions.delete(sessionId);
    return null;
  }
  return entry;
}

function renderMelhorEnvioCallbackHtml(success, message, scriptNonce) {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'melhorenvio' }
    : { type: 'OAUTH_AUTH_ERROR', provider: 'melhorenvio', error: message };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeText = String(message ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const heading = success
    ? 'Melhor Envio conectado'
    : 'Não foi possível concluir a autorização';

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CABIDE BOM — Melhor Envio</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#f6f5f2;color:#141413;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
    <main style="max-width:440px;width:100%;background:#fff;border:1px solid rgba(20,20,19,.12);border-radius:12px;padding:28px;box-sizing:border-box;">
      <h1 style="font-size:20px;margin:0 0 10px;">${heading}</h1>
      <p style="font-size:14.5px;line-height:1.5;color:#54524d;margin:0;">${safeText}</p>
    </main>
    <script nonce="${scriptNonce}">
      (function () {
        var msg = ${safeJson};
        if (window.opener && window.location.origin) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        }
      })();
    </script>
  </body>
</html>`;
}

const ORDER_CODE_RE = /^CB\d{4,6}$/;
const PRODUCT_NAMES = {
  veludo: 'Cabide de Veludo Preto',
  madeira: 'Cabide de Madeira Natural',
};

// Authoritative product & kit pricing catalog (prevents client-side price tampering)
const OFFICIAL_KIT_CATALOG = {
  veludo: {
    'veludo-10': { units: 10, price: 49.9, label: 'Kit 10 unidades' },
    'veludo-20': { units: 20, price: 89.9, label: 'Kit 20 unidades' },
    'veludo-50': { units: 50, price: 189.9, label: 'Kit 50 unidades' },
    'veludo-100': { units: 100, price: 349.9, label: 'Kit 100 unidades' },
  },
  madeira: {
    'madeira-6': { units: 6, price: 54.9, label: 'Kit 6 unidades' },
    'madeira-12': { units: 12, price: 99.9, label: 'Kit 12 unidades' },
    'madeira-24': { units: 24, price: 189.9, label: 'Kit 24 unidades' },
    'madeira-50': { units: 50, price: 369.9, label: 'Kit 50 unidades' },
  },
};

function sanitizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeOrderCode(raw) {
  const code = String(raw ?? '')
    .trim()
    .replace(/^#/, '')
    .toUpperCase();
  return ORDER_CODE_RE.test(code) ? code : '';
}

function maskEmailForLog(email) {
  const str = String(email || '');
  const at = str.indexOf('@');
  if (at <= 1) return '***';
  return `${str.slice(0, 2)}***${str.slice(at)}`;
}

function auditAdminAction(action, req, detail = '') {
  const actor = req?.auth?.email ? maskEmailForLog(req.auth.email) : 'unknown';
  console.info(
    `[AUDIT] ${new Date().toISOString()} action=${action} actor=${actor}${detail ? ` detail=${detail}` : ''}`
  );
}

function createLoginAttemptTracker({ maxFailures = 8, windowMs = 10 * 60_000 } = {}) {
  const failures = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of failures.entries()) {
      if (v.resetAt <= now) failures.delete(k);
    }
  }, windowMs).unref();

  return {
    isBlocked(key) {
      const entry = failures.get(key);
      if (!entry) return false;
      if (entry.resetAt <= Date.now()) {
        failures.delete(key);
        return false;
      }
      return entry.count >= maxFailures;
    },
    recordFailure(key) {
      const now = Date.now();
      const entry = failures.get(key);
      if (!entry || entry.resetAt <= now) {
        failures.set(key, { count: 1, resetAt: now + windowMs });
        return;
      }
      entry.count += 1;
    },
    clear(key) {
      failures.delete(key);
    },
  };
}

function toPublicReview(review) {
  return {
    id: review.id,
    productId: review.productId,
    productName: PRODUCT_NAMES[review.productId] || review.productName,
    rating: review.rating,
    authorName: review.authorName,
    city: review.city,
    comment: review.comment,
    createdAt: review.createdAt,
    verified: true,
  };
}

function computeReviewStats(reviews) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  const byProduct = {
    veludo: { count: 0, sum: 0, average: 0 },
    madeira: { count: 0, sum: 0, average: 0 },
  };

  for (const r of reviews) {
    const rating = Math.min(5, Math.max(1, Number(r.rating) || 0));
    if (rating < 1) continue;
    distribution[rating] += 1;
    sum += rating;
    if (r.productId === 'veludo' || r.productId === 'madeira') {
      byProduct[r.productId].count += 1;
      byProduct[r.productId].sum += rating;
    }
  }

  const count = reviews.length;
  const average = count > 0 ? Number((sum / count).toFixed(1)) : 0;

  return {
    count,
    average,
    distribution,
    byProduct: {
      veludo: {
        count: byProduct.veludo.count,
        average:
          byProduct.veludo.count > 0
            ? Number((byProduct.veludo.sum / byProduct.veludo.count).toFixed(1))
            : 0,
      },
      madeira: {
        count: byProduct.madeira.count,
        average:
          byProduct.madeira.count > 0
            ? Number((byProduct.madeira.sum / byProduct.madeira.count).toFixed(1))
            : 0,
      },
    },
  };
}

async function startServer() {
  // Never silently fall back to local JSON if MySQL is configured in production
  await initDatabase({ requireMysql: isProd && !isCloudRunEnv });
  const app = express();
  const allowedOrigins = getAllowedOrigins();
  const apiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const chatRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const writeRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const authRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const loginRateLimiter = createRateLimiter({ windowMs: 5 * 60_000, max: 20 });
  const loginAttempts = createLoginAttemptTracker({
    maxFailures: 8,
    windowMs: 10 * 60_000,
  });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with Hostinger production and AI Studio preview iframe
  app.use(
    helmet({
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hsts: isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
      contentSecurityPolicy: isProd
        ? {
            useDefaults: false,
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", 'https://www.googletagmanager.com'],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://www.google-analytics.com',
                'https://*.google-analytics.com',
                'https://*.googletagmanager.com',
              ],
              mediaSrc: ["'self'", 'blob:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: [
                "'self'",
                'ws:',
                'wss:',
                'https://www.google-analytics.com',
                'https://*.google-analytics.com',
                'https://*.analytics.google.com',
                'https://*.googletagmanager.com',
              ],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              frameAncestors: isCloudRunEnv
                ? [
                    "'self'",
                    'https://aistudio.google.com',
                    'https://*.google.com',
                    'https://*.googleusercontent.com',
                  ]
                : ["'self'"],
            },
          }
        : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  // Allow microphone for same-origin voice assistant; keep camera/geo/payment restricted
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(self), geolocation=(), payment=()'
    );
    next();
  });

  // Strict CORS allowlist for API routes (never wildcard)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(normalized)) {
        res.setHeader('Access-Control-Allow-Origin', normalized);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      } else if (req.method === 'OPTIONS') {
        res.status(403).end();
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', apiRateLimiter);
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/config/public', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildPublicStoreConfig());
  });

  app.get('/api/voice/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  // Server-side text Q&A route powered by Gemini Interactions API + Google Search grounding
  app.post('/api/chat', chatRateLimiter, async (req, res) => {
    if (!process.env.GEMINI_API_KEY?.trim()) {
      res.status(503).json({
        error:
          'O atendimento por IA não está ativado neste servidor. Configure GEMINI_API_KEY.',
      });
      return;
    }

    const rawMessage = req.body?.message;
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
    if (!message || message.length > 500) {
      res.status(400).json({
        error: 'Envie uma pergunta válida com até 500 caracteres.',
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: message,
        system_instruction: STORE_SYSTEM_INSTRUCTION,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const sources = extractUrlCitations(interaction);
      res.json({
        reply:
          interaction.output_text?.trim() ||
          'Desculpe, não consegui gerar uma resposta agora.',
        sources,
      });
    } catch (err) {
      console.error('Gemini /api/chat error:', err?.message || err);
      res.status(502).json({
        error: 'Não foi possível consultar a IA agora. Tente novamente em instantes.',
      });
    }
  });

  // Session auth helpers (Bearer token in memory takes priority; HttpOnly cookie enables safe reload)
  // Use SameSite=Lax on same-origin Hostinger production; None+Partitioned only inside AI Studio iframe
  const useCrossSiteCookie = isProd && isCloudRunEnv;
  const sessionCookieBase = {
    httpOnly: true,
    secure: isProd,
    sameSite: useCrossSiteCookie ? 'none' : 'lax',
    path: '/',
    ...(useCrossSiteCookie ? { partitioned: true } : {}),
  };

  function extractRequestToken(req) {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token.length >= 32) return { token, viaCookie: false };
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.length >= 32) {
      return { token: cookieToken, viaCookie: true };
    }
    return { token: '', viaCookie: false };
  }

  async function resolveSession(req) {
    const { token, viaCookie } = extractRequestToken(req);
    if (!token) return null;
    const session = await db.findSession(sha256Hex(token));
    if (!session) return null;
    return { ...session, token, viaCookie };
  }

  function isSafeCookieMutation(req, session) {
    if (!session?.viaCookie) return true;
    // Enforce Origin check when authenticating mutations via cookie (CSRF defense)
    return isAllowedMutationOrigin(req, allowedOrigins);
  }

  async function requireCustomer(req, res, next) {
    try {
      const session = await resolveSession(req);
      if (!session || session.role !== 'customer' || !session.userId) {
        res.status(401).json({ error: 'Faça login na sua conta para continuar.' });
        return;
      }
      if (req.method !== 'GET' && !isSafeCookieMutation(req, session)) {
        res.status(403).json({ error: 'Origem não autorizada.' });
        return;
      }
      req.auth = session;
      next();
    } catch (err) {
      console.error('Auth customer error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao validar sessão.' });
    }
  }

  async function requireAdmin(req, res, next) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        res.status(401).json({ error: 'Acesso restrito. Faça login como administrador.' });
        return;
      }
      if (session.role !== 'admin') {
        res.status(403).json({ error: 'Permissão exclusiva de administrador.' });
        return;
      }
      if (req.method !== 'GET' && !isSafeCookieMutation(req, session)) {
        res.status(403).json({ error: 'Origem não autorizada.' });
        return;
      }
      req.auth = session;
      next();
    } catch (err) {
      console.error('Auth admin error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao validar permissão administrativa.' });
    }
  }

  async function issueSession(res, { role, userId, email }) {
    const token = createOpaqueToken();
    const ttlMs = role === 'admin' ? ADMIN_SESSION_TTL_MS : SESSION_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    await db.createSession({
      tokenHash: sha256Hex(token),
      role,
      userId: userId || null,
      email,
      expiresAt,
    });
    res.cookie(SESSION_COOKIE_NAME, token, {
      ...sessionCookieBase,
      maxAge: ttlMs,
    });
    return token;
  }

  async function buildOrderSummaryAsync(order) {
    const reviewedProductIds = await db.listReviewsByOrderCode(order.code);
    return {
      code: order.code,
      firstName: order.firstName,
      city: order.city,
      items: order.items,
      total: order.total,
      status: order.status || 'awaiting_payment',
      createdAt: order.createdAt,
      deliveryStatus: order.deliveryStatus,
      receivedAt: order.receivedAt ?? null,
      reviewedProductIds,
    };
  }

  // ---------------- Customer Authentication Routes ----------------
  app.get('/api/auth/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const session = await resolveSession(req);
      if (!session) {
        res.json({ role: null, dbMode: getDatabaseMode() });
        return;
      }
      if (session.role === 'admin') {
        res.json({
          role: 'admin',
          email: session.email,
          dbMode: getDatabaseMode(),
        });
        return;
      }
      const customer = await db.findCustomerById(session.userId);
      if (!customer) {
        await db.deleteSession(session.tokenHash);
        res.clearCookie(SESSION_COOKIE_NAME, sessionCookieBase);
        res.json({ role: null, dbMode: getDatabaseMode() });
        return;
      }
      const addresses = await db.listAddresses(customer.id);
      res.json({
        role: 'customer',
        user: toPublicCustomer(customer),
        addresses,
        dbMode: getDatabaseMode(),
      });
    } catch (err) {
      console.error('/api/auth/me error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível verificar a sessão.' });
    }
  });

  app.post('/api/auth/register', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const fullName = cleanText(req.body?.fullName, 120);
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const cpfCheck = normalizeAndValidateCpf(req.body?.cpf);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const lgpdConsent = Boolean(req.body?.lgpdConsent);

    if (fullName.length < 3) {
      res.status(400).json({ error: 'Informe seu nome completo.' });
      return;
    }
    if (!email) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Informe um telefone/WhatsApp válido com DDD.' });
      return;
    }
    if (!cpfCheck.valid) {
      res.status(400).json({ error: 'O CPF informado é inválido.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'A senha precisa ter entre 8 e 128 caracteres.' });
      return;
    }
    if (!lgpdConsent) {
      res.status(400).json({
        error: 'É necessário aceitar o uso dos dados conforme a LGPD para criar sua conta.',
      });
      return;
    }

    const addrValidation = validateAddressInput({
      ...req.body?.address,
      label: req.body?.address?.label || 'Principal',
      isDefault: true,
    });
    if (addrValidation.error) {
      res.status(400).json({ error: addrValidation.error });
      return;
    }

    try {
      const existing = await db.findCustomerByEmail(email);
      if (existing) {
        res.status(409).json({
          error: 'Já existe uma conta cadastrada com este e-mail.',
        });
        return;
      }

      const customerId = createEntityId('cus');
      const passwordHash = hashPassword(password);
      const addressId = createEntityId('addr');

      const created = await db.createCustomer(
        {
          id: customerId,
          fullName,
          email,
          phone,
          cpf: cpfCheck.value,
          passwordHash,
        },
        {
          id: addressId,
          ...addrValidation.value,
        }
      );

      const token = await issueSession(res, {
        role: 'customer',
        userId: customerId,
        email,
      });
      const addresses = await db.listAddresses(customerId);
      res.status(201).json({
        token,
        role: 'customer',
        user: toPublicCustomer(created),
        addresses,
      });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
        return;
      }
      console.error('Register error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível criar sua conta agora.' });
    }
  });

  app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Informe e-mail e senha.' });
      return;
    }

    const attemptKey = `customer:${email}`;
    if (loginAttempts.isBlocked(attemptKey)) {
      res.status(429).json({
        error: 'Muitas tentativas incorretas. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }

    try {
      const customer = await db.findCustomerByEmail(email);
      if (!customer || !verifyPassword(password, customer.passwordHash)) {
        loginAttempts.recordFailure(attemptKey);
        res.status(401).json({ error: 'E-mail ou senha incorretos.' });
        return;
      }
      loginAttempts.clear(attemptKey);
      const token = await issueSession(res, {
        role: 'customer',
        userId: customer.id,
        email: customer.email,
      });
      const addresses = await db.listAddresses(customer.id);
      res.json({
        token,
        role: 'customer',
        user: toPublicCustomer(customer),
        addresses,
      });
    } catch (err) {
      console.error('Login error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível entrar agora.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await resolveSession(req);
    if (session) {
      if (!isSafeCookieMutation(req, session)) {
        res.status(403).json({ error: 'Origem não autorizada.' });
        return;
      }
      await db.deleteSession(session.tokenHash);
      if (session.role === 'admin') {
        auditAdminAction('admin_logout', req);
      }
    }
    res.clearCookie(SESSION_COOKIE_NAME, sessionCookieBase);
    res.json({ ok: true });
  });

  app.post('/api/auth/forgot-password', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    const smtpActive = isMailerConfigured();
    const neutralMessage = smtpActive
      ? 'Se o e-mail estiver cadastrado, enviamos um código e um link de redefinição (válidos por 30 minutos).'
      : 'Se o e-mail estiver cadastrado, um código de redefinição foi gerado (válido por 30 minutos).';

    try {
      const customer = await db.findCustomerByEmail(email);
      if (!customer) {
        res.json({ message: neutralMessage });
        return;
      }
      const rawToken = createOpaqueToken();
      await db.createPasswordReset({
        tokenHash: sha256Hex(rawToken),
        customerId: customer.id,
        expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString(),
      });

      if (smtpActive) {
        try {
          await sendPasswordResetEmail({
            to: customer.email,
            fullName: customer.fullName,
            resetToken: rawToken,
            expiresInMinutes: 30,
          });
        } catch (mailErr) {
          console.error('SMTP reset email failed:', mailErr?.message || mailErr);
        }
        res.json({ message: neutralMessage });
        return;
      }

      // Only expose previewResetToken in non-production preview when SMTP is not yet configured
      if (!isProd) {
        res.json({ message: neutralMessage, previewResetToken: rawToken });
        return;
      }
      res.json({ message: neutralMessage });
    } catch (err) {
      console.error('Forgot password error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível iniciar a recuperação agora.' });
    }
  });

  app.post('/api/auth/reset-password', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (token.length < 32) {
      res.status(400).json({ error: 'Código de redefinição inválido.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({
        error: 'A nova senha precisa ter entre 8 e 128 caracteres.',
      });
      return;
    }

    try {
      const reset = await db.consumePasswordReset(sha256Hex(token));
      if (!reset) {
        res.status(400).json({
          error: 'Código de redefinição inválido, usado ou expirado.',
        });
        return;
      }
      await db.updateCustomer(reset.customerId, {
        passwordHash: hashPassword(newPassword),
      });
      await db.deleteCustomerSessions(reset.customerId);
      res.clearCookie(SESSION_COOKIE_NAME, sessionCookieBase);
      res.json({ ok: true, message: 'Senha atualizada com sucesso. Faça login novamente.' });
    } catch (err) {
      console.error('Reset password error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível redefinir a senha.' });
    }
  });

  // ---------------- Authenticated Customer Area Routes ----------------
  app.put('/api/customer/profile', requireCustomer, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const fullName = cleanText(req.body?.fullName, 120);
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const cpfCheck = normalizeAndValidateCpf(req.body?.cpf);

    if (fullName.length < 3) {
      res.status(400).json({ error: 'Informe seu nome completo.' });
      return;
    }
    if (!email) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Informe um telefone/WhatsApp válido.' });
      return;
    }
    if (!cpfCheck.valid) {
      res.status(400).json({ error: 'CPF inválido.' });
      return;
    }

    try {
      const existing = await db.findCustomerByEmail(email);
      if (existing && existing.id !== req.auth.userId) {
        res.status(409).json({ error: 'Este e-mail já está em uso por outra conta.' });
        return;
      }
      const updated = await db.updateCustomer(req.auth.userId, {
        fullName,
        email,
        phone,
        cpf: cpfCheck.value,
      });
      if (!updated) {
        res.status(404).json({ error: 'Conta não encontrada.' });
        return;
      }
      res.json({ user: toPublicCustomer(updated) });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Este e-mail já está em uso por outra conta.' });
        return;
      }
      console.error('Update profile error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao atualizar dados cadastrais.' });
    }
  });

  app.put('/api/customer/password', requireCustomer, authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'A nova senha deve ter entre 8 e 128 caracteres.' });
      return;
    }

    try {
      const customer = await db.findCustomerById(req.auth.userId);
      if (!customer || !verifyPassword(currentPassword, customer.passwordHash)) {
        res.status(401).json({ error: 'Senha atual incorreta.' });
        return;
      }
      await db.updateCustomer(customer.id, {
        passwordHash: hashPassword(newPassword),
      });
      // Invalidate all previous sessions and rotate token for this device
      await db.deleteCustomerSessions(customer.id);
      const nextToken = await issueSession(res, {
        role: 'customer',
        userId: customer.id,
        email: customer.email,
      });
      res.json({ ok: true, token: nextToken });
    } catch (err) {
      console.error('Change password error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível alterar sua senha.' });
    }
  });

  app.post('/api/customer/delete-account', requireCustomer, authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    try {
      const customer = await db.findCustomerById(req.auth.userId);
      if (!customer || !verifyPassword(password, customer.passwordHash)) {
        res.status(401).json({ error: 'Confirme sua senha atual para excluir a conta.' });
        return;
      }
      await db.anonymizeCustomer(customer.id);
      res.clearCookie(SESSION_COOKIE_NAME, sessionCookieBase);
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete account error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível encerrar sua conta agora.' });
    }
  });

  app.get('/api/customer/addresses', requireCustomer, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const addresses = await db.listAddresses(req.auth.userId);
      res.json({ addresses });
    } catch (err) {
      console.error('List addresses error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar endereços.' });
    }
  });

  app.post('/api/customer/addresses', requireCustomer, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const check = validateAddressInput(req.body);
    if (check.error) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const existing = await db.listAddresses(req.auth.userId);
      if (existing.length >= 10) {
        res.status(400).json({ error: 'Limite máximo de 10 endereços atingido.' });
        return;
      }
      const created = await db.createAddress({
        id: createEntityId('addr'),
        customerId: req.auth.userId,
        ...check.value,
        isDefault: existing.length === 0 ? true : check.value.isDefault,
      });
      const addresses = await db.listAddresses(req.auth.userId);
      res.status(201).json({ address: created, addresses });
    } catch (err) {
      console.error('Create address error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao salvar endereço.' });
    }
  });

  app.put('/api/customer/addresses/:id', requireCustomer, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const addressId = cleanText(req.params.id, 40);
    const check = validateAddressInput(req.body);
    if (check.error) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const updated = await db.updateAddress(
        req.auth.userId,
        addressId,
        check.value
      );
      if (!updated) {
        res.status(404).json({ error: 'Endereço não encontrado.' });
        return;
      }
      const addresses = await db.listAddresses(req.auth.userId);
      res.json({ address: updated, addresses });
    } catch (err) {
      console.error('Update address error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao atualizar endereço.' });
    }
  });

  app.delete('/api/customer/addresses/:id', requireCustomer, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const addressId = cleanText(req.params.id, 40);
    try {
      const deleted = await db.deleteAddress(req.auth.userId, addressId);
      if (!deleted) {
        res.status(404).json({ error: 'Endereço não encontrado.' });
        return;
      }
      const addresses = await db.listAddresses(req.auth.userId);
      res.json({ ok: true, addresses });
    } catch (err) {
      console.error('Delete address error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao remover endereço.' });
    }
  });

  app.get('/api/customer/orders', requireCustomer, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const list = await db.listOrdersByCustomer(req.auth.userId);
      const orders = await Promise.all(list.map(buildOrderSummaryAsync));
      res.json({ orders });
    } catch (err) {
      console.error('Customer orders error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar seus pedidos.' });
    }
  });

  // ---------------- Restricted Admin Panel Routes ----------------
  app.get('/api/admin/setup-status', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const envConfigured = Boolean(process.env.ADMIN_PASSWORD?.trim());
    const stored = await db.getAdminAccount();
    res.json({
      dbMode: getDatabaseMode(),
      envConfigured,
      smtpConfigured: isMailerConfigured(),
      needsBootstrap: !envConfigured && !stored,
    });
  });

  // One-time first-run admin setup (permanently locked once claimed or when ADMIN_PASSWORD env var is set)
  app.post('/api/admin/bootstrap', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.ADMIN_PASSWORD?.trim()) {
      res.status(403).json({
        error: 'O acesso administrativo já está configurado nas variáveis de ambiente.',
      });
      return;
    }
    const existing = await db.getAdminAccount();
    if (existing) {
      res.status(403).json({
        error: 'A conta de administrador já foi configurada.',
      });
      return;
    }
    const email = normalizeEmail(req.body?.email || process.env.ADMIN_EMAIL);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email) {
      res.status(400).json({ error: 'Informe um e-mail de administrador válido.' });
      return;
    }
    if (password.length < 10 || password.length > 128) {
      res.status(400).json({
        error: 'A senha de administrador precisa ter pelo menos 10 caracteres.',
      });
      return;
    }

    try {
      const claimed = await db.claimAdminAccount({
        id: 'admin_primary',
        email,
        passwordHash: hashPassword(password),
      });
      if (!claimed) {
        res.status(403).json({ error: 'A conta de administrador já foi configurada.' });
        return;
      }
      const token = await issueSession(res, {
        role: 'admin',
        userId: null,
        email,
      });
      res.status(201).json({ token, role: 'admin', email });
    } catch (err) {
      console.error('Admin bootstrap error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao configurar o administrador.' });
    }
  });

  app.post('/api/admin/login', loginRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Informe e-mail e senha de administrador.' });
      return;
    }

    const attemptKey = `admin:${email}`;
    if (loginAttempts.isBlocked(attemptKey)) {
      res.status(429).json({
        error: 'Muitas tentativas incorretas. Aguarde alguns minutos antes de tentar novamente.',
      });
      return;
    }

    try {
      const envPassword = process.env.ADMIN_PASSWORD?.trim() || '';
      const envEmail = normalizeEmail(process.env.ADMIN_EMAIL || '');

      if (envPassword) {
        const emailOk = envEmail
          ? safeEqualStrings(email, envEmail)
          : Boolean(email);
        const passOk = safeEqualStrings(password, envPassword);
        if (!emailOk || !passOk) {
          loginAttempts.recordFailure(attemptKey);
          res.status(401).json({ error: 'Credenciais de administrador inválidas.' });
          return;
        }
        loginAttempts.clear(attemptKey);
        const adminEmail = envEmail || email;
        const token = await issueSession(res, {
          role: 'admin',
          userId: null,
          email: adminEmail,
        });
        console.info(
          `[AUDIT] ${new Date().toISOString()} action=admin_login actor=${maskEmailForLog(adminEmail)}`
        );
        res.json({ token, role: 'admin', email: adminEmail });
        return;
      }

      const stored = await db.getAdminAccount();
      if (!stored) {
        res.status(409).json({
          error: 'Configure o administrador inicial antes de fazer login.',
          needsBootstrap: true,
        });
        return;
      }
      if (
        !safeEqualStrings(email, stored.email) ||
        !verifyPassword(password, stored.passwordHash)
      ) {
        loginAttempts.recordFailure(attemptKey);
        res.status(401).json({ error: 'Credenciais de administrador inválidas.' });
        return;
      }
      loginAttempts.clear(attemptKey);
      const token = await issueSession(res, {
        role: 'admin',
        userId: null,
        email: stored.email,
      });
      console.info(
        `[AUDIT] ${new Date().toISOString()} action=admin_login actor=${maskEmailForLog(stored.email)}`
      );
      res.json({ token, role: 'admin', email: stored.email });
    } catch (err) {
      console.error('Admin login error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao validar acesso administrativo.' });
    }
  });

  app.get('/api/admin/customers', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const query = String(req.query?.q ?? '').trim().slice(0, 100);
      const [customers, orderMap] = await Promise.all([
        db.listCustomers(query),
        db.getOrderStatsByCustomer(),
      ]);
      const addrMap = await db.listAddressesByCustomerIds(
        customers.map((c) => c.id)
      );

      const enriched = customers.map((c) => {
        const addresses = addrMap.get(c.id) || [];
        const defaultAddr =
          addresses.find((a) => a.isDefault) || addresses[0] || null;
        const stats = orderMap.get(c.id) || { count: 0, totalSpent: 0 };
        return {
          ...toPublicCustomer(c),
          defaultAddress: defaultAddr,
          addressCount: addresses.length,
          orderCount: stats.count,
          totalSpent: Number(stats.totalSpent.toFixed(2)),
        };
      });

      res.json({
        dbMode: getDatabaseMode(),
        customers: enriched,
      });
    } catch (err) {
      console.error('Admin list customers error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar lista de clientes.' });
    }
  });

  app.get('/api/admin/customers/export.csv', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const query = String(req.query?.q ?? '').trim().slice(0, 100);
      const [customers, orderMap] = await Promise.all([
        db.listCustomers(query),
        db.getOrderStatsByCustomer(),
      ]);
      const addrMap = await db.listAddressesByCustomerIds(
        customers.map((c) => c.id)
      );

      const header = [
        'ID',
        'Nome completo',
        'E-mail',
        'Telefone/WhatsApp',
        'CPF',
        'CEP',
        'Endereço',
        'Número',
        'Complemento',
        'Bairro',
        'Cidade',
        'UF',
        'Pedidos',
        'Total gasto (R$)',
        'Cadastro em',
      ]
        .map(escapeCsvCell)
        .join(';');

      const lines = [header];
      for (const c of customers) {
        const addresses = addrMap.get(c.id) || [];
        const addr = addresses.find((a) => a.isDefault) || addresses[0] || null;
        const stats = orderMap.get(c.id) || { count: 0, totalSpent: 0 };
        const pub = toPublicCustomer(c);
        lines.push(
          [
            pub.id,
            pub.fullName,
            pub.email,
            pub.phone,
            pub.cpf,
            addr?.cep || '',
            addr?.street || '',
            addr?.number || '',
            addr?.complement || '',
            addr?.district || '',
            addr?.city || '',
            addr?.state || '',
            stats.count,
            stats.totalSpent.toFixed(2).replace('.', ','),
            pub.createdAt,
          ]
            .map(escapeCsvCell)
            .join(';')
        );
      }

      auditAdminAction('export_customers_csv', req, `count=${customers.length}`);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="clientes-cabidebom.csv"'
      );
      res.send(`\uFEFF${lines.join('\r\n')}`);
    } catch (err) {
      console.error('Admin CSV export error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao exportar CSV.' });
    }
  });

  app.get('/api/admin/customers/:id', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = cleanText(req.params.id, 40);
    try {
      const customer = await db.findCustomerById(id);
      if (!customer) {
        res.status(404).json({ error: 'Cliente não encontrado.' });
        return;
      }
      const [addresses, orderList] = await Promise.all([
        db.listAddresses(id),
        db.listOrdersByCustomer(id),
      ]);
      const orders = await Promise.all(orderList.map(buildOrderSummaryAsync));
      res.json({
        customer: toPublicCustomer(customer),
        addresses,
        orders,
      });
    } catch (err) {
      console.error('Admin get customer error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao consultar cliente.' });
    }
  });

  app.put('/api/admin/customers/:id', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = cleanText(req.params.id, 40);
    const fullName = cleanText(req.body?.fullName, 120);
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const cpfCheck = normalizeAndValidateCpf(req.body?.cpf);

    if (fullName.length < 3 || !email || !phone || !cpfCheck.valid) {
      res.status(400).json({
        error: 'Verifique nome, e-mail, telefone e CPF informados.',
      });
      return;
    }

    try {
      const existing = await db.findCustomerByEmail(email);
      if (existing && existing.id !== id) {
        res.status(409).json({ error: 'Este e-mail já pertence a outro cliente.' });
        return;
      }
      const updated = await db.updateCustomer(id, {
        fullName,
        email,
        phone,
        cpf: cpfCheck.value,
      });
      if (!updated) {
        res.status(404).json({ error: 'Cliente não encontrado.' });
        return;
      }
      auditAdminAction('update_customer', req, `customerId=${id}`);
      res.json({ customer: toPublicCustomer(updated) });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Este e-mail já pertence a outro cliente.' });
        return;
      }
      console.error('Admin update customer error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao atualizar cadastro do cliente.' });
    }
  });

  app.post('/api/admin/customers/:id/reset-token', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = cleanText(req.params.id, 40);
    try {
      const customer = await db.findCustomerById(id);
      if (!customer) {
        res.status(404).json({ error: 'Cliente não encontrado.' });
        return;
      }
      const rawToken = createOpaqueToken();
      await db.createPasswordReset({
        tokenHash: sha256Hex(rawToken),
        customerId: customer.id,
        expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString(),
      });
      auditAdminAction('generate_reset_token', req, `customerId=${id}`);
      res.json({
        token: rawToken,
        expiresInMinutes: 30,
      });
    } catch (err) {
      console.error('Admin reset token error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao gerar código de redefinição.' });
    }
  });

  // Orders & real post-delivery customer reviews (guest checkout supported; auto-linked when logged in)
  app.post('/api/orders', writeRateLimiter, async (req, res) => {
    const code = normalizeOrderCode(req.body?.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }

    const rawFirstName = sanitizeText(req.body?.firstName, 40);
    const firstName = rawFirstName ? rawFirstName.split(' ')[0].slice(0, 30) : 'Cliente';
    const city = sanitizeText(req.body?.city, 60) || 'Brasil';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

    if (rawItems.length === 0 || rawItems.length > 20) {
      res.status(400).json({ error: 'Lista de itens inválida.' });
      return;
    }

    const items = [];
    for (const item of rawItems) {
      const productId = item?.productId;
      if (productId !== 'veludo' && productId !== 'madeira') {
        res.status(400).json({ error: 'Produto inválido no pedido.' });
        return;
      }
      const kitId = sanitizeText(item?.kitId, 40);
      const qty = Number(item?.qty);
      const officialKit = OFFICIAL_KIT_CATALOG[productId]?.[kitId];
      if (!officialKit) {
        res.status(400).json({ error: 'Kit selecionado inválido.' });
        return;
      }
      if (!Number.isInteger(qty) || qty <= 0 || qty > 50) {
        res.status(400).json({ error: 'Quantidade inválida no pedido.' });
        return;
      }
      const clientPrice = Number(item?.price);
      if (
        Number.isFinite(clientPrice) &&
        Math.abs(clientPrice - officialKit.price) > 0.01
      ) {
        res.status(400).json({
          error: 'Preço divergente do catálogo oficial. Atualize a página e tente novamente.',
        });
        return;
      }
      items.push({
        productId,
        productName: PRODUCT_NAMES[productId],
        kitId,
        label: officialKit.label,
        units: officialKit.units,
        qty,
        price: Number(officialKit.price.toFixed(2)),
      });
    }

    const computedTotal = Number(
      items.reduce((sum, it) => sum + it.price * it.qty, 0).toFixed(2)
    );

    try {
      const existing = await db.findOrderByCode(code);
      if (existing) {
        res.status(409).json({ error: 'Já existe um pedido com este código.' });
        return;
      }

      // Attach verified session customerId (never trust client-supplied customerId)
      const session = await resolveSession(req);
      const linkedCustomerId =
        session && session.role === 'customer' && session.userId
          ? session.userId
          : null;

      const created = await db.createOrder({
        code,
        customerId: linkedCustomerId,
        firstName,
        city,
        items,
        total: computedTotal,
        status: 'awaiting_payment',
        deliveryStatus: 'pending',
        createdAt: new Date().toISOString(),
      });

      res.status(201).json({ order: await buildOrderSummaryAsync(created) });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Já existe um pedido com este código.' });
        return;
      }
      console.error('Failed to persist order:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar o pedido agora.' });
    }
  });

  app.get('/api/orders/:code', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Informe um código válido (ex: CB1234).' });
      return;
    }
    try {
      const order = await db.findOrderByCode(code);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado. Confira o código informado.' });
        return;
      }
      res.json({ order: await buildOrderSummaryAsync(order) });
    } catch (err) {
      console.error('Get order error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao consultar pedido.' });
    }
  });

  app.post('/api/orders/:code/confirm-delivery', writeRateLimiter, async (req, res) => {
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    try {
      const updated = await db.confirmOrderDelivery(code);
      if (!updated) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      res.json({ order: await buildOrderSummaryAsync(updated) });
    } catch (err) {
      console.error('Failed to confirm delivery:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível confirmar o recebimento.' });
    }
  });

  app.get('/api/reviews', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const productFilter = String(req.query?.productId ?? '').trim();
    try {
      const { all, filtered } = await db.listReviews(productFilter);
      res.json({
        reviews: filtered.map(toPublicReview),
        stats: computeReviewStats(all),
      });
    } catch (err) {
      console.error('List reviews error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar avaliações.' });
    }
  });

  app.post('/api/reviews', writeRateLimiter, async (req, res) => {
    const orderCode = normalizeOrderCode(req.body?.orderCode);
    const productId = req.body?.productId;
    const rating = Number(req.body?.rating);
    const authorName = sanitizeText(req.body?.authorName, 40);
    const city = sanitizeText(req.body?.city, 40);
    const comment = sanitizeText(req.body?.comment, 600);

    if (!orderCode) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    if (productId !== 'veludo' && productId !== 'madeira') {
      res.status(400).json({ error: 'Modelo de produto inválido.' });
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Escolha uma nota de 1 a 5 estrelas.' });
      return;
    }
    if (authorName.length < 2) {
      res.status(400).json({ error: 'Informe seu nome (mínimo 2 caracteres).' });
      return;
    }
    if (comment.length < 10) {
      res.status(400).json({
        error: 'Conte um pouco mais sobre sua experiência (mínimo 10 caracteres).',
      });
      return;
    }

    try {
      const order = await db.findOrderByCode(orderCode);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado para esta avaliação.' });
        return;
      }
      if (order.deliveryStatus !== 'received') {
        res.status(403).json({
          error: 'Confirme o recebimento da encomenda antes de avaliar o produto.',
        });
        return;
      }
      const boughtProduct = order.items.some((it) => it.productId === productId);
      if (!boughtProduct) {
        res.status(403).json({
          error: 'Este modelo não consta no pedido informado.',
        });
        return;
      }
      const existingReviewed = await db.listReviewsByOrderCode(orderCode);
      if (existingReviewed.includes(productId)) {
        res.status(409).json({
          error: 'Você já avaliou este produto neste pedido.',
        });
        return;
      }

      const review = await db.createReview({
        id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        orderCode,
        productId,
        productName: PRODUCT_NAMES[productId],
        rating,
        authorName,
        city,
        comment,
        createdAt: new Date().toISOString(),
      });

      const { all } = await db.listReviews('');
      res.status(201).json({
        review: toPublicReview(review),
        order: await buildOrderSummaryAsync(order),
        stats: computeReviewStats(all),
      });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({
          error: 'Você já avaliou este produto neste pedido.',
        });
        return;
      }
      console.error('Failed to persist review:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível publicar sua avaliação agora.' });
    }
  });

  // Melhor Envio OAuth2 routes (credentials & tokens strictly server-side)
  const meCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
  };
  const meStateCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: MELHOR_ENVIO_CALLBACK_PATH,
  };

  app.get('/api/melhorenvio/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    const configured = Boolean(
      process.env.MELHOR_ENVIO_CLIENT_ID?.trim() &&
        process.env.MELHOR_ENVIO_CLIENT_SECRET?.trim()
    );
    res.json({
      configured,
      connected: Boolean(session),
      sandbox: isMelhorEnvioSandbox(),
      redirectUri: getMelhorEnvioRedirectUri(),
      expiresAt: session ? new Date(session.expiresAt).toISOString() : null,
    });
  });

  app.get('/api/melhorenvio/auth-url', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientId = String(process.env.MELHOR_ENVIO_CLIENT_ID ?? '').trim();
    if (!clientId) {
      res.status(400).json({
        error:
          'MELHOR_ENVIO_CLIENT_ID não está configurado nas variáveis de ambiente do servidor.',
      });
      return;
    }

    const { state, nonce } = createMelhorEnvioOAuthState();
    res.cookie(MELHOR_ENVIO_STATE_COOKIE, nonce, {
      ...meStateCookieBase,
      maxAge: MELHOR_ENVIO_STATE_TTL_MS,
    });

    const scope =
      String(process.env.MELHOR_ENVIO_SCOPES ?? '').trim() ||
      MELHOR_ENVIO_DEFAULT_SCOPES;

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getMelhorEnvioRedirectUri(),
      response_type: 'code',
      scope,
      state,
    });

    res.json({
      url: `${getMelhorEnvioBaseUrl()}/oauth/authorize?${params.toString()}`,
    });
  });

  app.get(
    [MELHOR_ENVIO_CALLBACK_PATH, `${MELHOR_ENVIO_CALLBACK_PATH}/`],
    async (req, res) => {
      const scriptNonce = crypto.randomBytes(16).toString('base64');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        `default-src 'none'; script-src 'nonce-${scriptNonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`
      );

      const errorParam =
        typeof req.query.error === 'string' ? req.query.error.trim() : '';
      const code =
        typeof req.query.code === 'string' ? req.query.code.trim() : '';
      const state =
        typeof req.query.state === 'string' ? req.query.state.trim() : '';
      const cookies = parseCookies(req.headers.cookie);
      const stateNonce = cookies[MELHOR_ENVIO_STATE_COOKIE];

      res.clearCookie(MELHOR_ENVIO_STATE_COOKIE, meStateCookieBase);

      if (errorParam) {
        res
          .status(400)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              false,
              'A autorização foi negada ou cancelada no Melhor Envio.',
              scriptNonce
            )
          );
        return;
      }

      if (!code || code.length > 4096) {
        res
          .status(400)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              false,
              'Código de autorização ausente ou inválido.',
              scriptNonce
            )
          );
        return;
      }

      if (!consumeMelhorEnvioOAuthState(state, stateNonce)) {
        res
          .status(400)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              false,
              'Estado de segurança (CSRF) inválido ou expirado. Inicie a autorização novamente pela loja.',
              scriptNonce
            )
          );
        return;
      }

      const clientId = String(process.env.MELHOR_ENVIO_CLIENT_ID ?? '').trim();
      const clientSecret = String(
        process.env.MELHOR_ENVIO_CLIENT_SECRET ?? ''
      ).trim();

      if (!clientId || !clientSecret) {
        res
          .status(500)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              false,
              'Credenciais MELHOR_ENVIO_CLIENT_ID / MELHOR_ENVIO_CLIENT_SECRET não configuradas no servidor.',
              scriptNonce
            )
          );
        return;
      }

      try {
        const tokenResp = await fetch(`${getMelhorEnvioBaseUrl()}/oauth/token`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': getMelhorEnvioUserAgent(),
          },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: getMelhorEnvioRedirectUri(),
            code,
          }),
          signal: AbortSignal.timeout(12_000),
        });

        const tokenData = await tokenResp.json().catch(() => ({}));
        if (
          !tokenResp.ok ||
          typeof tokenData?.access_token !== 'string' ||
          !tokenData.access_token
        ) {
          console.error(
            'Melhor Envio token exchange failed with HTTP',
            tokenResp.status
          );
          res
            .status(500)
            .type('html')
            .send(
              renderMelhorEnvioCallbackHtml(
                false,
                'Não foi possível validar o código com o Melhor Envio. Confira as credenciais e a URL de callback cadastrada.',
                scriptNonce
              )
            );
          return;
        }

        const sessionId = crypto.randomBytes(32).toString('hex');
        saveMelhorEnvioSession(sessionId, tokenData);
        res.cookie(MELHOR_ENVIO_SESSION_COOKIE, sessionId, {
          ...meCookieBase,
          maxAge: 30 * 24 * 60 * 60 * 1000,
        });

        res
          .status(200)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              true,
              'Autorização concluída com segurança. Os tokens ficaram armazenados apenas no servidor. Você pode fechar esta janela.',
              scriptNonce
            )
          );
      } catch (err) {
        console.error(
          'Melhor Envio OAuth callback error:',
          err?.message || 'request_failed'
        );
        // Never return 502/503/504 here (reverse proxies intercept them)
        res
          .status(500)
          .type('html')
          .send(
            renderMelhorEnvioCallbackHtml(
              false,
              'Erro de comunicação ao concluir a autorização com o Melhor Envio. Tente novamente.',
              scriptNonce
            )
          );
      }
    }
  );

  app.post('/api/melhorenvio/calculate', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    if (!session) {
      res.status(401).json({
        error: 'Conecte sua conta do Melhor Envio primeiro para cotar o frete.',
      });
      return;
    }

    const fromCep = normalizeCep(req.body?.fromPostalCode);
    const toCep = normalizeCep(req.body?.toPostalCode);
    const width = Number(req.body?.width);
    const height = Number(req.body?.height);
    const length = Number(req.body?.length);
    const weight = Number(req.body?.weight);
    const insuranceValue = Number(req.body?.insuranceValue ?? 89.9);
    const quantity = Number(req.body?.quantity ?? 1);

    if (!fromCep || !toCep) {
      res.status(400).json({ error: 'Informe CEPs de origem e destino válidos (8 dígitos).' });
      return;
    }
    if (
      !Number.isFinite(width) || width < 1 || width > 200 ||
      !Number.isFinite(height) || height < 1 || height > 200 ||
      !Number.isFinite(length) || length < 1 || length > 200 ||
      !Number.isFinite(weight) || weight < 0.05 || weight > 100 ||
      !Number.isFinite(insuranceValue) || insuranceValue < 1 || insuranceValue > 50000 ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 50
    ) {
      res.status(400).json({ error: 'Verifique as dimensões, peso, quantidade e valor do pacote.' });
      return;
    }

    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/shipment/calculate',
        'POST',
        {
          from: { postal_code: fromCep },
          to: { postal_code: toCep },
          products: [
            {
              id: 'cabidebom-kit',
              width,
              height,
              length,
              weight,
              insurance_value: Number(insuranceValue.toFixed(2)),
              quantity,
            },
          ],
        }
      );

      if (!result.ok || !Array.isArray(result.data)) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível calcular o frete no Melhor Envio.'
          ),
        });
        return;
      }

      const quotes = result.data.map((q) => ({
        id: Number(q?.id),
        name: sanitizeText(q?.name, 60),
        company: sanitizeText(q?.company?.name, 60),
        price: q?.custom_price ?? q?.price ?? null,
        deliveryTime: Number(q?.custom_delivery_time ?? q?.delivery_time) || null,
        error: typeof q?.error === 'string' ? sanitizeText(q.error, 140) : null,
      }));

      res.json({ sandbox: session.sandbox, quotes });
    } catch (err) {
      console.error('Melhor Envio calculate error:', err?.message || 'failed');
      res.status(500).json({
        error: 'Erro de comunicação ao calcular o frete no Melhor Envio.',
      });
    }
  });

  app.post('/api/melhorenvio/cart', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    if (!session) {
      res.status(401).json({
        error: 'Conecte sua conta do Melhor Envio primeiro.',
      });
      return;
    }

    const service = Number(req.body?.service);
    if (!Number.isInteger(service) || service <= 0) {
      res.status(400).json({ error: 'Escolha um serviço de frete válido na cotação.' });
      return;
    }

    const parseParty = (raw) => {
      const name = sanitizeText(raw?.name, 80);
      const phone = normalizePhoneDigits(raw?.phone);
      const email = sanitizeText(raw?.email, 100);
      const doc = normalizeDocumentDigits(raw?.document);
      const address = sanitizeText(raw?.address, 120);
      const number = sanitizeText(raw?.number, 20);
      const complement = sanitizeText(raw?.complement, 60);
      const district = sanitizeText(raw?.district, 80);
      const city = sanitizeText(raw?.city, 80);
      const stateAbbr = sanitizeText(raw?.stateAbbr, 2).toUpperCase();
      const postalCode = normalizeCep(raw?.postalCode);
      if (!name || !phone || !email || !doc || !address || !number || !district || !city || stateAbbr.length !== 2 || !postalCode) {
        return null;
      }
      const isCnpj = doc.length === 14;
      return {
        name,
        phone,
        email,
        document: isCnpj ? '' : doc,
        company_document: isCnpj ? doc : '',
        address,
        number,
        complement,
        district,
        city,
        state_abbr: stateAbbr,
        postal_code: postalCode,
      };
    };

    const from = parseParty(req.body?.from);
    const to = parseParty(req.body?.to);
    if (!from || !to) {
      res.status(400).json({
        error: 'Preencha todos os campos obrigatórios de remetente e destinatário (incluindo CPF/CNPJ, telefone, e-mail, endereço, UF e CEP).',
      });
      return;
    }

    const width = Number(req.body?.volume?.width);
    const height = Number(req.body?.volume?.height);
    const length = Number(req.body?.volume?.length);
    const weight = Number(req.body?.volume?.weight);
    const productName = sanitizeText(req.body?.product?.name, 80) || 'Kit Cabides CABIDE BOM';
    const productQty = Number(req.body?.product?.quantity ?? 1);
    const unitValue = Number(req.body?.product?.unitaryValue ?? 89.9);

    if (
      !Number.isFinite(width) || width < 1 || width > 200 ||
      !Number.isFinite(height) || height < 1 || height > 200 ||
      !Number.isFinite(length) || length < 1 || length > 200 ||
      !Number.isFinite(weight) || weight < 0.05 || weight > 100 ||
      !Number.isInteger(productQty) || productQty < 1 || productQty > 50 ||
      !Number.isFinite(unitValue) || unitValue < 1 || unitValue > 50000
    ) {
      res.status(400).json({ error: 'Dados do produto ou volume inválidos.' });
      return;
    }

    const insuranceValue = Number((productQty * unitValue).toFixed(2));
    const payload = {
      service,
      from,
      to,
      products: [
        {
          name: productName,
          quantity: productQty,
          unitary_value: Number(unitValue.toFixed(2)),
        },
      ],
      volumes: [
        {
          height,
          width,
          length,
          weight,
        },
      ],
      options: {
        insurance_value: insuranceValue,
        receipt: false,
        own_hand: false,
        collect: false,
        reverse: false,
        non_commercial: true,
      },
    };

    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/cart',
        'POST',
        payload
      );
      if (!result.ok || !result.data?.id) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível adicionar o envio ao carrinho do Melhor Envio.'
          ),
        });
        return;
      }

      res.status(201).json({
        order: {
          id: String(result.data.id),
          protocol: sanitizeText(result.data.protocol, 60),
          status: sanitizeText(result.data.status, 40),
          price: result.data.price ?? null,
        },
      });
    } catch (err) {
      console.error('Melhor Envio cart error:', err?.message || 'failed');
      res.status(500).json({
        error: 'Erro de comunicação ao adicionar o envio ao carrinho.',
      });
    }
  });

  app.post('/api/melhorenvio/checkout', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    if (!session) {
      res.status(401).json({ error: 'Conecte sua conta do Melhor Envio primeiro.' });
      return;
    }
    const orderId = String(req.body?.orderId ?? '').trim();
    if (!isValidOrderUuid(orderId)) {
      res.status(400).json({ error: 'ID de envio inválido.' });
      return;
    }
    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/shipment/checkout',
        'POST',
        { orders: [orderId] }
      );
      if (!result.ok) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível concluir a compra do frete no Melhor Envio.'
          ),
        });
        return;
      }
      res.json({
        ok: true,
        orderId,
        status: sanitizeText(result.data?.purchase?.status, 40) || 'paid',
      });
    } catch (err) {
      console.error('Melhor Envio checkout error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação no checkout do Melhor Envio.' });
    }
  });

  app.post('/api/melhorenvio/generate', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    if (!session) {
      res.status(401).json({ error: 'Conecte sua conta do Melhor Envio primeiro.' });
      return;
    }
    const orderId = String(req.body?.orderId ?? '').trim();
    if (!isValidOrderUuid(orderId)) {
      res.status(400).json({ error: 'ID de envio inválido.' });
      return;
    }
    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/shipment/generate',
        'POST',
        { orders: [orderId] }
      );
      if (!result.ok) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível gerar a etiqueta no Melhor Envio.'
          ),
        });
        return;
      }
      const orderInfo = result.data?.[orderId] ?? null;
      if (orderInfo && orderInfo.status === false) {
        res.status(400).json({
          error: sanitizeText(
            orderInfo.message,
            'Não foi possível gerar esta etiqueta agora (aguarde a aprovação do pagamento no Sandbox).'
          ),
        });
        return;
      }
      res.json({
        ok: true,
        orderId,
        message: sanitizeText(orderInfo?.message, 180) || 'Etiqueta gerada com sucesso.',
      });
    } catch (err) {
      console.error('Melhor Envio generate error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação ao gerar a etiqueta.' });
    }
  });

  app.post('/api/melhorenvio/print', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = getMelhorEnvioSession(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
    if (!session) {
      res.status(401).json({ error: 'Conecte sua conta do Melhor Envio primeiro.' });
      return;
    }
    const orderId = String(req.body?.orderId ?? '').trim();
    if (!isValidOrderUuid(orderId)) {
      res.status(400).json({ error: 'ID de envio inválido.' });
      return;
    }
    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/shipment/print',
        'POST',
        { mode: 'private', orders: [orderId] }
      );
      const printUrl = sanitizeHttpsUrl(result.data?.url);
      if (!result.ok || !printUrl) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível obter o link de impressão da etiqueta.'
          ),
        });
        return;
      }
      res.json({ ok: true, url: printUrl });
    } catch (err) {
      console.error('Melhor Envio print error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação ao gerar link de impressão.' });
    }
  });

  app.post('/api/melhorenvio/disconnect', (req, res) => {
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[MELHOR_ENVIO_SESSION_COOKIE];
    if (sid) meSessions.delete(sid);
    res.clearCookie(MELHOR_ENVIO_SESSION_COOKIE, meCookieBase);
    res.json({ ok: true });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota não encontrada.' });
  });

  if (isProd) {
    if (!fs.existsSync(distDir) || !fs.existsSync(indexHtmlPath)) {
      console.error(
        'Pasta dist não encontrada. Execute "npm run build" antes de iniciar.'
      );
      process.exit(1);
    }

    app.use(
      express.static(distDir, {
        dotfiles: 'deny',
        index: false,
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (!indexHtmlPath.startsWith(distDir + path.sep)) {
        res.status(403).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err, _req, res, _next) => {
    console.error(isProd ? err?.message : err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      `CABIDE BOM server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`
    );
  });

  // WebSocket bridge for real-time voice Q&A via Gemini Live (apiVersion: v1beta)
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
  });

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/live') {
      if (isProd) {
        socket.destroy();
      }
      return;
    }

    if (!isAllowedWsOrigin(req, allowedOrigins)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = getClientIp(req);
    const current = activeVoiceByIp.get(ip) ?? 0;
    if (current >= MAX_SESSIONS_PER_IP) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs, req) => {
    const ip = getClientIp(req);
    activeVoiceByIp.set(ip, (activeVoiceByIp.get(ip) ?? 0) + 1);

    let closed = false;
    let searchCount = 0;
    let textCount = 0;
    let sessionRef = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(maxTimer);
      const count = (activeVoiceByIp.get(ip) ?? 1) - 1;
      if (count <= 0) activeVoiceByIp.delete(ip);
      else activeVoiceByIp.set(ip, count);

      if (sessionRef) {
        try {
          sessionRef.close();
        } catch {
          // Ignore close errors
        }
        sessionRef = null;
      }
    };

    const maxTimer = setTimeout(() => {
      safeSendWs(clientWs, {
        type: 'error',
        message:
          'Tempo limite da conversa atingido. Toque no botão para iniciar novamente.',
      });
      clientWs.close();
      cleanup();
    }, MAX_VOICE_SESSION_MS);

    if (!process.env.GEMINI_API_KEY?.trim()) {
      safeSendWs(clientWs, {
        type: 'error',
        message:
          'O atendimento por voz ainda não está ativado neste servidor. Configure a variável GEMINI_API_KEY para começar.',
      });
      clientWs.close();
      cleanup();
      return;
    }

    const sessionPromise = liveAi.live
      .connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
          tools: [{ functionDeclarations: [searchWebTool] }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: STORE_SYSTEM_INSTRUCTION,
        },
        callbacks: {
          onopen: () => {
            safeSendWs(clientWs, { type: 'ready' });
          },
          onmessage: (message) => {
            const content = message.serverContent;
            if (content) {
              if (content.inputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                });
              }
              if (content.outputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSendWs(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }
              if (content.interrupted) {
                safeSendWs(clientWs, { type: 'interrupted' });
              }
              if (content.turnComplete) {
                safeSendWs(clientWs, { type: 'turnComplete' });
              }
            }

            // Handle autonomous web search tool calls (NON_BLOCKING, no scheduling field)
            for (const call of message.toolCall?.functionCalls ?? []) {
              if (call.name !== 'searchWeb') continue;
              const rawQuery =
                typeof call.args?.query === 'string' ? call.args.query : '';
              const query = rawQuery.trim().slice(0, 300);

              if (!query || searchCount >= MAX_SEARCHES_PER_SESSION) {
                void sessionPromise.then((session) => {
                  if (!session || closed) return;
                  session.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          result:
                            searchCount >= MAX_SEARCHES_PER_SESSION
                              ? 'Limite de pesquisas desta conversa atingido. Responda com seu conhecimento geral.'
                              : 'Consulta de pesquisa vazia.',
                        },
                      },
                    ],
                  });
                });
                continue;
              }

              searchCount += 1;
              safeSendWs(clientWs, { type: 'searching', query });

              void runGroundedWebSearch(query)
                .then(({ result, sources }) => {
                  if (closed) return;
                  if (sources.length > 0) {
                    safeSendWs(clientWs, { type: 'sources', sources });
                  }
                  return sessionPromise.then((session) => {
                    if (!session || closed) return;
                    session.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { result },
                        },
                      ],
                    });
                  });
                })
                .catch((err) => {
                  console.error('Grounded web search failed:', err);
                  if (closed) return;
                  void sessionPromise.then((session) => {
                    if (!session || closed) return;
                    session.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            result:
                              'A pesquisa na web não está disponível neste momento. Informe isso brevemente ao cliente ou responda com base no conhecimento geral confiável.',
                          },
                        },
                      ],
                    });
                  });
                });
            }
          },
          onerror: (err) => {
            console.error('Gemini Live session error:', err?.message || err);
            safeSendWs(clientWs, {
              type: 'error',
              message:
                'Não foi possível conectar ao atendimento por voz agora. Tente novamente em instantes.',
            });
            clientWs.close();
            cleanup();
          },
          onclose: () => {
            if (!closed) {
              clientWs.close();
              cleanup();
            }
          },
        },
      })
      .then((session) => {
        if (closed) {
          try {
            session.close();
          } catch {
            // Ignore close errors
          }
          return null;
        }
        sessionRef = session;
        session.sendRealtimeInput({
          text: 'Cumprimente o cliente em uma frase curta em português do Brasil e diga que pode tirar qualquer dúvida sobre os cabides da Cabide Bom ou sobre qualquer outro assunto.',
        });
        return session;
      })
      .catch((err) => {
        console.error('Gemini Live connect failed:', err);
        safeSendWs(clientWs, {
          type: 'error',
          message:
            'Falha ao iniciar o atendimento por voz. Verifique se a chave GEMINI_API_KEY está válida no servidor.',
        });
        clientWs.close();
        cleanup();
        return null;
      });

    clientWs.on('message', (raw) => {
      if (closed) return;
      let parsed;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (
        typeof parsed?.audio === 'string' &&
        parsed.audio.length > 0 &&
        parsed.audio.length < 120_000
      ) {
        const audioData = parsed.audio;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          session.sendRealtimeInput({
            audio: { data: audioData, mimeType: 'audio/pcm;rate=16000' },
          });
        });
      } else if (typeof parsed?.text === 'string') {
        if (textCount >= MAX_TEXT_MESSAGES_PER_SESSION) {
          safeSendWs(clientWs, {
            type: 'error',
            message:
              'Limite de mensagens desta conversa atingido. Abra uma nova sessão.',
          });
          return;
        }
        const cleanText = parsed.text.trim().slice(0, 400);
        if (!cleanText) return;
        textCount += 1;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          session.sendRealtimeInput({ text: cleanText });
        });
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  const shutdown = () => {
    wss.close();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Falha ao iniciar o servidor:', err);
  process.exit(1);
});
