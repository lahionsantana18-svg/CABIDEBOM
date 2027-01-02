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
import {
  isMailerConfigured,
  sendOrderCreatedEmail,
  sendOrderLookupCodeEmail,
  sendPasswordResetEmail,
} from './server/mailer.js';
import {
  cancelCoraInvoice,
  createCoraInvoice,
  getCoraInvoice,
  getCoraPublicStatus,
  isCoraConfigured,
  payCoraStageInvoice,
  verifyCoraWebhookSecret,
} from './server/cora.js';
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
   - Produto oficial único: Cabide de Veludo Preto (Kit 10 unidades)
   - Preço fixo: R$ 49,90 (R$ 4,99 por unidade)
   - Frete: FRETE GRÁTIS (R$ 0,00) para todo o Brasil via Melhor Envio.
   - Envio após confirmação do pagamento.
   - Após receber o pedido, o cliente pode acompanhar status e código de rastreio em "Meus pedidos" e avaliar o produto no site.

2. Como pedir e pagamento:
   - Compra feita diretamente no site por Pix ou Boleto via Banco Cora.
   - Suporte para dúvidas pelo WhatsApp oficial da CABIDE BOM: (11) 93234-3284 (https://wa.me/5511932343284).

3. Garantia:
   - 7 dias de direito de arrependimento após o recebimento.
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
  return {
    cnpj: (String(process.env.STORE_CNPJ ?? '').trim() || '66.336.797/0001-00').slice(0, 25),
    merchantName: (String(process.env.STORE_MERCHANT_NAME ?? '').trim() || 'CABIDE BOM').slice(0, 25),
    merchantCity: (String(process.env.STORE_MERCHANT_CITY ?? '').trim() || 'SAO PAULO').slice(0, 15),
    whatsapp: (String(process.env.STORE_WHATSAPP ?? '').trim() || '5511932343284').slice(0, 25),
  };
}

function createRateLimiter({ windowMs, max, name = 'limiter' }) {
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
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      console.warn(
        `[RATE_LIMIT_429] limiter=${name} method=${req.method} path=${req.path} ip=${ip} count=${existing.count}/${max} retryAfter=${retryAfterSec}s`
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Muitas requisições. Tente novamente em instantes.',
      });
      return;
    }
    next();
  };
}

function getClientIp(req) {
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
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
const MELHOR_ENVIO_START_PATH = '/api/melhorenvio/oauth-start';
const MELHOR_ENVIO_STATE_COOKIE = 'melhorenvio_oauth_nonce';
const MELHOR_ENVIO_SESSION_COOKIE = 'melhorenvio_session';
const MELHOR_ENVIO_STATE_TTL_MS = 10 * 60 * 1000;
const MELHOR_ENVIO_TICKET_TTL_MS = 5 * 60 * 1000;
const MELHOR_ENVIO_MAX_STATES = 500;
const MELHOR_ENVIO_MAX_TICKETS = 200;
const MELHOR_ENVIO_MAX_SESSIONS = 100;
const MELHOR_ENVIO_DEFAULT_REDIRECT_URI =
  'https://cabidebom.com.br/api/melhorenvio/callback';
const MELHOR_ENVIO_DEFAULT_SCOPES =
  'shipping-calculate cart-read cart-write shipping-checkout shipping-generate shipping-print shipping-tracking';

const globalOAuthStore = globalThis;
const mePendingStates = (globalOAuthStore.__melhorEnvioPendingStates ??=
  new Map());
const meStartTickets = (globalOAuthStore.__melhorEnvioStartTickets ??=
  new Map());
const meSessions = (globalOAuthStore.__melhorEnvioSessions ??= new Map());

function cleanEnvValue(raw) {
  const original = String(raw ?? '');
  let cleaned = original.trim();
  const hadOuterQuotes =
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")));
  if (hadOuterQuotes) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return {
    value: cleaned,
    hadWhitespaceOrQuotes: original !== cleaned || hadOuterQuotes,
  };
}

function getMelhorEnvioCredentials() {
  const idInfo = cleanEnvValue(process.env.MELHOR_ENVIO_CLIENT_ID);
  const secretInfo = cleanEnvValue(process.env.MELHOR_ENVIO_CLIENT_SECRET);
  return {
    clientId: idInfo.value,
    clientSecret: secretInfo.value,
    clientIdPresent: Boolean(idInfo.value),
    clientIdLength: idInfo.value.length,
    clientIdIsNumeric: /^\d+$/.test(idInfo.value),
    clientIdHadWhitespaceOrQuotes: idInfo.hadWhitespaceOrQuotes,
    clientSecretPresent: Boolean(secretInfo.value),
    clientSecretLength: secretInfo.value.length,
    clientSecretHadWhitespaceOrQuotes: secretInfo.hadWhitespaceOrQuotes,
  };
}

function isMelhorEnvioSandbox() {
  return cleanEnvValue(process.env.MELHOR_ENVIO_SANDBOX).value.toLowerCase() === 'true';
}

function getMelhorEnvioBaseUrl() {
  return isMelhorEnvioSandbox()
    ? 'https://sandbox.melhorenvio.com.br'
    : 'https://www.melhorenvio.com.br';
}

function getMelhorEnvioRedirectUriInfo() {
  const explicit = cleanEnvValue(process.env.MELHOR_ENVIO_REDIRECT_URI).value;
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      const isSafeLocal =
        !isProd &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (parsed.protocol === 'https:' || isSafeLocal) {
        return { uri: parsed.toString(), source: 'MELHOR_ENVIO_REDIRECT_URI' };
      }
    } catch {
      // Fall through to APP_URL / canonical default
    }
  }
  const appUrl = cleanEnvValue(process.env.APP_URL)
    .value.replace(/\/+$/, '');
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol === 'https:' || !isProd) {
        return {
          uri: `${parsed.origin}${MELHOR_ENVIO_CALLBACK_PATH}`,
          source: 'APP_URL',
        };
      }
    } catch {
      // Fall through to canonical default
    }
  }
  return { uri: MELHOR_ENVIO_DEFAULT_REDIRECT_URI, source: 'default' };
}

function getMelhorEnvioRedirectUri() {
  return getMelhorEnvioRedirectUriInfo().uri;
}

function getMelhorEnvioExpectedOrigin() {
  try {
    return new URL(getMelhorEnvioRedirectUri()).origin;
  } catch {
    return 'https://cabidebom.com.br';
  }
}

function getMelhorEnvioUserAgent() {
  const raw = cleanEnvValue(process.env.MELHOR_ENVIO_USER_AGENT).value;
  return raw ? raw.slice(0, 120) : 'CABIDE BOM (contato@cabidebom.com.br)';
}

const KNOWN_OAUTH_ERRORS = new Set([
  'invalid_client',
  'invalid_grant',
  'invalid_request',
  'invalid_scope',
  'unauthorized_client',
  'unsupported_grant_type',
  'access_denied',
]);

function mapMelhorEnvioOAuthError(rawErrorCode, redirectUri) {
  const code = typeof rawErrorCode === 'string' && KNOWN_OAUTH_ERRORS.has(rawErrorCode)
    ? rawErrorCode
    : '';
  switch (code) {
    case 'invalid_client':
      return 'O Melhor Envio recusou a autenticação do aplicativo (invalid_client). Confirme se MELHOR_ENVIO_CLIENT_ID e MELHOR_ENVIO_CLIENT_SECRET foram copiados do mesmo aplicativo na Área Dev. do Sandbox (sem misturar Produção e Sandbox e sem espaços/aspas extras) e se o Secret não foi regenerado.';
    case 'invalid_grant':
      return `O código de autorização expirou, já foi usado ou a URL de callback não confere com o app no Sandbox (${redirectUri}). Inicie a conexão novamente pelo Painel Admin.`;
    case 'invalid_request':
      return `Parâmetros OAuth2 inválidos (invalid_request). Confirme se a URL de callback no app Sandbox é exatamente: ${redirectUri}`;
    case 'invalid_scope':
      return 'Escopo OAuth2 inválido (invalid_scope). Revise MELHOR_ENVIO_SCOPES.';
    case 'unauthorized_client':
      return 'Este aplicativo não está autorizado para o fluxo authorization_code no Melhor Envio.';
    default:
      return 'Não foi possível validar o código com o Melhor Envio. Confira as credenciais do Sandbox e a URL de callback cadastrada.';
  }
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

function formatSafeMelhorEnvioLogDetail(data, rawText = '') {
  let detail = '';
  if (data && typeof data === 'object') {
    const parts = [];
    if (typeof data.error === 'string' && data.error.trim()) {
      parts.push(`error=${data.error.trim()}`);
    }
    if (typeof data.error_description === 'string' && data.error_description.trim()) {
      parts.push(`description=${data.error_description.trim()}`);
    }
    if (typeof data.message === 'string' && data.message.trim()) {
      parts.push(`message=${data.message.trim()}`);
    }
    if (data.errors && typeof data.errors === 'object') {
      const errJson = JSON.stringify(data.errors);
      if (errJson && errJson !== '{}') {
        parts.push(`errors=${errJson}`);
      }
    }
    detail = parts.join(' | ');
  }
  if (!detail && rawText) {
    detail = String(rawText).trim();
  }
  if (!detail) {
    detail = 'sem corpo de erro retornado pela API';
  }
  // Redact any accidental token/secret fragments before logging
  return detail
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /"(access_token|refresh_token|client_secret|authorization|token|secret)"\s*:\s*"[^"]*"/gi,
      '"$1":"[REDACTED]"'
    )
    .replace(/\s+/g, ' ')
    .slice(0, 4000);
}

function formatMelhorEnvioExceptionForLog(err) {
  if (!err) return { message: 'unknown' };
  const cause = err.cause && typeof err.cause === 'object' ? err.cause : null;
  return {
    name: err.name || 'Error',
    message: String(err.message || err).slice(0, 400),
    code: err.code || null,
    cause: cause
      ? {
          name: cause.name || null,
          message: String(cause.message || cause).slice(0, 400),
          code: cause.code || null,
          errno: cause.errno ?? null,
          syscall: cause.syscall || null,
          hostname: cause.hostname || null,
        }
      : null,
  };
}

const MELHOR_ENVIO_TOKEN_KEY = 'melhorenvio_oauth_token_enc';

function getMelhorEnvioEncryptionKey() {
  const { clientSecret } = getMelhorEnvioCredentials();
  if (!clientSecret) return null;
  return crypto.createHash('sha256').update(`cabidebom-me:${clientSecret}`).digest();
}

function encryptMeTokenPayload(payload) {
  const key = getMelhorEnvioEncryptionKey();
  if (!key) return null;
  const cleanAccessToken =
    typeof payload?.accessToken === 'string' ? payload.accessToken.trim() : '';
  if (!cleanAccessToken) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(
    JSON.stringify({ ...payload, accessToken: cleanAccessToken }),
    'utf8'
  );
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptMeTokenPayload(blob) {
  const key = getMelhorEnvioEncryptionKey();
  if (!key || !blob || blob.v !== 1 || !blob.iv || !blob.tag || !blob.data) {
    return null;
  }
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.data, 'base64')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString('utf8'));
    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken.trim()
    ) {
      return null;
    }
    return {
      ...parsed,
      accessToken: parsed.accessToken.trim(),
      refreshToken:
        typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim()
          ? parsed.refreshToken.trim()
          : null,
    };
  } catch {
    return null;
  }
}

async function persistActiveMelhorEnvioSession(entry) {
  const cleanAccessToken =
    typeof entry?.accessToken === 'string' ? entry.accessToken.trim() : '';
  if (!cleanAccessToken) {
    console.error(
      '[MELHOR_ENVIO_SESSION] Recusado persistir sessão com access_token vazio (token anterior preservado).'
    );
    return false;
  }
  try {
    const enc = encryptMeTokenPayload({
      accessToken: cleanAccessToken,
      refreshToken:
        typeof entry.refreshToken === 'string' && entry.refreshToken.trim()
          ? entry.refreshToken.trim()
          : null,
      tokenType: entry.tokenType || 'Bearer',
      expiresAt: entry.expiresAt,
      sandbox: Boolean(entry.sandbox),
    });
    if (!enc) {
      console.error(
        '[MELHOR_ENVIO_SESSION] Falha ao criptografar sessão (verifique MELHOR_ENVIO_CLIENT_SECRET).'
      );
      return false;
    }
    await db.setStoreSetting(MELHOR_ENVIO_TOKEN_KEY, enc);
    return true;
  } catch (err) {
    console.error('Failed to persist encrypted Melhor Envio session:', err?.message || err);
    return false;
  }
}

async function refreshMelhorEnvioSession(session) {
  const { clientId, clientSecret } = getMelhorEnvioCredentials();
  const sandbox = isMelhorEnvioSandbox();
  if (!clientId || !clientSecret) {
    console.error(
      '[MELHOR_ENVIO_REFRESH] Credenciais MELHOR_ENVIO_CLIENT_ID / MELHOR_ENVIO_CLIENT_SECRET ausentes.'
    );
    return null;
  }
  if (!session?.refreshToken || !String(session.refreshToken).trim()) {
    console.error(
      '[MELHOR_ENVIO_REFRESH] Sessão expirada sem refresh_token disponível — reconecte a conta no Painel Admin.'
    );
    return null;
  }
  if (Boolean(session.sandbox) !== sandbox) {
    console.error(
      `[MELHOR_ENVIO_REFRESH] Token pertence a outro ambiente (tokenSandbox=${Boolean(session.sandbox)}, envSandbox=${sandbox}) — reconecte a conta no Painel Admin.`
    );
    return null;
  }

  const baseUrl = getMelhorEnvioBaseUrl();
  try {
    const formBody = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: String(session.refreshToken).trim(),
    }).toString();
    const resp = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': getMelhorEnvioUserAgent(),
      },
      body: formBody,
      signal: AbortSignal.timeout(12_000),
    });
    const rawText = await resp.text().catch(() => '');
    let tokenData = null;
    if (rawText) {
      try {
        tokenData = JSON.parse(rawText);
      } catch {
        tokenData = null;
      }
    }
    const nextAccessToken =
      typeof tokenData?.access_token === 'string'
        ? tokenData.access_token.trim()
        : '';
    if (!resp.ok || !nextAccessToken) {
      console.error(
        `[MELHOR_ENVIO_REFRESH_ERROR] POST ${baseUrl}/oauth/token -> HTTP ${resp.status} | sandbox=${sandbox} | ${formatSafeMelhorEnvioLogDetail(tokenData, rawText)}`
      );
      return null;
    }
    const expiresInSec = Number(tokenData.expires_in);
    const ttlMs =
      Number.isFinite(expiresInSec) && expiresInSec > 0
        ? Math.min(expiresInSec, 365 * 24 * 60 * 60) * 1000
        : 30 * 24 * 60 * 60 * 1000;
    const updated = {
      accessToken: nextAccessToken,
      refreshToken:
        typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.trim()
          ? tokenData.refresh_token.trim()
          : String(session.refreshToken).trim(),
      tokenType:
        typeof tokenData.token_type === 'string' ? tokenData.token_type : 'Bearer',
      expiresAt: Date.now() + ttlMs,
      sandbox,
    };
    const sid = globalOAuthStore.__melhorEnvioActiveSessionId || crypto.randomBytes(32).toString('hex');
    meSessions.set(sid, updated);
    globalOAuthStore.__melhorEnvioActiveSessionId = sid;
    await persistActiveMelhorEnvioSession(updated);
    return updated;
  } catch (err) {
    console.error(
      `[MELHOR_ENVIO_REFRESH_ERROR] Falha de rede em ${baseUrl}/oauth/token:`,
      err?.message || 'failed'
    );
    return null;
  }
}

const ALLOWED_MELHOR_ENVIO_PROD_HOSTS = new Set([
  'melhorenvio.com.br',
  'www.melhorenvio.com.br',
]);

function isAllowedMelhorEnvioRedirect(targetUrl, sandbox) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (sandbox) return host === 'sandbox.melhorenvio.com.br';
    return ALLOWED_MELHOR_ENVIO_PROD_HOSTS.has(host);
  } catch {
    return false;
  }
}

function isQuoteLikeObject(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  return (
    'id' in item ||
    'name' in item ||
    'company' in item ||
    'price' in item ||
    'custom_price' in item ||
    'delivery_time' in item ||
    'error' in item
  );
}

function extractMelhorEnvioQuotesList(data) {
  if (Array.isArray(data)) {
    return data.filter((item) => item && typeof item === 'object');
  }
  if (!data || typeof data !== 'object') return null;

  for (const key of ['data', 'services', 'quotes', 'results']) {
    if (Array.isArray(data[key])) {
      return data[key].filter((item) => item && typeof item === 'object');
    }
  }

  // Single carrier object response
  if (Number.isFinite(Number(data.id)) && typeof data.name === 'string') {
    return [data];
  }

  // PHP/Laravel numeric-keyed object (e.g., { "0": {...}, "2": {...} })
  const keys = Object.keys(data);
  if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
    const values = keys.map((k) => data[k]).filter(isQuoteLikeObject);
    if (values.length > 0) return values;
  }

  return null;
}

async function callMelhorEnvioApi(session, apiPath, method = 'POST', body, _retried = false) {
  const sandbox = isMelhorEnvioSandbox();
  const baseUrl = getMelhorEnvioBaseUrl();
  const requestedUrl = `${baseUrl}${apiPath}`;
  if (!session?.accessToken || !String(session.accessToken).trim()) {
    console.error(
      `[MELHOR_ENVIO_API_ERROR] ${method} ${requestedUrl} abortado: access_token vazio.`
    );
    return {
      ok: false,
      status: 401,
      data: { message: 'Token de acesso do Melhor Envio ausente. Reconecte a conta no Painel Admin.' },
      contentType: '',
      finalUrl: requestedUrl,
      redirected: false,
      rawPreview: '',
    };
  }
  if (Boolean(session.sandbox) !== sandbox) {
    console.error(
      `[MELHOR_ENVIO_API_ERROR] ${method} ${requestedUrl} abortado: token do ambiente errado (tokenSandbox=${Boolean(session.sandbox)}, envSandbox=${sandbox}).`
    );
    return {
      ok: false,
      status: 401,
      data: { message: 'A conexão salva pertence a outro ambiente (Sandbox vs Produção). Reconecte a conta no Painel Admin.' },
      contentType: '',
      finalUrl: requestedUrl,
      redirected: false,
      rawPreview: '',
    };
  }

  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${String(session.accessToken).trim()}`,
    'User-Agent': getMelhorEnvioUserAgent(),
  };
  const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;

  let currentUrl = requestedUrl;
  let resp = null;
  let redirected = false;
  for (let hop = 0; hop <= 2; hop += 1) {
    try {
      resp = await fetch(currentUrl, {
        method,
        headers,
        body: serializedBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (fetchErr) {
      console.error(
        `[MELHOR_ENVIO_FETCH_EXCEPTION] ${method} ${currentUrl} | env=${sandbox ? 'sandbox' : 'production'} | tokenSandbox=${Boolean(session.sandbox)} | ${JSON.stringify(formatMelhorEnvioExceptionForLog(fetchErr))}`
      );
      throw fetchErr;
    }

    if (
      resp.status >= 300 &&
      resp.status < 400 &&
      resp.headers.get('location') &&
      hop < 2
    ) {
      const nextUrl = new URL(resp.headers.get('location'), currentUrl).toString();
      if (!isAllowedMelhorEnvioRedirect(nextUrl, sandbox)) {
        const safeLoc = nextUrl.slice(0, 180);
        console.error(
          `[MELHOR_ENVIO_API_ERROR] ${method} ${requestedUrl} -> HTTP ${resp.status} redirect bloqueado para destino não permitido | env=${sandbox ? 'sandbox' : 'production'} | tokenSandbox=${Boolean(session.sandbox)} | location=${safeLoc}`
        );
        return {
          ok: false,
          status: 502,
          data: { message: 'A API do Melhor Envio redirecionou a requisição para um endereço inesperado.' },
          contentType: resp.headers.get('content-type') || '',
          finalUrl: nextUrl,
          redirected: true,
          rawPreview: `redirect=${safeLoc}`,
        };
      }
      redirected = true;
      currentUrl = nextUrl;
      continue;
    }
    break;
  }

  if (resp.status === 401 && !_retried && session.refreshToken) {
    console.error(
      `[MELHOR_ENVIO_API_401] ${method} ${currentUrl} retornou HTTP 401 — tentando renovar token via refresh_token.`
    );
    const refreshed = await refreshMelhorEnvioSession(session);
    if (refreshed) {
      return callMelhorEnvioApi(refreshed, apiPath, method, body, true);
    }
  }

  const contentType = resp.headers.get('content-type') || '';
  const rawText = await resp.text().catch(() => '');
  const rawPreview = formatSafeMelhorEnvioLogDetail(null, rawText);
  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }
  const requestId =
    resp.headers.get('x-request-id') ||
    resp.headers.get('cf-ray') ||
    null;
  if (!resp.ok) {
    const safeFullBody = rawText
      ? String(rawText)
          .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
          .replace(
            /"(access_token|refresh_token|client_secret|authorization|token|secret)"\s*:\s*"[^"]*"/gi,
            '"$1":"[REDACTED]"'
          )
          .slice(0, 4000)
      : '';
    console.error(
      `[MELHOR_ENVIO_API_ERROR] ${method} ${requestedUrl} -> HTTP ${resp.status} | env=${sandbox ? 'sandbox' : 'production'} | tokenSandbox=${Boolean(session.sandbox)} | redirected=${redirected} | finalUrl=${currentUrl} | contentType=${contentType || 'n/a'} | requestId=${requestId || 'n/a'} | ${formatSafeMelhorEnvioLogDetail(data, rawText)} | fullBody=${safeFullBody || '(vazio)'}`
    );
  }
  return {
    ok: resp.ok,
    status: resp.status,
    data,
    contentType,
    finalUrl: currentUrl,
    redirected,
    requestId,
    rawPreview,
  };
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

function createMelhorEnvioStartTicket() {
  const now = Date.now();
  for (const [key, entry] of meStartTickets.entries()) {
    if (entry.expiresAt <= now) meStartTickets.delete(key);
  }
  while (meStartTickets.size >= MELHOR_ENVIO_MAX_TICKETS) {
    const oldestKey = meStartTickets.keys().next().value;
    if (!oldestKey) break;
    meStartTickets.delete(oldestKey);
  }
  const ticket = crypto.randomBytes(32).toString('hex');
  meStartTickets.set(ticket, { expiresAt: now + MELHOR_ENVIO_TICKET_TTL_MS });
  return ticket;
}

function consumeMelhorEnvioStartTicket(ticket) {
  if (typeof ticket !== 'string' || ticket.length < 32 || ticket.length > 128) {
    return false;
  }
  const entry = meStartTickets.get(ticket);
  if (!entry) return false;
  meStartTickets.delete(ticket); // Single-use
  return entry.expiresAt > Date.now();
}

function saveMelhorEnvioSession(sessionId, tokenPayload) {
  const cleanAccessToken =
    typeof tokenPayload?.access_token === 'string'
      ? tokenPayload.access_token.trim()
      : '';
  if (!cleanAccessToken) {
    console.error(
      '[MELHOR_ENVIO_SESSION] Recusado salvar sessão em memória com access_token vazio.'
    );
    return false;
  }
  const now = Date.now();
  for (const [key, entry] of meSessions.entries()) {
    if (entry.expiresAt <= now && !entry.refreshToken) meSessions.delete(key);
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
    accessToken: cleanAccessToken,
    refreshToken:
      typeof tokenPayload.refresh_token === 'string' && tokenPayload.refresh_token.trim()
        ? tokenPayload.refresh_token.trim()
        : null,
    tokenType:
      typeof tokenPayload.token_type === 'string'
        ? tokenPayload.token_type
        : 'Bearer',
    expiresAt: now + ttlMs,
    sandbox: isMelhorEnvioSandbox(),
  });
  globalOAuthStore.__melhorEnvioActiveSessionId = sessionId;
  return true;
}

function getMelhorEnvioSessionRaw(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  return meSessions.get(sessionId) || null;
}

function getMelhorEnvioSession(sessionId) {
  const entry = getMelhorEnvioSessionRaw(sessionId);
  if (!entry) return null;
  if (!entry.accessToken || !String(entry.accessToken).trim()) {
    meSessions.delete(sessionId);
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    meSessions.delete(sessionId);
    if (globalOAuthStore.__melhorEnvioActiveSessionId === sessionId) {
      globalOAuthStore.__melhorEnvioActiveSessionId = null;
    }
    return null;
  }
  return entry;
}

function getActiveMelhorEnvioSessionRaw(req) {
  const cookies = parseCookies(req?.headers?.cookie);
  const cookieEntry = getMelhorEnvioSessionRaw(cookies[MELHOR_ENVIO_SESSION_COOKIE]);
  if (cookieEntry) return cookieEntry;
  const activeId = globalOAuthStore.__melhorEnvioActiveSessionId;
  return activeId ? getMelhorEnvioSessionRaw(activeId) : null;
}

async function resolveActiveMelhorEnvioSessionWithReason(req) {
  const sandbox = isMelhorEnvioSandbox();
  const inMemory = getActiveMelhorEnvioSessionRaw(req);
  if (inMemory && Boolean(inMemory.sandbox) === sandbox) {
    if (inMemory.expiresAt > Date.now() && inMemory.accessToken) {
      return { session: inMemory, reason: null };
    }
    if (inMemory.refreshToken) {
      const refreshed = await refreshMelhorEnvioSession(inMemory);
      if (refreshed) return { session: refreshed, reason: null };
      return { session: null, reason: 'refresh_failed' };
    }
  } else if (inMemory && Boolean(inMemory.sandbox) !== sandbox) {
    console.error(
      `[MELHOR_ENVIO_SESSION] Sessão em memória é de outro ambiente (tokenSandbox=${Boolean(inMemory.sandbox)}, envSandbox=${sandbox}). Verificando banco.`
    );
  }

  try {
    const blob = await db.getStoreSetting(MELHOR_ENVIO_TOKEN_KEY);
    if (!blob) {
      return { session: null, reason: 'not_connected' };
    }
    const restored = decryptMeTokenPayload(blob);
    if (!restored) {
      console.error(
        '[MELHOR_ENVIO_SESSION] Token salvo no banco não pôde ser descriptografado (verifique se MELHOR_ENVIO_CLIENT_SECRET mudou ou reconecte a conta no Painel Admin).'
      );
      return { session: null, reason: 'decrypt_failed' };
    }
    if (Boolean(restored.sandbox) !== sandbox) {
      console.error(
        `[MELHOR_ENVIO_SESSION] Token salvo no banco pertence ao ambiente ${restored.sandbox ? 'SANDBOX' : 'PRODUÇÃO'}, mas MELHOR_ENVIO_SANDBOX está como ${sandbox}. Reconecte a conta no Painel Admin.`
      );
      return { session: null, reason: 'sandbox_mismatch' };
    }
    if (restored.expiresAt <= Date.now()) {
      console.error(
        '[MELHOR_ENVIO_SESSION] Token salvo no banco está expirado — tentando renovar via refresh_token.'
      );
      const refreshed = await refreshMelhorEnvioSession(restored);
      if (refreshed) return { session: refreshed, reason: null };
      return { session: null, reason: 'expired' };
    }
    const sid = globalOAuthStore.__melhorEnvioActiveSessionId || crypto.randomBytes(32).toString('hex');
    meSessions.set(sid, restored);
    globalOAuthStore.__melhorEnvioActiveSessionId = sid;
    return { session: restored, reason: null };
  } catch (err) {
    console.error(
      '[MELHOR_ENVIO_SESSION] Erro ao ler token salvo no banco:',
      err?.message || err
    );
    return { session: null, reason: 'db_error' };
  }
}

async function resolveActiveMelhorEnvioSession(req) {
  const { session } = await resolveActiveMelhorEnvioSessionWithReason(req);
  return session;
}

const MELHOR_ENVIO_SENDER_KEY = 'melhorenvio_sender';
const VALID_BR_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

function normalizeSenderInputObject(raw) {
  if (!raw || typeof raw !== 'object') return {};
  return {
    name: raw.name ?? raw.company_name ?? '',
    phone: raw.phone ?? '',
    email: raw.email ?? '',
    document: raw.document ?? raw.company_document ?? raw.cpf ?? raw.cnpj ?? '',
    address: raw.address ?? raw.street ?? '',
    number: raw.number ?? '',
    complement: raw.complement ?? '',
    district: raw.district ?? raw.neighborhood ?? '',
    city: raw.city ?? '',
    stateAbbr: raw.stateAbbr ?? raw.state_abbr ?? raw.state ?? '',
    postalCode: raw.postalCode ?? raw.postal_code ?? raw.cep ?? '',
  };
}

function validateSenderFields(raw) {
  const src = normalizeSenderInputObject(raw);
  const name = sanitizeText(src.name, 80);
  const phone = normalizePhoneDigits(src.phone);
  const email = normalizeEmail(src.email);
  const doc = normalizeDocumentDigits(src.document);
  const address = sanitizeText(src.address, 120);
  const number = sanitizeText(src.number, 20);
  const complement = sanitizeText(src.complement, 60);
  const district = sanitizeText(src.district, 80);
  const city = sanitizeText(src.city, 80);
  const stateAbbr = sanitizeText(src.stateAbbr, 2).toUpperCase();
  const postalCode = normalizeCep(src.postalCode);

  const missingFields = [];
  if (!name) missingFields.push('nome/loja');
  if (!doc) missingFields.push('CPF/CNPJ válido');
  if (!email) missingFields.push('e-mail válido');
  if (!phone) missingFields.push('telefone com DDD');
  if (!postalCode) missingFields.push('CEP de 8 dígitos');
  if (!address) missingFields.push('rua/avenida');
  if (!number) missingFields.push('número');
  if (!district) missingFields.push('bairro');
  if (!city) missingFields.push('cidade');
  if (!VALID_BR_UFS.has(stateAbbr)) missingFields.push('UF válida');

  if (missingFields.length > 0) {
    return { sender: null, missingFields };
  }

  return {
    sender: {
      name,
      phone,
      email,
      document: doc,
      address,
      number,
      complement,
      district,
      city,
      stateAbbr,
      postalCode,
    },
    missingFields: [],
  };
}

function normalizeSenderForStorage(raw) {
  return validateSenderFields(raw).sender;
}

function toMelhorEnvioParty(party) {
  if (!party) return null;
  const doc = normalizeDocumentDigits(party.document);
  if (!doc) return null;
  const isCnpj = doc.length === 14;
  return {
    name: sanitizeText(party.name, 80),
    phone: normalizePhoneDigits(party.phone),
    email: sanitizeText(party.email, 100),
    document: isCnpj ? '' : doc,
    company_document: isCnpj ? doc : '',
    address: sanitizeText(party.address, 120),
    number: sanitizeText(party.number, 20),
    complement: sanitizeText(party.complement, 60),
    district: sanitizeText(party.district, 80),
    city: sanitizeText(party.city, 80),
    state_abbr: sanitizeText(party.stateAbbr, 2).toUpperCase(),
    postal_code: normalizeCep(party.postalCode),
  };
}

function normalizeRecipientSnapshot(raw, fallbackCity = '') {
  if (!raw || typeof raw !== 'object') return null;
  const cityRaw = sanitizeText(raw.city || fallbackCity, 80);
  let city = cityRaw;
  let stateAbbr = sanitizeText(raw.stateAbbr, 2).toUpperCase();
  if (!stateAbbr && cityRaw.includes('-')) {
    const parts = cityRaw.split('-');
    const maybeUf = parts[parts.length - 1].trim().toUpperCase();
    if (VALID_BR_UFS.has(maybeUf)) {
      stateAbbr = maybeUf;
      city = parts.slice(0, -1).join('-').trim();
    }
  }
  return {
    name: sanitizeText(raw.name, 100),
    phone: normalizePhoneDigits(raw.phone),
    email: sanitizeText(raw.email, 120),
    document: normalizeDocumentDigits(raw.document),
    address: sanitizeText(raw.address, 140),
    number: sanitizeText(raw.number, 20),
    complement: sanitizeText(raw.complement, 60),
    district: sanitizeText(raw.district, 80),
    city,
    stateAbbr: VALID_BR_UFS.has(stateAbbr) ? stateAbbr : '',
    postalCode: normalizeCep(raw.postalCode),
  };
}

const SHIPPING_PACKAGES_KEY = 'shipping_packages_v1';

// Initial per-variation shipping dimensions (single source of truth persisted in store_settings)
const DEFAULT_SHIPPING_PACKAGES = {
  'veludo-20': { weight: 1.5, length: 44, width: 28, height: 18 },
  'veludo-30': { weight: 2.2, length: 44, width: 30, height: 24 },
  'veludo-50': { weight: 3.6, length: 46, width: 32, height: 32 },
  'veludo-100': { weight: 7.2, length: 50, width: 36, height: 45 },
  'madeira-20': { weight: 3.0, length: 46, width: 30, height: 28 },
  'madeira-30': { weight: 4.5, length: 48, width: 32, height: 38 },
  'madeira-50': { weight: 7.5, length: 50, width: 35, height: 50 },
  'plastico-20': { weight: 1.08, length: 42, width: 24, height: 12 },
  'plastico-30': { weight: 1.58, length: 42, width: 24, height: 16 },
  'plastico-50': { weight: 2.6, length: 44, width: 26, height: 24 },
  'plastico-100': { weight: 5.1, length: 48, width: 30, height: 36 },
  'infantil-20': { weight: 1.08, length: 42, width: 24, height: 12 },
};

function parseShippingNumber(raw, min, max, label) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const normalized = String(raw).trim().replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < min || num > max) {
    return {
      ok: false,
      error: `${label} inválido(a). Informe um valor entre ${min} e ${max}.`,
    };
  }
  return { ok: true, value: Number(num.toFixed(3)) };
}

function isValidShippingPackageSpec(spec) {
  if (!spec || typeof spec !== 'object') return false;
  const w = Number(spec.weight);
  const l = Number(spec.length);
  const wi = Number(spec.width);
  const h = Number(spec.height);
  return (
    Number.isFinite(w) && w >= 0.05 && w <= 100 &&
    Number.isFinite(l) && l >= 1 && l <= 200 &&
    Number.isFinite(wi) && wi >= 1 && wi <= 200 &&
    Number.isFinite(h) && h >= 1 && h <= 200
  );
}

function getCatalogVariationsList() {
  const list = [];
  for (const [productId, kits] of Object.entries(OFFICIAL_KIT_CATALOG)) {
    const productName = PRODUCT_NAMES[productId] || productId;
    for (const [kitId, kit] of Object.entries(kits)) {
      list.push({
        productId,
        productName,
        kitId,
        label: kit.label,
        units: kit.units,
        price: kit.price,
      });
    }
  }
  return list;
}

async function getNormalizedShippingPackagesPayload() {
  let saved = null;
  try {
    saved = await db.getStoreSetting(SHIPPING_PACKAGES_KEY);
  } catch {
    saved = null;
  }
  const savedItems =
    saved && typeof saved === 'object' && saved.items && typeof saved.items === 'object'
      ? saved.items
      : saved && typeof saved === 'object' && !Array.isArray(saved)
      ? saved
      : {};
  const updatedAt = typeof saved?.updatedAt === 'string' ? saved.updatedAt : null;

  const packages = {};
  const variations = getCatalogVariationsList().map((v) => {
    const hasSaved = Object.prototype.hasOwnProperty.call(savedItems, v.kitId);
    const source = hasSaved ? savedItems[v.kitId] : DEFAULT_SHIPPING_PACKAGES[v.kitId];
    const cleanVal = (raw, min, max) => {
      if (raw === null || raw === undefined || String(raw).trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= min && n <= max ? Number(n.toFixed(3)) : null;
    };
    const weight = source ? cleanVal(source.weight, 0.05, 100) : null;
    const length = source ? cleanVal(source.length, 1, 200) : null;
    const width = source ? cleanVal(source.width, 1, 200) : null;
    const height = source ? cleanVal(source.height, 1, 200) : null;
    const configured = isValidShippingPackageSpec({ weight, length, width, height });
    const entry = {
      productId: v.productId,
      productName: v.productName,
      kitId: v.kitId,
      label: v.label,
      units: v.units,
      weight,
      length,
      width,
      height,
      configured,
    };
    packages[v.kitId] = entry;
    return entry;
  });

  return { packages, variations, updatedAt };
}

async function getNormalizedShippingPackagesMap() {
  const { packages } = await getNormalizedShippingPackagesPayload();
  return packages;
}

function buildPackageFromOrderItems(rawItems, packagesMap = DEFAULT_SHIPPING_PACKAGES, priceResolver = null) {
  const validItems = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : [{ productId: 'veludo', kitId: 'veludo-10', qty: 1 }];

  let totalWeight = 0;
  let totalValue = 0;
  let maxLength = 0;
  let maxWidth = 0;
  let maxItemHeight = 0;
  let sumHeight = 0;
  let totalLineQty = 0;
  let singleSpec = null;

  for (const it of validItems) {
    const productId = it?.productId;
    if (
      productId !== 'veludo' &&
      productId !== 'madeira' &&
      productId !== 'plastico' &&
      productId !== 'infantil'
    ) {
      return {
        ok: false,
        error: 'Produto inválido no cálculo de frete.',
        missingVariation: null,
      };
    }
    const kitId = sanitizeText(it?.kitId, 40);
    const kit = OFFICIAL_KIT_CATALOG[productId]?.[kitId];
    if (!kit) {
      return {
        ok: false,
        error: 'Variação de produto inválida no cálculo de frete.',
        missingVariation: null,
      };
    }
    const qtyRaw = Number(it?.qty);
    const qty = Number.isInteger(qtyRaw) && qtyRaw > 0 ? Math.min(qtyRaw, 50) : 1;
    const productName = PRODUCT_NAMES[productId] || productId;
    const spec = packagesMap?.[kitId];

    if (!isValidShippingPackageSpec(spec)) {
      return {
        ok: false,
        error: `A variação "${productName} — ${kit.label}" está sem peso ou medidas cadastrados. Cadastre no Painel Admin antes de calcular o frete.`,
        missingVariation: {
          productId,
          kitId,
          label: `${productName} — ${kit.label}`,
        },
      };
    }

    const w = Number(spec.weight);
    const l = Number(spec.length);
    const wi = Number(spec.width);
    const h = Number(spec.height);
    const unitPrice =
      typeof priceResolver === 'function'
        ? priceResolver(productId, kitId, kit.price)
        : Number(it?.price) > 0
        ? Number(it.price)
        : kit.price;

    totalWeight += w * qty;
    totalValue += unitPrice * qty;
    maxLength = Math.max(maxLength, l);
    maxWidth = Math.max(maxWidth, wi);
    maxItemHeight = Math.max(maxItemHeight, h);
    sumHeight += h * qty;
    totalLineQty += qty;
    singleSpec = { weight: w, length: l, width: wi, height: h };
  }

  let length;
  let width;
  let height;

  if (totalLineQty === 1 && singleSpec) {
    // Exact variation dimensions with zero rounding distortion
    length = Number(singleSpec.length);
    width = Number(singleSpec.width);
    height = Number(singleSpec.height);
  } else {
    let packLength = maxLength;
    let packWidth = maxWidth;
    let packHeight = sumHeight;

    // Place stacks side-by-side when vertical height exceeds 100 cm so box stays valid
    if (packHeight > 100) {
      let cols = 1;
      while (packHeight > 100 && maxWidth * (cols + 1) <= 200) {
        cols += 1;
        packHeight = Math.max(maxItemHeight, Math.ceil(sumHeight / cols));
      }
      packWidth = Math.min(200, Math.ceil(maxWidth * cols));

      if (packHeight > 100) {
        let rows = 1;
        const baseHeightAfterCols = Math.ceil(sumHeight / cols);
        while (packHeight > 100 && maxLength * (rows + 1) <= 200) {
          rows += 1;
          packHeight = Math.max(maxItemHeight, Math.ceil(baseHeightAfterCols / rows));
        }
        packLength = Math.min(200, Math.ceil(maxLength * rows));
      }
    }

    if (packLength > 200 || packWidth > 200 || packHeight > 200) {
      return {
        ok: false,
        error:
          'As medidas combinadas deste pedido excedem o limite máximo de 200 cm por pacote. Reduza a quantidade para calcular o frete.',
        missingVariation: null,
      };
    }

    length = Math.ceil(packLength);
    width = Math.ceil(packWidth);
    height = Math.max(Math.ceil(maxItemHeight), Math.ceil(packHeight));
  }

  const weight = Number(totalWeight.toFixed(3));
  if (!Number.isFinite(weight) || weight < 0.05 || weight > 100) {
    return {
      ok: false,
      error:
        'O peso total deste pedido excede o limite suportado para cotação automática (0,05 kg a 100 kg).',
      missingVariation: null,
    };
  }

  return {
    ok: true,
    pkg: {
      width,
      height,
      length,
      weight,
      insuranceValue: Number(Math.max(1, Math.min(50000, totalValue)).toFixed(2)),
      quantity: 1,
    },
  };
}

function estimatePackageFromOrderItems(rawItems, packagesMap = DEFAULT_SHIPPING_PACKAGES) {
  const result = buildPackageFromOrderItems(rawItems, packagesMap);
  if (result.ok) {
    return result.pkg;
  }
  return {
    width: 0,
    height: 0,
    length: 0,
    weight: 0,
    insuranceValue: 0,
    quantity: 1,
    missingShippingSpec: true,
    missingError: result.error,
  };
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
  plastico: 'Cabide de Plástico Preto',
  infantil: 'Cabides Infantis',
};

const usesPlasticoShippingRule = (productId) =>
  productId === 'plastico' || productId === 'infantil';

function roundMoneyCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

// Faixa oficial dos Correios para TODO o estado de São Paulo: 01000-000 a 19999-999
function isSaoPauloCep(rawCep) {
  const digits = normalizeCep(rawCep);
  return digits.length === 8 && (digits[0] === '0' || digits[0] === '1');
}

function getEstadoFromCepPrefix(rawCep) {
  const digits = normalizeCep(rawCep);
  if (digits.length !== 8) return null;
  if (digits[0] === '0' || digits[0] === '1') return 'SP';
  return 'OUTRO';
}

function resolveIsSaoPauloDestination(postalCode, stateAbbr) {
  const uf = String(stateAbbr || '').trim().toUpperCase();
  const cepIsSp = isSaoPauloCep(postalCode);
  // Se o CEP não for de SP, nunca conceder frete grátis de SP mesmo que o cliente troque a UF manualmente
  if (!cepIsSp) return false;
  // Se a UF informada no endereço divergir de SP, prevalece o estado não-SP por segurança
  if (/^[A-Z]{2}$/.test(uf) && uf !== 'SP') return false;
  return true;
}

function getPlasticoCartSummary(items, packagesMap = DEFAULT_SHIPPING_PACKAGES) {
  let hasPlastico = false;
  let hasPlasticoModel = false;
  let hasInfantilModel = false;
  let hasOtherProducts = false;
  let maxPlasticoUnits = 0;
  let plasticoWeight = 0;
  let otherWeight = 0;

  const list = Array.isArray(items) ? items : [];
  for (const it of list) {
    const productId = it?.productId;
    const kitId = sanitizeText(it?.kitId, 40);
    const qtyRaw = Number(it?.qty);
    const qty = Number.isInteger(qtyRaw) && qtyRaw > 0 ? Math.min(qtyRaw, 50) : 1;
    const kit = OFFICIAL_KIT_CATALOG[productId]?.[kitId];
    const spec = packagesMap?.[kitId] || DEFAULT_SHIPPING_PACKAGES[kitId];
    const weight = Number(spec?.weight);
    const itemWeight = Number.isFinite(weight) && weight > 0 ? weight * qty : 0;

    if (usesPlasticoShippingRule(productId)) {
      hasPlastico = true;
      if (productId === 'plastico') hasPlasticoModel = true;
      if (productId === 'infantil') hasInfantilModel = true;
      if (kit?.units && kit.units > maxPlasticoUnits) {
        maxPlasticoUnits = kit.units;
      }
      plasticoWeight += itemWeight;
    } else if (productId === 'veludo' || productId === 'madeira') {
      hasOtherProducts = true;
      otherWeight += itemWeight;
    }
  }

  const totalWeight = plasticoWeight + otherWeight;
  const isMixed = hasPlastico && hasOtherProducts;
  const plasticoShareRatio = !hasPlastico
    ? 0
    : !hasOtherProducts
    ? 1
    : totalWeight > 0
    ? plasticoWeight / totalWeight
    : 0;

  return {
    hasPlastico,
    hasOtherProducts,
    isMixed,
    maxPlasticoUnits,
    plasticoWeight: Number(plasticoWeight.toFixed(3)),
    otherWeight: Number(otherWeight.toFixed(3)),
    totalWeight: Number(totalWeight.toFixed(3)),
    plasticoShareRatio,
  };
}

function calculatePlasticoShippingBreakdown({
  realShipping,
  items,
  packagesMap = DEFAULT_SHIPPING_PACKAGES,
  postalCode,
  stateAbbr = '',
}) {
  const realPrice = roundMoneyCents(Math.max(0, Number(realShipping) || 0));
  const summary = getPlasticoCartSummary(items, packagesMap);
  const isSp = resolveIsSaoPauloDestination(postalCode, stateAbbr);

  if (!summary.hasPlastico) {
    return {
      ...summary,
      isSp,
      realShipping: realPrice,
      plasticoRealShare: 0,
      chargedPrice: 0,
      absorbedPrice: realPrice,
      hasDiscount: realPrice > 0,
      discountPct: realPrice > 0 ? 100 : 0,
      ruleCode: 'other_free',
      ruleLabel: 'Frete grátis para todo o Brasil',
    };
  }

  const plasticoRealShare = summary.isMixed
    ? roundMoneyCents(realPrice * summary.plasticoShareRatio)
    : realPrice;

  const ruleSubject =
    summary.hasInfantilModel && !summary.hasPlasticoModel
      ? 'Cabides Infantis'
      : summary.hasInfantilModel && summary.hasPlasticoModel
      ? 'itens com frete calculado'
      : 'Cabide de Plástico Preto';
  const ruleSubjectShort =
    summary.hasInfantilModel && !summary.hasPlasticoModel
      ? 'infantil'
      : summary.hasInfantilModel && summary.hasPlasticoModel
      ? 'plástico/infantil'
      : 'plástico';

  let chargedPrice = plasticoRealShare;
  let ruleCode = summary.isMixed ? 'mixed_full' : 'full';
  let ruleLabel = summary.isMixed
    ? `Frete proporcional ao ${ruleSubject}`
    : '';
  let discountPct = 0;

  if (summary.maxPlasticoUnits <= 10) {
    chargedPrice = plasticoRealShare;
    ruleCode = summary.isMixed ? 'mixed_full' : 'full';
    ruleLabel = summary.isMixed
      ? `Frete proporcional ao ${ruleSubject} (veludo/madeira grátis)`
      : 'Frete integral (kit de 10 unidades)';
    discountPct = 0;
  } else if (summary.maxPlasticoUnits >= 20 && summary.maxPlasticoUnits < 100) {
    if (isSp) {
      chargedPrice = 0;
      ruleCode = 'sp_free';
      ruleLabel = 'Frete grátis para São Paulo';
      discountPct = 100;
    } else {
      chargedPrice = roundMoneyCents(plasticoRealShare * 0.6);
      ruleCode = 'discount_40';
      ruleLabel = summary.isMixed
        ? `Frete com 40% de desconto na parte do ${ruleSubjectShort}`
        : 'Frete com 40% de desconto';
      discountPct = 40;
    }
  } else if (summary.maxPlasticoUnits >= 100) {
    if (isSp) {
      chargedPrice = 0;
      ruleCode = 'sp_free';
      ruleLabel = 'Frete grátis para São Paulo';
      discountPct = 100;
    } else {
      chargedPrice = 9.9;
      ruleCode = 'fixed_990';
      ruleLabel = summary.isMixed
        ? 'Frete fixo de R$ 9,90 na parte do plástico (fora de SP)'
        : 'Frete fixo de R$ 9,90 para fora de SP';
      discountPct =
        plasticoRealShare > 9.9
          ? Math.round((1 - 9.9 / plasticoRealShare) * 100)
          : 0;
    }
  }

  chargedPrice = roundMoneyCents(chargedPrice);
  const absorbedPrice = roundMoneyCents(Math.max(0, realPrice - chargedPrice));
  const hasDiscount = chargedPrice < realPrice - 0.004;

  return {
    ...summary,
    plasticoShareRatio: Number(summary.plasticoShareRatio.toFixed(4)),
    isSp,
    realShipping: realPrice,
    plasticoRealShare,
    chargedPrice,
    absorbedPrice,
    hasDiscount,
    discountPct,
    ruleCode,
    ruleLabel,
  };
}

// Authoritative product & kit pricing catalog (prevents client-side price tampering)
const OFFICIAL_KIT_CATALOG = {
  veludo: {
    'veludo-20': { units: 20, price: 89.9, label: 'Kit 20 unidades' },
    'veludo-30': { units: 30, price: 124.9, label: 'Kit 30 unidades' },
    'veludo-50': { units: 50, price: 189.9, label: 'Kit 50 unidades' },
    'veludo-100': { units: 100, price: 349.9, label: 'Kit 100 unidades' },
  },
  madeira: {
    'madeira-20': { units: 20, price: 154.9, label: 'Kit 20 unidades' },
    'madeira-30': { units: 30, price: 219.9, label: 'Kit 30 unidades' },
    'madeira-50': { units: 50, price: 339.9, label: 'Kit 50 unidades' },
  },
  plastico: {
    'plastico-20': { units: 20, price: 29.9, label: 'Kit 20 unidades' },
    'plastico-30': { units: 30, price: 42.9, label: 'Kit 30 unidades' },
    'plastico-50': { units: 50, price: 67.9, label: 'Kit 50 unidades' },
    'plastico-100': { units: 100, price: 124.9, label: 'Kit 100 unidades' },
  },
  infantil: {
    'infantil-20': { units: 20, price: 29.9, label: 'Kit 20 unidades' },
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

const CUSTOMER_REVIEWS_V2_KEY = 'customer_reviews_v2';
const MAX_REVIEW_PHOTO_BYTES = 1_500_000;
const VALID_REVIEW_STATUSES = new Set(['pending', 'approved', 'rejected']);

function sanitizeReviewPhotoDataUrl(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: '' };
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Formato de foto inválido.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: '' };
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Envie uma foto válida em JPG, PNG ou WebP.' };
  }
  const mime = match[1];
  const base64Data = match[2];
  let buf;
  try {
    buf = Buffer.from(base64Data, 'base64');
  } catch {
    return { ok: false, error: 'Não foi possível ler a imagem enviada.' };
  }
  if (buf.length < 16 || buf.length > MAX_REVIEW_PHOTO_BYTES) {
    return { ok: false, error: 'A foto deve ter no máximo 1,5 MB.' };
  }
  // Verify actual image magic bytes so non-image payloads cannot spoof MIME headers
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp =
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP';
  if (
    (mime === 'image/jpeg' && !isJpeg) ||
    (mime === 'image/png' && !isPng) ||
    (mime === 'image/webp' && !isWebp)
  ) {
    return { ok: false, error: 'O arquivo enviado não corresponde a uma imagem válida.' };
  }
  return { ok: true, value: `data:${mime};base64,${base64Data}` };
}

async function loadModeratedReviews() {
  const raw = await db.getStoreSetting(CUSTOMER_REVIEWS_V2_KEY);
  return Array.isArray(raw) ? raw : [];
}

async function saveModeratedReviews(list) {
  const trimmed = Array.isArray(list) ? list.slice(0, 500) : [];
  await db.setStoreSetting(CUSTOMER_REVIEWS_V2_KEY, trimmed);
  return trimmed;
}

function summarizeModerationCounts(list) {
  const counts = { pending: 0, approved: 0, rejected: 0, total: list.length };
  for (const r of list) {
    if (r.status === 'approved') counts.approved += 1;
    else if (r.status === 'rejected') counts.rejected += 1;
    else counts.pending += 1;
  }
  return counts;
}

const WHATSAPP_CLICKS_KEY = 'whatsapp_clicks_v1';
const FLASH_SALE_CONFIG_KEY = 'flash_sale_config_v1';

const CORA_PAYMENTS_KEY = 'cora_payments_v1';
const CORA_WEBHOOK_EVENTS_KEY = 'cora_webhook_events_v1';
const MAX_STORED_CORA_WEBHOOK_EVENTS = 1000;
const CORA_POLL_SYNC_COOLDOWN_MS = 10_000;

async function loadCoraPaymentsMap() {
  try {
    const raw = await db.getStoreSetting(CORA_PAYMENTS_KEY);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

async function saveCoraPaymentRecord(orderCode, record) {
  const map = await loadCoraPaymentsMap();
  map[orderCode] = record;
  await db.setStoreSetting(CORA_PAYMENTS_KEY, map);
  return record;
}

async function findCoraPaymentByInvoiceId(invoiceId) {
  if (!invoiceId) return null;
  const map = await loadCoraPaymentsMap();
  for (const [orderCode, rec] of Object.entries(map)) {
    if (rec && rec.coraInvoiceId === invoiceId) {
      return { orderCode, record: rec };
    }
  }
  return null;
}

async function loadCoraWebhookEvents() {
  try {
    const raw = await db.getStoreSetting(CORA_WEBHOOK_EVENTS_KEY);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function hasProcessedCoraWebhookEvent(eventId) {
  if (!eventId) return false;
  const events = await loadCoraWebhookEvents();
  return events.some((e) => e && e.id === eventId);
}

async function markCoraWebhookEventProcessed(eventId, eventType, resourceId) {
  if (!eventId) return;
  const events = await loadCoraWebhookEvents();
  if (events.some((e) => e && e.id === eventId)) return;
  events.unshift({
    id: String(eventId).slice(0, 120),
    type: String(eventType || '').slice(0, 60),
    resourceId: String(resourceId || '').slice(0, 120),
    processedAt: new Date().toISOString(),
  });
  await db.setStoreSetting(
    CORA_WEBHOOK_EVENTS_KEY,
    events.slice(0, MAX_STORED_CORA_WEBHOOK_EVENTS)
  );
}

// Optional hook registered inside createServer to send paid orders to Melhor Envio cart (never buys labels)
let onOrderPaidMelhorEnvioHook = null;
const activeCoraSyncLocks = new Set();
const CORA_AUTO_POLL_INTERVAL_MS = 60_000;
const CORA_AUTO_POLL_INITIAL_DELAY_MS = 15_000;
const CORA_AUTO_POLL_MIN_COOLDOWN_MS = 45_000;
const CORA_AUTO_POLL_MAX_PER_CYCLE = 15;
const CORA_AUTO_POLL_MAX_AGE_MS =
  (Number(process.env.CORA_AUTO_POLL_MAX_AGE_HOURS) > 0
    ? Number(process.env.CORA_AUTO_POLL_MAX_AGE_HOURS)
    : 72) *
  60 *
  60 *
  1000;

async function verifyAndSyncCoraOrder(orderCode, { expectedInvoiceId = null } = {}) {
  if (activeCoraSyncLocks.has(orderCode)) {
    return { ok: false, reason: 'sync_in_progress', order: null, payment: null };
  }
  activeCoraSyncLocks.add(orderCode);
  try {
  const order = await db.findOrderByCode(orderCode);
  if (!order) {
    return { ok: false, reason: 'order_not_found', order: null, payment: null };
  }
  const map = await loadCoraPaymentsMap();
  const payment = map[orderCode] || null;
  if (!payment?.coraInvoiceId) {
    return { ok: false, reason: 'no_cora_invoice', order, payment };
  }
  if (expectedInvoiceId && payment.coraInvoiceId !== expectedInvoiceId) {
    return { ok: false, reason: 'invoice_mismatch', order, payment };
  }

  // Already confirmed paid/delivered or cancelled — idempotent return (never overwrite cancelled orders)
  if (order.status === 'paid' || order.status === 'delivered') {
    return { ok: true, alreadyPaid: true, order, payment };
  }
  if (order.status === 'cancelled') {
    return { ok: true, cancelled: true, order, payment };
  }

  const invoice = await getCoraInvoice(payment.coraInvoiceId);
  const expectedAmountCents = Math.round(Number(order.total) * 100);
  const nowIso = new Date().toISOString();

  const updatedPayment = {
    ...payment,
    rawStatus: invoice.status,
    lastCheckedAt: nowIso,
    emv: payment.emv || invoice.emv || null,
    bankSlip: payment.bankSlip || invoice.bankSlip || null,
  };

  if (invoice.status === 'PAID') {
    const idMatches = invoice.id === payment.coraInvoiceId;
    const codeMatches = invoice.code === order.code;
    const amountMatches =
      Number.isFinite(invoice.totalAmountCents) &&
      invoice.totalAmountCents === expectedAmountCents;

    if (!idMatches || !codeMatches || !amountMatches) {
      console.error('Cora payment verification mismatch for order', {
        orderCode: order.code,
        idMatches,
        codeMatches,
        amountMatches,
      });
      updatedPayment.verificationError = 'mismatch';
      await saveCoraPaymentRecord(order.code, updatedPayment);
      return { ok: false, reason: 'verification_mismatch', order, payment: updatedPayment };
    }

    updatedPayment.status = 'paid';
    updatedPayment.paidAt = invoice.paidAt || nowIso;
    updatedPayment.verificationError = null;
    await saveCoraPaymentRecord(order.code, updatedPayment);
    const updatedOrder = await db.updateOrderStatus(order.code, 'paid');
    console.log(
      '[CORA_PAYMENT_CONFIRMED]',
      JSON.stringify({
        orderCode: order.code,
        invoiceId: payment.coraInvoiceId,
        paymentMethod: payment.paymentMethod || 'PIX',
        amountCents: invoice.totalAmountCents,
        env: payment.env,
      })
    );
    if (typeof onOrderPaidMelhorEnvioHook === 'function') {
      try {
        await onOrderPaidMelhorEnvioHook(order.code);
      } catch (meErr) {
        console.error(
          '[MELHOR_ENVIO_AUTO_CART_ERROR]',
          JSON.stringify({
            orderCode: order.code,
            message: meErr?.message || String(meErr),
          })
        );
      }
    }
    return {
      ok: true,
      alreadyPaid: false,
      markedPaid: true,
      order: updatedOrder || { ...order, status: 'paid' },
      payment: updatedPayment,
    };
  }

  if (invoice.status === 'CANCELLED') {
    updatedPayment.status = 'cancelled';
  }
  await saveCoraPaymentRecord(order.code, updatedPayment);
  return { ok: true, markedPaid: false, order, payment: updatedPayment };
  } finally {
    activeCoraSyncLocks.delete(orderCode);
  }
}
const ALLOWED_CLICK_PRODUCTS = new Set(['veludo', 'madeira', 'plastico', 'infantil', 'oferta_relampago']);
const CLICK_RETENTION_MS = 35 * 24 * 60 * 60 * 1000;
const MAX_STORED_CLICKS = 25000;
const FLASH_SALE_NORMAL_PRICES = {
  veludo: 119.9,
  madeira: 129.9,
};
const FLASH_SALE_DEFAULTS = {
  enabled: true,
  veludoPrice: 89.9,
  madeiraPrice: 99.9,
  endsAt: null,
  updatedAt: null,
};

function getBrazilDayStartMs(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  // America/Sao_Paulo is UTC-03:00 (no DST since 2019)
  return Date.UTC(y, m - 1, d, 3, 0, 0, 0);
}

function emptyClickBucket() {
  return { veludo: 0, madeira: 0, plastico: 0, oferta_relampago: 0, total: 0 };
}

function computeWhatsAppSummary(events, nowMs = Date.now()) {
  const todayStart = getBrazilDayStartMs(nowMs);
  const sevenDaysStart = nowMs - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysStart = nowMs - 30 * 24 * 60 * 60 * 1000;

  const today = emptyClickBucket();
  const last7Days = emptyClickBucket();
  const last30Days = emptyClickBucket();

  if (Array.isArray(events)) {
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      const t = Number(ev.t);
      const p = ev.p;
      if (!Number.isFinite(t) || !ALLOWED_CLICK_PRODUCTS.has(p)) continue;
      if (t >= thirtyDaysStart) {
        last30Days[p] += 1;
        last30Days.total += 1;
      }
      if (t >= sevenDaysStart) {
        last7Days[p] += 1;
        last7Days.total += 1;
      }
      if (t >= todayStart) {
        today[p] += 1;
        today.total += 1;
      }
    }
  }

  return {
    today,
    last7Days,
    last30Days,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function parseOfferPrice(raw, fallback, maxAllowed) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: fallback };
  const normalized =
    typeof raw === 'string' ? raw.trim().replace(',', '.') : raw;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0 || num > maxAllowed) {
    return { ok: false, value: fallback };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

function normalizeFlashSaleState(raw, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled =
    typeof src.enabled === 'boolean' ? src.enabled : FLASH_SALE_DEFAULTS.enabled;
  const veludoCheck = parseOfferPrice(
    src.veludoPrice,
    FLASH_SALE_DEFAULTS.veludoPrice,
    FLASH_SALE_NORMAL_PRICES.veludo
  );
  const madeiraCheck = parseOfferPrice(
    src.madeiraPrice,
    FLASH_SALE_DEFAULTS.madeiraPrice,
    FLASH_SALE_NORMAL_PRICES.madeira
  );
  let endsAt = null;
  let endsAtMs = null;
  if (typeof src.endsAt === 'string' && src.endsAt.trim()) {
    const parsed = Date.parse(src.endsAt.trim());
    if (Number.isFinite(parsed)) {
      endsAt = new Date(parsed).toISOString();
      endsAtMs = parsed;
    }
  }
  const expired = Boolean(enabled && endsAtMs !== null && endsAtMs <= nowMs);
  const active = Boolean(enabled && !expired);
  return {
    enabled,
    active,
    expired,
    veludoPrice: veludoCheck.ok ? veludoCheck.value : FLASH_SALE_DEFAULTS.veludoPrice,
    madeiraPrice: madeiraCheck.ok ? madeiraCheck.value : FLASH_SALE_DEFAULTS.madeiraPrice,
    veludoNormalPrice: FLASH_SALE_NORMAL_PRICES.veludo,
    madeiraNormalPrice: FLASH_SALE_NORMAL_PRICES.madeira,
    endsAt,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : null,
    serverTime: new Date(nowMs).toISOString(),
  };
}

async function loadWhatsAppClicks() {
  const raw = await db.getStoreSetting(WHATSAPP_CLICKS_KEY);
  return Array.isArray(raw) ? raw : [];
}

async function saveWhatsAppClicks(events, nowMs = Date.now()) {
  const cutoff = nowMs - CLICK_RETENTION_MS;
  const pruned = (Array.isArray(events) ? events : [])
    .filter((ev) => ev && Number.isFinite(Number(ev.t)) && Number(ev.t) >= cutoff && ALLOWED_CLICK_PRODUCTS.has(ev.p))
    .slice(-MAX_STORED_CLICKS);
  await db.setStoreSetting(WHATSAPP_CLICKS_KEY, pruned);
  return pruned;
}

function toPublicReview(review) {
  return {
    id: review.id,
    productId: review.productId,
    productName: PRODUCT_NAMES[review.productId] || review.productName,
    rating: review.rating,
    authorName: review.authorName,
    city: review.city || '',
    comment: review.comment || '',
    ...(review.photoUrl ? { photoUrl: review.photoUrl } : {}),
    createdAt: review.createdAt,
    verified: Boolean(review.verified),
  };
}

function computeReviewStats(reviews) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  const byProduct = {
    veludo: { count: 0, sum: 0, average: 0 },
    madeira: { count: 0, sum: 0, average: 0 },
    plastico: { count: 0, sum: 0, average: 0 },
    infantil: { count: 0, sum: 0, average: 0 },
  };

  for (const r of reviews) {
    const rating = Math.min(5, Math.max(1, Number(r.rating) || 0));
    if (rating < 1) continue;
    distribution[rating] += 1;
    sum += rating;
    if (
      r.productId === 'veludo' ||
      r.productId === 'madeira' ||
      r.productId === 'plastico' ||
      r.productId === 'infantil'
    ) {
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
      plastico: {
        count: byProduct.plastico.count,
        average:
          byProduct.plastico.count > 0
            ? Number((byProduct.plastico.sum / byProduct.plastico.count).toFixed(1))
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
  const apiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 300, name: 'api' });
  const chatRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20, name: 'chat' });
  const writeRateLimiter = createRateLimiter({ windowMs: 60_000, max: 60, name: 'write' });
  const quoteRateLimiter = createRateLimiter({ windowMs: 60_000, max: 60, name: 'quote' });
  const reviewRateLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 10, name: 'review' });
  const trackClickRateLimiter = createRateLimiter({ windowMs: 60_000, max: 60, name: 'trackClick' });
  const webhookRateLimiter = createRateLimiter({ windowMs: 60_000, max: 120, name: 'webhook' });
  const authRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20, name: 'auth' });
  const loginRateLimiter = createRateLimiter({ windowMs: 5 * 60_000, max: 20, name: 'login' });
  const recentReviewDigests = new Map();
  const REVIEW_DEDUP_WINDOW_MS = 30 * 60_000;
  const MAX_PENDING_REVIEWS = 100;
  const loginAttempts = createLoginAttemptTracker({
    maxFailures: 8,
    windowMs: 10 * 60_000,
  });

  app.disable('x-powered-by');
  const rawTrustProxyHops = Number.parseInt(String(process.env.TRUST_PROXY_HOPS ?? ''), 10);
  const trustProxyHops =
    Number.isInteger(rawTrustProxyHops) && rawTrustProxyHops >= 0 && rawTrustProxyHops <= 5
      ? rawTrustProxyHops
      : 1;
  app.set('trust proxy', trustProxyHops);

  // Security headers compatible with Hostinger production and AI Studio preview iframe
  app.use(
    helmet({
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hsts: isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
      contentSecurityPolicy: isProd
        ? {
            useDefaults: false,
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                'https://www.googletagmanager.com',
                'https://connect.facebook.net',
                "'sha256-G3ELPuZ8VC6ggJhiQjy0kivXjug2NXAUoMeh3yoEvqM='",
              ],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://www.google-analytics.com',
                'https://*.google-analytics.com',
                'https://*.googletagmanager.com',
                'https://www.google.com.br',
                'https://www.facebook.com',
              ],
              mediaSrc: ["'self'", 'blob:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: [
                "'self'",
                'ws:',
                'wss:',
                'https://www.google-analytics.com',
                'https://*.google-analytics.com',
                'https://analytics.google.com',
                'https://*.analytics.google.com',
                'https://*.googletagmanager.com',
                'https://www.facebook.com',
                'https://connect.facebook.net',
              ],
              frameSrc: ["'self'", 'https://www.facebook.com'],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'", 'https://www.facebook.com'],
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
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/reviews') {
      express.json({ limit: '2mb' })(req, res, next);
      return;
    }
    express.json({ limit: '16kb' })(req, res, next);
  });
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

  // Lightweight account creation used by the review flow (no CPF/address required)
  app.post('/api/auth/register-quick', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const fullName = cleanText(req.body?.fullName, 120);
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Informe seu nome.' });
      return;
    }
    if (!email) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
      return;
    }

    try {
      const existing = await db.findCustomerByEmail(email);
      if (existing) {
        res.status(409).json({
          error: 'Já existe uma conta com este e-mail. Use a opção Entrar.',
        });
        return;
      }

      const customerId = createEntityId('cus');
      const created = await db.createCustomer(
        {
          id: customerId,
          fullName,
          email,
          phone: '',
          cpf: null,
          passwordHash: hashPassword(password),
        },
        null
      );

      const token = await issueSession(res, {
        role: 'customer',
        userId: created.id,
        email: created.email,
      });

      res.status(201).json({
        token,
        role: 'customer',
        user: toPublicCustomer(created),
        addresses: [],
      });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({
          error: 'Já existe uma conta com este e-mail. Use a opção Entrar.',
        });
        return;
      }
      console.error('Quick register error:', err?.message || err);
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

    let activeFlash = null;
    try {
      const savedFlash = await db.getStoreSetting(FLASH_SALE_CONFIG_KEY);
      activeFlash = normalizeFlashSaleState(savedFlash, Date.now());
    } catch {
      activeFlash = normalizeFlashSaleState(null, Date.now());
    }

    const resolveAuthoritativeKitPrice = (_prodId, _kId, basePrice) => {
      return basePrice;
    };

    const items = [];
    for (const item of rawItems) {
      const productId = item?.productId;
      if (
        productId !== 'veludo' &&
        productId !== 'madeira' &&
        productId !== 'plastico' &&
        productId !== 'infantil'
      ) {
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
      const authoritativePrice = resolveAuthoritativeKitPrice(
        productId,
        kitId,
        officialKit.price
      );
      const clientPrice = Number(item?.price);
      if (
        Number.isFinite(clientPrice) &&
        Math.abs(clientPrice - authoritativePrice) > 0.01
      ) {
        res.status(400).json({
          error: 'Preço divergente do catálogo oficial. Atualize a página e tente novamente.',
        });
        return;
      }
      const rawColor =
        productId === 'infantil' ? sanitizeText(String(item?.color ?? ''), 20).toLowerCase() : '';
      const validColor = rawColor === 'branco' ? 'branco' : productId === 'infantil' ? 'rosa' : '';
      const colorLabel =
        validColor === 'branco' ? 'Branco' : validColor === 'rosa' ? 'Rosa' : '';
      items.push({
        productId,
        productName: PRODUCT_NAMES[productId],
        kitId,
        label: colorLabel ? `${officialKit.label} · ${colorLabel}` : officialKit.label,
        ...(validColor ? { color: validColor } : {}),
        units: officialKit.units,
        qty,
        price: Number(authoritativePrice.toFixed(2)),
      });
    }

    const itemsSubtotal = Number(
      items.reduce((sum, it) => sum + it.price * it.qty, 0).toFixed(2)
    );
    const hasPlastico = items.some((it) => usesPlasticoShippingRule(it.productId));
    const hasOtherProducts = items.some(
      (it) => it.productId === 'veludo' || it.productId === 'madeira'
    );
    let shippingFee = 0;
    let shippingFeeLabel = '';
    let shippingBreakdown = null;
    let computedTotal = Number((itemsSubtotal + shippingFee).toFixed(2));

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

      // Store private delivery recipient snapshot separately for admin label generation (never exposed publicly)
      let recipientSnapshot = normalizeRecipientSnapshot(req.body?.recipient, city);
      if (linkedCustomerId) {
        const customer = await db.findCustomerById(linkedCustomerId);
        const addrs = await db.listAddresses(linkedCustomerId);
        const defaultAddr = addrs.find((a) => a.isDefault) || addrs[0] || null;
        if (customer) {
          recipientSnapshot = {
            name: recipientSnapshot?.name || customer.fullName || firstName,
            phone: recipientSnapshot?.phone || normalizePhoneDigits(customer.phoneRaw || customer.phone),
            email: recipientSnapshot?.email || customer.email || '',
            document: recipientSnapshot?.document || normalizeDocumentDigits(customer.cpf),
            address: recipientSnapshot?.address || defaultAddr?.street || '',
            number: recipientSnapshot?.number || defaultAddr?.number || '',
            complement: recipientSnapshot?.complement || defaultAddr?.complement || '',
            district: recipientSnapshot?.district || defaultAddr?.district || '',
            city: recipientSnapshot?.city || defaultAddr?.city || city,
            stateAbbr: recipientSnapshot?.stateAbbr || defaultAddr?.state || '',
            postalCode: recipientSnapshot?.postalCode || normalizeCep(defaultAddr?.cep),
          };
        }
      }

      const paymentMethod = String(req.body?.paymentMethod || 'PIX').trim().toUpperCase();
      if (paymentMethod !== 'PIX' && paymentMethod !== 'BANK_SLIP') {
        res.status(400).json({
          error: 'Forma de pagamento inválida. Escolha Pix ou Boleto bancário.',
        });
        return;
      }

      const selectedShipping = sanitizeShippingServiceSelection(req.body?.shippingService);
      if (hasPlastico && !selectedShipping) {
        res.status(400).json({
          error:
            'Calcule e selecione uma opção de frete pelo Melhor Envio antes de finalizar o pedido com o Cabide de Plástico Preto.',
        });
        return;
      }

      const coraStatus = getCoraPublicStatus();
      if (!coraStatus.configured) {
        console.error(
          `[CORA_CONFIG_MISSING] env=${coraStatus.env} | missing=${coraStatus.missing.join(', ')}`
        );
        res.status(503).json({
          error:
            'O pagamento online (Pix e Boleto via Banco Cora) está temporariamente indisponível porque as credenciais do servidor ainda não estão configuradas. Por favor, tente novamente mais tarde ou finalize pelo WhatsApp.',
        });
        return;
      }

      const docDigits = normalizeDocumentDigits(recipientSnapshot?.document);
      if (docDigits.length !== 11 && docDigits.length !== 14) {
        res.status(400).json({
          error:
            paymentMethod === 'BANK_SLIP'
              ? 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para emitir o boleto na Cora.'
              : 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para emitir a cobrança Pix na Cora.',
        });
        return;
      }
      const zipDigits = normalizeCep(recipientSnapshot?.postalCode);
      if (
        zipDigits.length !== 8 ||
        !recipientSnapshot?.address ||
        !recipientSnapshot?.number ||
        !recipientSnapshot?.district ||
        !recipientSnapshot?.city
      ) {
        res.status(400).json({
          error:
            'Preencha endereço completo (CEP, rua, número, bairro e cidade) para emitir a cobrança na Cora.',
        });
        return;
      }

      let validatedShippingSelection = selectedShipping;

      // Todo pedido com Cabide de Plástico Preto (avulso ou misto) exige frete real validado pelo Melhor Envio
      // e aplica a regra oficial por kit e estado diretamente no servidor (usando o CEP de entrega).
      if (hasPlastico) {
        const meCreds = getMelhorEnvioCredentials();
        const meConfigured = meCreds.clientIdPresent && meCreds.clientSecretPresent;
        const { session: meSession } = await resolveActiveMelhorEnvioSessionWithReason(req);
        let meSender = null;
        try {
          meSender = await db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY);
        } catch {
          meSender = null;
        }
        const meFromCep = normalizeCep(normalizeSenderInputObject(meSender).postalCode);
        if (!meConfigured || !meSession || !meFromCep) {
          res.status(503).json({
            error:
              'Não foi possível validar o frete pelo Melhor Envio no momento. Tente novamente em instantes.',
          });
          return;
        }
        const shippingPackagesMap = await getNormalizedShippingPackagesMap();
        const built = buildPackageFromOrderItems(
          items,
          shippingPackagesMap,
          resolveAuthoritativeKitPrice
        );
        if (!built.ok) {
          res.status(400).json({ error: built.error });
          return;
        }
        const meResult = await callMelhorEnvioApi(
          meSession,
          '/api/v2/me/shipment/calculate',
          'POST',
          {
            from: { postal_code: meFromCep },
            to: { postal_code: zipDigits },
            products: [
              {
                id: 'cabidebom-kit',
                width: built.pkg.width,
                height: built.pkg.height,
                length: built.pkg.length,
                weight: built.pkg.weight,
                insurance_value: Number(built.pkg.insuranceValue.toFixed(2)),
                quantity: built.pkg.quantity,
              },
            ],
          }
        );
        const meQuotes = meResult.ok ? extractMelhorEnvioQuotesList(meResult.data) : null;
        if (!meResult.ok || !meQuotes) {
          res.status(502).json({
            error:
              'Não foi possível confirmar o valor do frete no Melhor Envio. Recalcule o frete e tente novamente.',
          });
          return;
        }
        const validMeQuotes = meQuotes.filter((q) => {
          const p = Number(q?.custom_price ?? q?.price);
          return !q?.error && Number.isFinite(p) && p > 0;
        });
        if (validMeQuotes.length === 0) {
          res.status(400).json({
            error:
              'Nenhuma transportadora devolveu opções de frete para este CEP. Confira o CEP informado e tente novamente.',
          });
          return;
        }
        const matched = validMeQuotes.find(
          (q) => Number(q?.id) === selectedShipping.serviceId
        );
        const matchedPrice = Number(matched?.custom_price ?? matched?.price);
        if (!matched || !Number.isFinite(matchedPrice) || matchedPrice <= 0) {
          res.status(400).json({
            error:
              'A opção de frete selecionada não está mais disponível para este CEP. Recalcule o frete e escolha outra opção.',
          });
          return;
        }

        shippingBreakdown = calculatePlasticoShippingBreakdown({
          realShipping: matchedPrice,
          items,
          packagesMap: shippingPackagesMap,
          postalCode: zipDigits,
          stateAbbr: recipientSnapshot?.stateAbbr || '',
        });
        shippingFee = shippingBreakdown.chargedPrice;

        const matchedCompany = sanitizeText(matched?.company?.name, 60);
        const matchedName = sanitizeText(matched?.name, 60);
        const carrierName = `${matchedCompany} ${matchedName}`.trim() || 'Frete Melhor Envio';
        shippingFeeLabel = shippingBreakdown.ruleLabel
          ? `${carrierName} (${shippingBreakdown.ruleLabel})`
          : carrierName;
        validatedShippingSelection = {
          serviceId: Number(matched.id),
          company: matchedCompany,
          name: matchedName,
          price: shippingBreakdown.realShipping,
          realShipping: shippingBreakdown.realShipping,
          shippingFee: shippingBreakdown.chargedPrice,
          absorbedShipping: shippingBreakdown.absorbedPrice,
          plasticoRealShare: shippingBreakdown.plasticoRealShare,
          plasticoShareRatio: shippingBreakdown.plasticoShareRatio,
          maxPlasticoUnits: shippingBreakdown.maxPlasticoUnits,
          isMixed: shippingBreakdown.isMixed,
          isSp: shippingBreakdown.isSp,
          hasDiscount: shippingBreakdown.hasDiscount,
          ruleCode: shippingBreakdown.ruleCode,
          ruleLabel: shippingBreakdown.ruleLabel,
          shippingFeeLabel,
          deliveryTime:
            Number(matched?.custom_delivery_time ?? matched?.delivery_time) ||
            selectedShipping.deliveryTime ||
            null,
        };
        computedTotal = Number((itemsSubtotal + shippingFee).toFixed(2));
      } else if (selectedShipping) {
        const rawFreeReal = Number(selectedShipping.price);
        const realForFree =
          Number.isFinite(rawFreeReal) && rawFreeReal > 0 && rawFreeReal < 5000
            ? roundMoneyCents(rawFreeReal)
            : null;
        validatedShippingSelection = {
          ...selectedShipping,
          ...(realForFree !== null
            ? {
                price: realForFree,
                realShipping: realForFree,
                absorbedShipping: realForFree,
              }
            : {}),
          shippingFee: 0,
          hasDiscount: realForFree !== null,
          ruleLabel: 'Frete grátis para todo o Brasil',
          shippingFeeLabel: 'Frete grátis para todo o Brasil',
        };
      }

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

      if (recipientSnapshot && (recipientSnapshot.name || recipientSnapshot.postalCode || recipientSnapshot.address)) {
        await db.saveOrderShippingDetails(code, recipientSnapshot);
      }

      if (validatedShippingSelection || shippingFee > 0 || shippingBreakdown) {
        try {
          const selections = await loadJsonObjectSetting(ORDER_SHIPPING_SELECTIONS_KEY);
          selections[code] = {
            ...(validatedShippingSelection || {}),
            shippingFee,
            shippingFeeLabel,
            savedAt: new Date().toISOString(),
          };
          await db.setStoreSetting(ORDER_SHIPPING_SELECTIONS_KEY, selections);
        } catch (selErr) {
          console.error('Failed to save selected shipping service:', selErr?.message || selErr);
        }
      }

      const orderDisplayRealShipping = shippingBreakdown
        ? shippingBreakdown.realShipping
        : typeof validatedShippingSelection?.realShipping === 'number' &&
          validatedShippingSelection.realShipping > 0
        ? validatedShippingSelection.realShipping
        : null;
      const orderDisplayRuleLabel = shippingBreakdown
        ? shippingBreakdown.ruleLabel
        : !hasPlastico
        ? 'Frete grátis para todo o Brasil'
        : null;
      const orderDisplayCarrier = validatedShippingSelection
        ? `${sanitizeText(validatedShippingSelection.company, 60)} ${sanitizeText(
            validatedShippingSelection.name,
            60
          )}`.trim() || null
        : null;

      const orderSummary = {
        ...(await buildOrderSummaryAsync(created)),
        shippingFee,
        shippingFeeLabel,
        shippingCarrier: orderDisplayCarrier,
        ...(shippingBreakdown
          ? {
              realShipping: shippingBreakdown.realShipping,
              absorbedShipping: shippingBreakdown.absorbedPrice,
              shippingRuleLabel: shippingBreakdown.ruleLabel,
              shippingHasDiscount: shippingBreakdown.hasDiscount,
              shippingIsSp: shippingBreakdown.isSp,
            }
          : !hasPlastico
          ? {
              realShipping: orderDisplayRealShipping,
              absorbedShipping: orderDisplayRealShipping,
              shippingRuleLabel: orderDisplayRuleLabel,
              shippingHasDiscount: Boolean(
                orderDisplayRealShipping && orderDisplayRealShipping > 0
              ),
            }
          : {}),
      };

      try {
        const amountCents = Math.round(computedTotal * 100);
        const coraItems =
          shippingFee > 0
            ? [
                ...items,
                {
                  productName: 'Frete',
                  label: shippingFeeLabel || 'Envio',
                  qty: 1,
                  price: shippingFee,
                },
              ]
            : items;
        const invoice = await createCoraInvoice({
          orderCode: code,
          amountCents,
          customer: recipientSnapshot,
          items: coraItems,
          paymentMethod,
        });

        await saveCoraPaymentRecord(code, {
          provider: 'cora',
          env: invoice.env,
          paymentMethod: invoice.paymentMethod,
          coraInvoiceId: invoice.invoiceId,
          status: 'awaiting_payment',
          rawStatus: invoice.rawStatus,
          amountCents: invoice.totalAmountCents,
          emv: invoice.emv,
          bankSlip: invoice.bankSlip,
          dueDate: invoice.dueDate,
          createdAt: new Date().toISOString(),
          lastCheckedAt: new Date().toISOString(),
          paidAt: null,
        });

        if (invoice.paymentMethod === 'PIX' && !invoice.emv) {
          res.status(502).json({
            error:
              'A Cora criou a cobrança, mas não retornou o código Pix Copia e Cola. Confirme se há uma chave Pix cadastrada na conta Cora.',
            orderCode: code,
          });
          return;
        }

        if (
          invoice.paymentMethod === 'BANK_SLIP' &&
          !invoice.bankSlip?.digitable &&
          !invoice.bankSlip?.barcode &&
          !invoice.bankSlip?.url
        ) {
          res.status(502).json({
            error:
              'A Cora criou a cobrança, mas não retornou os dados do boleto bancário. Tente novamente ou escolha Pix.',
            orderCode: code,
          });
          return;
        }

        console.log(
          '[CORA_CHARGE_CREATED]',
          JSON.stringify({
            orderCode: code,
            invoiceId: invoice.invoiceId,
            paymentMethod: invoice.paymentMethod,
            amountCents: invoice.totalAmountCents,
            env: invoice.env,
            status: invoice.rawStatus,
          })
        );

        res.status(201).json({
          order: orderSummary,
          payment: {
            provider: 'cora',
            configured: true,
            env: invoice.env,
            paymentMethod: invoice.paymentMethod,
            status: 'awaiting_payment',
            invoiceId: invoice.invoiceId,
            pixEmv: invoice.emv,
            bankSlip: invoice.bankSlip,
            dueDate: invoice.dueDate,
          },
        });

        // Non-blocking order number email (never delays or breaks Pix/checkout response)
        if (isMailerConfigured()) {
          const recipientEmail = String(recipientSnapshot?.email ?? '').trim();
          const emailTotal =
            Number.isFinite(Number(invoice.totalAmountCents)) &&
            Number(invoice.totalAmountCents) > 0
              ? Number((Number(invoice.totalAmountCents) / 100).toFixed(2))
              : computedTotal;
          if (recipientEmail && recipientEmail.includes('@')) {
            void sendOrderCreatedEmail({
              to: recipientEmail,
              fullName: recipientSnapshot?.name || firstName,
              orderCode: code,
              items,
              total: emailTotal,
              shippingAmount: shippingFee,
              originalShippingAmount: orderDisplayRealShipping,
              shippingRuleLabel: orderDisplayRuleLabel,
              shippingCarrier: orderDisplayCarrier,
            })
              .then((mailRes) => {
                if (mailRes?.sent) {
                  console.log('[ORDER_CONFIRMATION_EMAIL_SENT]', JSON.stringify({ orderCode: code }));
                }
              })
              .catch((mailErr) => {
                console.error(
                  '[ORDER_CONFIRMATION_EMAIL_FAILED]',
                  JSON.stringify({
                    orderCode: code,
                    message: mailErr?.message || 'SMTP_ERROR',
                  })
                );
              });
          }
        }
      } catch (coraErr) {
        console.error(
          'Cora create invoice failed:',
          JSON.stringify({
            orderCode: code,
            paymentMethod,
            code: coraErr?.code || 'CORA_ERROR',
            httpStatus: coraErr?.httpStatus ?? null,
            message: coraErr?.message || String(coraErr),
            coraErrors: Array.isArray(coraErr?.coraErrors)
              ? coraErr.coraErrors
              : [],
          })
        );
        const httpStatus =
          coraErr?.code === 'CORA_INVALID_DOCUMENT' ||
          coraErr?.code === 'CORA_INVALID_ADDRESS' ||
          coraErr?.code === 'CORA_INVALID_EMAIL' ||
          coraErr?.code === 'CORA_INVALID_DUE_DATE' ||
          coraErr?.code === 'CORA_INVALID_AMOUNT' ||
          coraErr?.code === 'CORA_INVALID_PAYMENT_METHOD'
            ? 400
            : 502;
        res.status(httpStatus).json({
          error:
            coraErr?.message ||
            'Não foi possível gerar a cobrança na Cora no momento. Tente novamente em instantes.',
          orderCode: code,
        });
      }
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Já existe um pedido com este código.' });
        return;
      }
      console.error('Failed to persist order:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar o pedido agora.' });
    }
  });

  app.get('/api/orders/:code/payment-status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    try {
      let order = await db.findOrderByCode(code);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      const coraStatus = getCoraPublicStatus();
      const map = await loadCoraPaymentsMap();
      let payment = map[code] || null;

      // Optionally sync with Cora (server-side mTLS) at most once every 10s while awaiting payment
      if (
        coraStatus.configured &&
        payment?.coraInvoiceId &&
        order.status === 'awaiting_payment'
      ) {
        const lastMs = payment.lastCheckedAt ? new Date(payment.lastCheckedAt).getTime() : 0;
        if (!Number.isFinite(lastMs) || Date.now() - lastMs >= CORA_POLL_SYNC_COOLDOWN_MS) {
          try {
            const syncRes = await verifyAndSyncCoraOrder(code);
            if (syncRes.order) order = syncRes.order;
            if (syncRes.payment) payment = syncRes.payment;
          } catch (err) {
            console.error('Cora status sync failed:', err?.code || err?.message || err);
          }
        }
      }

      const normalizedStatus = order.status || 'awaiting_payment';
      res.json({
        code: order.code,
        status: normalizedStatus,
        paidAt: payment?.paidAt || null,
        provider: 'cora',
        configured: coraStatus.configured,
        env: payment?.env || coraStatus.env,
        paymentMethod: payment?.paymentMethod || 'PIX',
        invoiceId: payment?.coraInvoiceId || null,
        pixEmv: normalizedStatus === 'awaiting_payment' ? payment?.emv || null : null,
        bankSlip:
          normalizedStatus === 'awaiting_payment' ? payment?.bankSlip || null : null,
        dueDate: payment?.dueDate || null,
      });
    } catch (err) {
      console.error('Get order payment status error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao consultar status do pagamento.' });
    }
  });

  // Self-service order cancellation (no login required: order code + purchase email or phone)
  const ORDER_CANCELLATIONS_KEY = 'order_cancellations_v1';
  const ORDER_SHIPPED_FLAGS_KEY = 'order_shipped_flags_v1';
  const ORDER_REFUND_HISTORY_KEY = 'order_refund_history_v1';
  const MAX_REFUND_HISTORY = 500;
  const REFUND_HIGH_VALUE_THRESHOLD_BRL = Number(process.env.REFUND_ALERT_AMOUNT_BRL) > 0
    ? Number(process.env.REFUND_ALERT_AMOUNT_BRL)
    : 300;
  const activeCancelLocks = new Set();
  const SHIPPED_LABEL_STATUSES = new Set([
    'paid',
    'generated',
    'posted',
    'released',
    'delivered',
  ]);

  function computeExactPaidAmount(order, coraRec) {
    const cents = Number(coraRec?.amountCents);
    if (Number.isFinite(cents) && cents > 0) {
      return Number((cents / 100).toFixed(2));
    }
    const dbTotal = Number(order?.total || 0);
    return Number.isFinite(dbTotal) && dbTotal > 0 ? Number(dbTotal.toFixed(2)) : 0;
  }

  function hashContactFingerprint(rawContact, contactType) {
    const normalized =
      contactType === 'email'
        ? String(rawContact ?? '').trim().toLowerCase()
        : normalizePhoneForMatch(rawContact);
    if (!normalized) return null;
    return sha256Hex(`cancel-fp:${contactType}:${normalized}`).slice(0, 24);
  }

  function evaluateRefundRiskAlerts({ amount, contactHash, cancellationsMap, orderCode }) {
    const riskFlags = [];
    if (Number(amount) >= REFUND_HIGH_VALUE_THRESHOLD_BRL) {
      riskFlags.push('high_value');
    }
    if (contactHash && cancellationsMap && typeof cancellationsMap === 'object') {
      const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
      const recentCount = Object.entries(cancellationsMap).filter(([code, rec]) => {
        if (code === orderCode || !rec) return false;
        if (rec.contactHash !== contactHash) return false;
        const ts = rec.requestedAt ? new Date(rec.requestedAt).getTime() : 0;
        return Number.isFinite(ts) && ts >= cutoffMs;
      }).length;
      if (recentCount >= 1) {
        riskFlags.push('repeated_cancellations');
      }
    }
    return riskFlags;
  }

  const PIX_KEY_TYPES = new Set(['cpf', 'email', 'phone', 'evp']);
  const PT_NAME_STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

  function isValidCpfDigits(digits) {
    if (!/^\d{11}$/.test(digits)) return false;
    if (/^(\d)\1{10}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
    let check = (sum * 10) % 11;
    if (check === 10) check = 0;
    if (check !== Number(digits[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
    check = (sum * 10) % 11;
    if (check === 10) check = 0;
    return check === Number(digits[10]);
  }

  function validateRefundPixDetails(rawType, rawKey, rawHolderName) {
    const type = String(rawType ?? '').trim().toLowerCase();
    const keyInput = String(rawKey ?? '').trim();
    const holderName = sanitizeText(String(rawHolderName ?? '').replace(/\s+/g, ' ').trim(), 120);

    if (!PIX_KEY_TYPES.has(type)) {
      return { ok: false, error: 'Escolha o tipo da chave Pix (CPF, e-mail, telefone ou chave aleatória).' };
    }
    if (!holderName || holderName.length < 5 || holderName.split(/\s+/).length < 2) {
      return { ok: false, error: 'Informe o nome completo do titular da chave Pix (nome e sobrenome).' };
    }
    if (!keyInput) {
      return { ok: false, error: 'Informe a chave Pix para receber o reembolso.' };
    }

    let normalizedKey = '';
    if (type === 'cpf') {
      const digits = keyInput.replace(/\D/g, '');
      if (!isValidCpfDigits(digits)) {
        return { ok: false, error: 'Informe um CPF válido com 11 dígitos para a chave Pix.' };
      }
      normalizedKey = digits;
    } else if (type === 'email') {
      const email = keyInput.toLowerCase();
      if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return { ok: false, error: 'Informe um e-mail válido para a chave Pix.' };
      }
      normalizedKey = email;
    } else if (type === 'phone') {
      let digits = keyInput.replace(/\D/g, '');
      if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
        digits = digits.slice(2);
      }
      if (!/^\d{10,11}$/.test(digits)) {
        return { ok: false, error: 'Informe um telefone válido com DDD (ex.: (11) 99999-9999).' };
      }
      const ddd = Number(digits.slice(0, 2));
      if (ddd < 11 || ddd > 99 || /^(\d)\1+$/.test(digits)) {
        return { ok: false, error: 'Informe um número de telefone com DDD válido.' };
      }
      normalizedKey = `+55${digits}`;
    } else if (type === 'evp') {
      const uuid = keyInput.toLowerCase();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) {
        return {
          ok: false,
          error: 'Informe uma chave aleatória válida (formato 00000000-0000-0000-0000-000000000000).',
        };
      }
      normalizedKey = uuid;
    }

    return {
      ok: true,
      type,
      key: normalizedKey,
      maskedKey: maskPixKey(type, normalizedKey),
      holderName,
    };
  }

  function maskPixKey(type, normalizedKey) {
    const k = String(normalizedKey ?? '').trim();
    if (!k) return '••••';
    if (type === 'cpf') {
      const d = k.replace(/\D/g, '');
      return d.length >= 2 ? `***.***.***-${d.slice(-2)}` : '***.***.***-**';
    }
    if (type === 'phone') {
      const d = k.replace(/\D/g, '');
      return d.length >= 4 ? `(**) *****-${d.slice(-4)}` : '(**) *****-****';
    }
    if (type === 'email') {
      const parts = k.split('@');
      if (parts.length !== 2) return '***@***';
      const [local, domain] = parts;
      const shown = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1);
      const domParts = domain.split('.');
      const tld = domParts.length > 1 ? `.${domParts[domParts.length - 1]}` : '';
      return `${shown}***@***${tld}`;
    }
    // evp
    return k.length >= 4 ? `****-****-****-${k.slice(-4)}` : '****-****-****-****';
  }

  function tokenizePersonName(raw) {
    return String(raw ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !PT_NAME_STOPWORDS.has(t));
  }

  function checkPixHolderNameMismatch(holderName, buyerFullName, orderFirstName) {
    const holderTokens = tokenizePersonName(holderName);
    const fullBuyerTokens = tokenizePersonName(buyerFullName);
    if (holderTokens.length === 0) return { mismatch: false, buyerNameForCheck: null };

    if (fullBuyerTokens.length >= 2) {
      const buyerSet = new Set(fullBuyerTokens);
      const overlap = holderTokens.filter((t) => buyerSet.has(t)).length;
      const firstMatches = holderTokens[0] === fullBuyerTokens[0];
      const ratio = overlap / Math.min(holderTokens.length, fullBuyerTokens.length);
      const mismatch = overlap === 0 || (!firstMatches && ratio < 0.5);
      return { mismatch, buyerNameForCheck: sanitizeText(buyerFullName, 120) };
    }

    const firstTokens = tokenizePersonName(orderFirstName || buyerFullName);
    if (firstTokens.length === 0) return { mismatch: false, buyerNameForCheck: null };
    const mismatch = !holderTokens.includes(firstTokens[0]);
    return { mismatch, buyerNameForCheck: sanitizeText(orderFirstName || buyerFullName, 80) };
  }

  async function loadRefundHistoryList() {
    try {
      const raw = await db.getStoreSetting(ORDER_REFUND_HISTORY_KEY);
      return Array.isArray(raw?.items) ? raw.items : [];
    } catch {
      return [];
    }
  }

  async function upsertRefundHistoryEntry(orderCode, patch) {
    try {
      const items = await loadRefundHistoryList();
      const nowIso = new Date().toISOString();
      const idx = items.findIndex((it) => it?.orderCode === orderCode);
      if (idx >= 0) {
        items[idx] = { ...items[idx], ...patch, orderCode, updatedAt: nowIso };
      } else {
        items.unshift({
          orderCode,
          amount: Number(patch?.amount || 0),
          status: patch?.status || 'refund_pending',
          requestedAt: patch?.requestedAt || nowIso,
          paidAt: patch?.paidAt || null,
          refundedAt: patch?.refundedAt || null,
          coraInvoiceId: patch?.coraInvoiceId || null,
          pixKeyType: patch?.pixKeyType || null,
          pixKeyMasked: patch?.pixKeyMasked || null,
          riskFlags: Array.isArray(patch?.riskFlags) ? patch.riskFlags : [],
          note: patch?.note || '',
          updatedAt: nowIso,
        });
      }
      await db.setStoreSetting(ORDER_REFUND_HISTORY_KEY, {
        items: items.slice(0, MAX_REFUND_HISTORY),
      });
    } catch (err) {
      console.error('Failed to persist refund history:', err?.message || err);
    }
  }

  function resolveUnifiedOrderStatusLabel(unifiedStatus, cancellation) {
    if (unifiedStatus === 'cancelled') {
      if (cancellation?.status === 'refund_pending') {
        return 'Cancelado — reembolso em andamento';
      }
      if (cancellation?.status === 'refunded') {
        return 'Cancelado e reembolsado';
      }
      return 'Cancelado';
    }
    return UNIFIED_ORDER_STATUS_LABELS[unifiedStatus] || 'Aguardando pagamento';
  }

  async function loadJsonObjectSetting(key) {
    try {
      const raw = await db.getStoreSetting(key);
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  }

  function normalizePhoneForMatch(raw) {
    let digits = String(raw ?? '').replace(/\D/g, '');
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
      digits = digits.slice(2);
    }
    return digits.length >= 10 && digits.length <= 11 ? digits : '';
  }

  function safeStringEquals(a, b) {
    const ba = Buffer.from(String(a ?? ''), 'utf8');
    const bb = Buffer.from(String(b ?? ''), 'utf8');
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  }

  function verifyOrderContactMatch(rawContact, savedRecipient, customer) {
    const trimmed = String(rawContact ?? '').trim();
    if (!trimmed) return { matched: false, contactType: 'email' };

    if (trimmed.includes('@')) {
      const candidate = trimmed.toLowerCase();
      const recEmail = String(savedRecipient?.email ?? '').trim().toLowerCase();
      const custEmail = String(customer?.email ?? '').trim().toLowerCase();
      const matched =
        (recEmail && safeStringEquals(candidate, recEmail)) ||
        (custEmail && safeStringEquals(candidate, custEmail));
      return { matched: Boolean(matched), contactType: 'email' };
    }

    const candidatePhone = normalizePhoneForMatch(trimmed);
    if (!candidatePhone) return { matched: false, contactType: 'phone' };
    const recPhone = normalizePhoneForMatch(savedRecipient?.phone);
    const custPhoneRaw = normalizePhoneForMatch(customer?.phoneRaw);
    const custPhone = normalizePhoneForMatch(customer?.phone);
    const matched =
      (recPhone && safeStringEquals(candidatePhone, recPhone)) ||
      (custPhoneRaw && safeStringEquals(candidatePhone, custPhoneRaw)) ||
      (custPhone && safeStringEquals(candidatePhone, custPhone));
    return { matched: Boolean(matched), contactType: 'phone' };
  }

  function computeOrderShippedState(order, shippedFlagsMap, shipmentsList) {
    const flag = shippedFlagsMap?.[order.code] || null;
    const shippedByLabel =
      Array.isArray(shipmentsList) &&
      shipmentsList.some(
        (sh) =>
          sh?.orderCode === order.code &&
          SHIPPED_LABEL_STATUSES.has(String(sh?.status || '').toLowerCase())
      );
    const shippedByDelivery =
      order.deliveryStatus === 'received' || order.status === 'delivered';
    const shippedByAdmin = Boolean(flag?.shipped);
    return {
      shipped: shippedByAdmin || shippedByLabel || shippedByDelivery,
      shippedAt: flag?.shippedAt || null,
      shippedByLabel,
    };
  }

  function buildStoreWhatsAppSupportUrl(orderCode) {
    const digits = (String(process.env.STORE_WHATSAPP ?? '').trim() || '5511932343284').replace(/\D/g, '');
    const msg = encodeURIComponent(
      `Olá! Preciso de ajuda com o cancelamento do pedido #${orderCode}.`
    );
    return `https://wa.me/${digits}?text=${msg}`;
  }

  app.post('/api/orders/cancel-request', writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const code = normalizeOrderCode(req.body?.orderCode);
    const rawContact = String(req.body?.contact ?? '').trim().slice(0, 160);
    const reason = sanitizeText(req.body?.reason ?? '', 300);

    const genericMismatchError =
      'Não encontramos um pedido com esse número e esse e-mail ou telefone. Confira os dados da compra e tente novamente.';

    if (!code || !rawContact) {
      res.status(403).json({ error: genericMismatchError });
      return;
    }

    try {
      const order = await db.findOrderByCode(code);
      if (!order) {
        res.status(403).json({ error: genericMismatchError });
        return;
      }

      const savedRecipient = await db.getOrderShippingDetails(code);
      const customer = order.customerId
        ? await db.findCustomerById(order.customerId)
        : null;
      const { matched, contactType } = verifyOrderContactMatch(
        rawContact,
        savedRecipient,
        customer
      );
      if (!matched) {
        res.status(403).json({ error: genericMismatchError });
        return;
      }

      if (activeCancelLocks.has(code)) {
        res.status(409).json({
          error: 'Já existe uma solicitação de cancelamento em processamento para este pedido. Aguarde alguns instantes.',
        });
        return;
      }
      activeCancelLocks.add(code);
      try {
      const [cancellationsMap, shippedFlagsMap, shipmentsRaw, coraMap] =
        await Promise.all([
          loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
          loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
          loadJsonObjectSetting('melhorenvio_shipments'),
          loadCoraPaymentsMap(),
        ]);
      const shipmentsList = Array.isArray(shipmentsRaw?.items)
        ? shipmentsRaw.items
        : [];
      const existingCancel = cancellationsMap[code] || null;
      const shippedInfo = computeOrderShippedState(
        order,
        shippedFlagsMap,
        shipmentsList
      );

      // Already cancelled or refund already registered/completed (idempotent against double-clicks)
      if (existingCancel?.status === 'refunded') {
        res.json({
          ok: true,
          outcome: 'already_refunded',
          orderCode: code,
          status: 'cancelled',
          message: 'Este pedido já foi cancelado e reembolsado.',
        });
        return;
      }
      if (order.status === 'cancelled' || existingCancel?.status === 'cancelled' || existingCancel?.status === 'resolved') {
        res.json({
          ok: true,
          outcome: 'already_cancelled',
          orderCode: code,
          status: 'cancelled',
          message: 'Seu pedido já foi cancelado.',
        });
        return;
      }
      if (existingCancel?.status === 'refund_pending') {
        res.json({
          ok: true,
          outcome: 'refund_pending',
          orderCode: code,
          status: 'cancelled',
          message:
            'Seu pedido já foi cancelado e o reembolso está em andamento. Assim que concluirmos a devolução no banco, atualizaremos em Meus pedidos.',
        });
        return;
      }

      // Block self-service cancellation once the order has been shipped or delivered
      if (shippedInfo.shipped) {
        res.status(409).json({
          code: 'ALREADY_SHIPPED',
          error:
            'Este pedido já foi enviado e não pode mais ser cancelado por aqui. Entre em contato conosco pelo WhatsApp para receber ajuda.',
          whatsappUrl: buildStoreWhatsAppSupportUrl(code),
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const coraRec = coraMap[code] || null;

      // Paid order: require validated Pix key before completing cancellation request (no automatic bank refund)
      if (order.status === 'paid') {
        const hasPixInput = Boolean(
          String(req.body?.pixKeyType ?? '').trim() ||
            String(req.body?.pixKey ?? '').trim() ||
            String(req.body?.pixHolderName ?? '').trim()
        );
        const exactPaidAmount = computeExactPaidAmount(order, coraRec);
        if (!hasPixInput) {
          res.json({
            ok: true,
            outcome: 'pix_key_required',
            orderCode: code,
            exactPaidAmount,
            message:
              'Identificamos que este pedido já foi pago e ainda não foi enviado. Informe sua chave Pix abaixo para receber o reembolso.',
          });
          return;
        }

        const pixValidation = validateRefundPixDetails(
          req.body?.pixKeyType,
          req.body?.pixKey,
          req.body?.pixHolderName
        );
        if (!pixValidation.ok) {
          res.status(400).json({
            code: 'INVALID_PIX_KEY',
            error: pixValidation.error,
          });
          return;
        }

        const buyerName = savedRecipient?.name || customer?.fullName || order.firstName || '';
        const nameCheck = checkPixHolderNameMismatch(
          pixValidation.holderName,
          buyerName,
          order.firstName
        );

        let meCancelResult = { attempted: false, ok: true, error: null };
        try {
          meCancelResult = await cancelMelhorEnvioShipmentForOrder(code, { onlyCart: true });
        } catch (meErr) {
          meCancelResult = { attempted: true, ok: false, error: meErr?.message || 'Falha ao remover do carrinho do Melhor Envio.' };
        }
        const contactHash = hashContactFingerprint(rawContact, contactType);
        const riskFlags = evaluateRefundRiskAlerts({
          amount: exactPaidAmount,
          contactHash,
          cancellationsMap,
          orderCode: code,
        });
        cancellationsMap[code] = {
          status: 'refund_pending',
          requestedAt: nowIso,
          resolvedAt: null,
          refundedAt: null,
          reason,
          contactType,
          contactHash,
          wasPaid: true,
          exactPaidAmount,
          paidAt: coraRec?.paidAt || null,
          coraInvoiceId: coraRec?.coraInvoiceId || null,
          refundPix: {
            type: pixValidation.type,
            key: pixValidation.key,
            maskedKey: pixValidation.maskedKey,
            holderName: pixValidation.holderName,
            holderNameMismatch: nameCheck.mismatch,
            buyerNameForCheck: nameCheck.buyerNameForCheck,
            erasedAt: null,
          },
          riskFlags,
          highValueAlert: riskFlags.includes('high_value'),
          repeatedCancelsAlert: riskFlags.includes('repeated_cancellations'),
          needsManualRefund: true,
          needsAdminAttention: true,
          coraCancelled: false,
          coraCancelError: null,
          meCancelled: meCancelResult.attempted ? meCancelResult.ok : false,
          meCancelError: meCancelResult.error || null,
        };
        await db.setStoreSetting(ORDER_CANCELLATIONS_KEY, cancellationsMap);
        await upsertRefundHistoryEntry(code, {
          amount: exactPaidAmount,
          status: 'refund_pending',
          requestedAt: nowIso,
          paidAt: coraRec?.paidAt || null,
          coraInvoiceId: coraRec?.coraInvoiceId || null,
          pixKeyType: pixValidation.type,
          pixKeyMasked: pixValidation.maskedKey,
          riskFlags,
          note: riskFlags.length > 0 ? 'Requer conferência de segurança antes do reembolso via Pix.' : 'Aguardando devolução via Pix para a chave informada.',
        });
        // Never log raw Pix key or holder name
        console.log(
          '[ORDER_CANCEL_REQUESTED_PAID]',
          JSON.stringify({
            orderCode: code,
            exactPaidAmount,
            pixKeyType: pixValidation.type,
            holderNameMismatch: nameCheck.mismatch,
            riskFlags,
            coraInvoiceId: coraRec?.coraInvoiceId || null,
            meCancelAttempted: meCancelResult.attempted,
            meCancelOk: meCancelResult.ok,
          })
        );
        res.json({
          ok: true,
          outcome: 'refund_pending',
          orderCode: code,
          status: 'cancelled',
          message:
            'Cancelado — reembolso em andamento. Recebemos seu pedido e vamos devolver o valor pago por Pix para a chave informada.',
        });
        return;
      }

      // Unpaid order: try to cancel Cora invoice if present, then mark order as cancelled
      let coraCancelled = false;
      let coraCancelError = null;

      if (coraRec?.coraInvoiceId) {
        const coraResult = await cancelCoraInvoice(coraRec.coraInvoiceId);
        if (coraResult.alreadyPaid) {
          // Race condition safeguard: Cora reports invoice was already paid
          await db.updateOrderStatus(code, 'paid');
          const exactPaidAmount = computeExactPaidAmount(order, coraRec);
          const hasPixInput = Boolean(
            String(req.body?.pixKeyType ?? '').trim() ||
              String(req.body?.pixKey ?? '').trim() ||
              String(req.body?.pixHolderName ?? '').trim()
          );
          if (!hasPixInput) {
            res.json({
              ok: true,
              outcome: 'pix_key_required',
              orderCode: code,
              exactPaidAmount,
              message:
                'Identificamos que seu Pix acabou de ser confirmado. Informe sua chave Pix abaixo para receber o reembolso.',
            });
            return;
          }
          const pixValidation = validateRefundPixDetails(
            req.body?.pixKeyType,
            req.body?.pixKey,
            req.body?.pixHolderName
          );
          if (!pixValidation.ok) {
            res.status(400).json({
              code: 'INVALID_PIX_KEY',
              error: pixValidation.error,
            });
            return;
          }
          const buyerName = savedRecipient?.name || customer?.fullName || order.firstName || '';
          const nameCheck = checkPixHolderNameMismatch(
            pixValidation.holderName,
            buyerName,
            order.firstName
          );
          let meCancelResult = { attempted: false, ok: true, error: null };
          try {
            meCancelResult = await cancelMelhorEnvioShipmentForOrder(code, { onlyCart: true });
          } catch (meErr) {
            meCancelResult = { attempted: true, ok: false, error: meErr?.message || 'Falha ao remover do carrinho do Melhor Envio.' };
          }
          const contactHash = hashContactFingerprint(rawContact, contactType);
          const riskFlags = evaluateRefundRiskAlerts({
            amount: exactPaidAmount,
            contactHash,
            cancellationsMap,
            orderCode: code,
          });
          cancellationsMap[code] = {
            status: 'refund_pending',
            requestedAt: nowIso,
            resolvedAt: null,
            refundedAt: null,
            reason,
            contactType,
            contactHash,
            wasPaid: true,
            exactPaidAmount,
            paidAt: coraRec?.paidAt || nowIso,
            coraInvoiceId: coraRec?.coraInvoiceId || null,
            refundPix: {
              type: pixValidation.type,
              key: pixValidation.key,
              maskedKey: pixValidation.maskedKey,
              holderName: pixValidation.holderName,
              holderNameMismatch: nameCheck.mismatch,
              buyerNameForCheck: nameCheck.buyerNameForCheck,
              erasedAt: null,
            },
            riskFlags,
            highValueAlert: riskFlags.includes('high_value'),
            repeatedCancelsAlert: riskFlags.includes('repeated_cancellations'),
            needsManualRefund: true,
            needsAdminAttention: true,
            coraCancelled: false,
            coraCancelError: null,
            meCancelled: meCancelResult.attempted ? meCancelResult.ok : false,
            meCancelError: meCancelResult.error || null,
          };
          await db.setStoreSetting(ORDER_CANCELLATIONS_KEY, cancellationsMap);
          await upsertRefundHistoryEntry(code, {
            amount: exactPaidAmount,
            status: 'refund_pending',
            requestedAt: nowIso,
            paidAt: coraRec?.paidAt || nowIso,
            coraInvoiceId: coraRec?.coraInvoiceId || null,
            pixKeyType: pixValidation.type,
            pixKeyMasked: pixValidation.maskedKey,
            riskFlags,
            note: 'Pix identificado como pago no instante do cancelamento; aguardando devolução via Pix.',
          });
          res.json({
            ok: true,
            outcome: 'refund_pending',
            orderCode: code,
            status: 'cancelled',
            message:
              'Cancelado — reembolso em andamento. Identificamos seu pagamento e vamos devolver o valor por Pix para a chave informada.',
          });
          return;
        }
        if (coraResult.ok) {
          coraCancelled = true;
          await saveCoraPaymentRecord(code, {
            ...coraRec,
            status: 'cancelled',
            rawStatus: 'CANCELLED',
            lastCheckedAt: nowIso,
          });
        } else {
          coraCancelError = coraResult.message || 'Não foi possível cancelar a cobrança na Cora.';
        }
      }

      let meCancelResult = { attempted: false, ok: true, error: null };
      try {
        meCancelResult = await cancelMelhorEnvioShipmentForOrder(code, { onlyCart: false });
      } catch (meErr) {
        meCancelResult = { attempted: true, ok: false, error: meErr?.message || 'Falha ao cancelar envio no Melhor Envio.' };
      }

      await db.updateOrderStatus(code, 'cancelled');
      cancellationsMap[code] = {
        status: 'cancelled',
        requestedAt: nowIso,
        resolvedAt: null,
        reason,
        contactType,
        wasPaid: false,
        needsManualRefund: false,
        needsAdminAttention: Boolean(
          (coraRec?.coraInvoiceId && !coraCancelled) ||
            (meCancelResult.attempted && !meCancelResult.ok)
        ),
        coraCancelled,
        coraCancelError,
        meCancelled: meCancelResult.attempted ? meCancelResult.ok : false,
        meCancelError: meCancelResult.error || null,
      };
      await db.setStoreSetting(ORDER_CANCELLATIONS_KEY, cancellationsMap);

      console.log(
        '[ORDER_CANCELLED]',
        JSON.stringify({
          orderCode: code,
          coraInvoiceId: coraRec?.coraInvoiceId || null,
          coraCancelled,
          coraCancelError,
          meCancelAttempted: meCancelResult.attempted,
          meCancelOk: meCancelResult.ok,
          meCancelError: meCancelResult.error || null,
        })
      );

      res.json({
        ok: true,
        outcome: 'cancelled',
        orderCode: code,
        status: 'cancelled',
        coraCancelled,
        message: coraCancelled
          ? 'Seu pedido foi cancelado e a cobrança foi encerrada.'
          : 'Seu pedido foi cancelado. Nossa equipe já foi avisada.',
      });
      } finally {
        activeCancelLocks.delete(code);
      }
    } catch (err) {
      console.error('Order cancel request error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível cancelar o pedido agora.' });
    }
  });

  app.get('/api/admin/cancellations', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const [allOrders, cancellationsMap, shippedFlagsMap, shipmentsRaw, coraMap, refundHistory] =
        await Promise.all([
          db.listAllOrders(),
          loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
          loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
          loadJsonObjectSetting('melhorenvio_shipments'),
          loadCoraPaymentsMap(),
          loadRefundHistoryList(),
        ]);
      const shipmentsList = Array.isArray(shipmentsRaw?.items)
        ? shipmentsRaw.items
        : [];
      const rows = allOrders.slice(0, 150).map((ord) => {
        const shippedInfo = computeOrderShippedState(
          ord,
          shippedFlagsMap,
          shipmentsList
        );
        const coraRec = coraMap[ord.code] || null;
        const cancelRec = cancellationsMap[ord.code] || null;
        return {
          orderCode: ord.code,
          firstName: ord.firstName,
          city: ord.city,
          total: computeExactPaidAmount(ord, coraRec),
          orderStatus: ord.status || 'awaiting_payment',
          deliveryStatus: ord.deliveryStatus || 'pending',
          shipped: shippedInfo.shipped,
          shippedAt: shippedInfo.shippedAt,
          shippedByLabel: shippedInfo.shippedByLabel,
          paymentMethod: coraRec?.paymentMethod || null,
          coraInvoiceId: coraRec?.coraInvoiceId || null,
          paidAt: coraRec?.paidAt || cancelRec?.paidAt || null,
          createdAt: ord.createdAt,
          cancellation: cancelRec
            ? {
                ...cancelRec,
                contactHash: undefined,
              }
            : null,
        };
      });
      const pendingAttentionCount = rows.filter(
        (r) =>
          r.cancellation &&
          (r.cancellation.needsManualRefund || r.cancellation.needsAdminAttention)
      ).length;
      res.json({
        orders: rows,
        pendingAttentionCount,
        refundHistory: refundHistory.slice(0, 100),
        highValueThreshold: REFUND_HIGH_VALUE_THRESHOLD_BRL,
      });
    } catch (err) {
      console.error('Admin list cancellations error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar os cancelamentos.' });
    }
  });

  app.post('/api/admin/cancellations/:code/resolve', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    try {
      const order = await db.findOrderByCode(code);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      const [cancellationsMap, coraMap] = await Promise.all([
        loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
        loadCoraPaymentsMap(),
      ]);
      const coraRec = coraMap[code] || null;
      const nowIso = new Date().toISOString();
      const current = cancellationsMap[code] || {
        status: 'cancelled',
        requestedAt: nowIso,
        reason: '',
        contactType: 'email',
        wasPaid: order.status === 'paid',
        coraCancelled: false,
        coraCancelError: null,
      };
      if (current.status === 'refunded') {
        res.json({
          ok: true,
          alreadyRefunded: true,
          orderCode: code,
          status: 'cancelled',
          statusLabel: 'Cancelado e reembolsado',
        });
        return;
      }

      const isPaidRefund = Boolean(current.wasPaid || current.status === 'refund_pending' || order.status === 'paid');
      const exactPaidAmount = Number(current.exactPaidAmount) > 0
        ? Number(Number(current.exactPaidAmount).toFixed(2))
        : computeExactPaidAmount(order, coraRec);

      const existingPix = current.refundPix && typeof current.refundPix === 'object'
        ? current.refundPix
        : null;
      const sanitizedPixAfterRefund = existingPix
        ? {
            type: existingPix.type || null,
            key: null, // Permanently erase full Pix key after refund is confirmed
            maskedKey:
              existingPix.maskedKey ||
              maskPixKey(existingPix.type, existingPix.key || ''),
            holderName: existingPix.holderName || '',
            holderNameMismatch: Boolean(existingPix.holderNameMismatch),
            buyerNameForCheck: existingPix.buyerNameForCheck || null,
            erasedAt: existingPix.erasedAt || nowIso,
          }
        : null;

      cancellationsMap[code] = {
        ...current,
        status: isPaidRefund ? 'refunded' : 'resolved',
        resolvedAt: nowIso,
        refundedAt: isPaidRefund ? nowIso : null,
        exactPaidAmount: isPaidRefund ? exactPaidAmount : null,
        ...(sanitizedPixAfterRefund ? { refundPix: sanitizedPixAfterRefund } : {}),
        needsManualRefund: false,
        needsAdminAttention: false,
      };
      await db.setStoreSetting(ORDER_CANCELLATIONS_KEY, cancellationsMap);
      await db.updateOrderStatus(code, 'cancelled');

      if (isPaidRefund) {
        await upsertRefundHistoryEntry(code, {
          amount: exactPaidAmount,
          status: 'refunded',
          requestedAt: current.requestedAt || nowIso,
          paidAt: current.paidAt || coraRec?.paidAt || null,
          refundedAt: nowIso,
          coraInvoiceId: current.coraInvoiceId || coraRec?.coraInvoiceId || null,
          pixKeyType: sanitizedPixAfterRefund?.type || null,
          pixKeyMasked: sanitizedPixAfterRefund?.maskedKey || null,
          riskFlags: Array.isArray(current.riskFlags) ? current.riskFlags : [],
          note: 'Reembolso confirmado pelo administrador. Chave Pix mascarada.',
        });
      }

      auditAdminAction(
        isPaidRefund ? 'order_refund_confirmed' : 'order_cancellation_resolve',
        req,
        `order=${code}${isPaidRefund ? `&amount=${exactPaidAmount}` : ''}`
      );
      res.json({
        ok: true,
        orderCode: code,
        status: 'cancelled',
        statusLabel: isPaidRefund ? 'Cancelado e reembolsado' : 'Cancelado',
      });
    } catch (err) {
      console.error('Admin resolve cancellation error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível finalizar o cancelamento.' });
    }
  });

  app.post('/api/admin/orders/:code/shipped', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    const shipped = Boolean(req.body?.shipped);
    try {
      const order = await db.findOrderByCode(code);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      const shippedFlagsMap = await loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY);
      if (shipped) {
        shippedFlagsMap[code] = {
          shipped: true,
          shippedAt: new Date().toISOString(),
        };
      } else {
        delete shippedFlagsMap[code];
      }
      await db.setStoreSetting(ORDER_SHIPPED_FLAGS_KEY, shippedFlagsMap);
      auditAdminAction('order_shipped_toggle', req, `order=${code}&shipped=${shipped}`);
      res.json({ ok: true, orderCode: code, shipped });
    } catch (err) {
      console.error('Admin toggle shipped error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível atualizar o status de envio.' });
    }
  });

  // Self-service order tracking ("Meus pedidos" — no login required: order code + purchase email or phone)
  const ORDER_FULFILLMENT_KEY = 'order_fulfillment_v1';
  const orderLookupRateLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 15 });
  const UNIFIED_ORDER_STATUS_LABELS = {
    awaiting_payment: 'Aguardando pagamento',
    paid: 'Pago',
    preparing: 'Em separação',
    shipped: 'Enviado',
    delivered: 'Entregue',
    cancelled: 'Cancelado',
  };
  const VALID_ADMIN_ORDER_STAGES = new Set([
    'awaiting_payment',
    'paid',
    'preparing',
    'shipped',
    'delivered',
    'cancelled',
  ]);

  function sanitizeTrackingUrl(raw) {
    const trimmed = String(raw ?? '').trim().slice(0, 500);
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function sanitizeTrackingCode(raw) {
    const cleaned = String(raw ?? '')
      .trim()
      .replace(/[^A-Za-z0-9\-_.\/ ]/g, '')
      .slice(0, 80);
    return cleaned || null;
  }

  function resolveUnifiedOrderStatus(order, { cancellation, shippedInfo, fulfillment }) {
    const dbStatus = String(order?.status || 'awaiting_payment');
    const stage = String(fulfillment?.stage || '');
    if (
      dbStatus === 'cancelled' ||
      cancellation?.status === 'cancelled' ||
      cancellation?.status === 'resolved' ||
      cancellation?.status === 'refund_pending' ||
      cancellation?.status === 'refunded'
    ) {
      return 'cancelled';
    }
    if (
      dbStatus === 'delivered' ||
      order?.deliveryStatus === 'received' ||
      stage === 'delivered'
    ) {
      return 'delivered';
    }
    if (shippedInfo?.shipped || stage === 'shipped') {
      return 'shipped';
    }
    if (stage === 'preparing') {
      return 'preparing';
    }
    if (dbStatus === 'paid' || stage === 'paid') {
      return 'paid';
    }
    return 'awaiting_payment';
  }

  function extractOrderTracking(orderCode, fulfillment, shipmentsList) {
    const manualCode = sanitizeTrackingCode(fulfillment?.trackingCode);
    const manualUrl = sanitizeTrackingUrl(fulfillment?.trackingUrl);

    let meCode = null;
    let meUrl = null;
    if (Array.isArray(shipmentsList)) {
      const match = shipmentsList.find(
        (sh) =>
          sh?.orderCode === orderCode &&
          SHIPPED_LABEL_STATUSES.has(String(sh?.status || '').toLowerCase())
      );
      if (match) {
        meCode = sanitizeTrackingCode(
          match.tracking || match.trackingCode || match.self_tracking || ''
        );
        meUrl = sanitizeTrackingUrl(
          match.trackingUrl || match.tracking_url || ''
        );
      }
    }

    const code = manualCode || meCode || null;
    const url = manualUrl || meUrl || null;
    if (!code && !url) return null;
    return { code, url };
  }

  const orderLookupCodeRateLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 5 });
  const ORDER_LOOKUP_OTP_TTL_MS = 10 * 60_000;
  const ORDER_LOOKUP_OTP_RESEND_COOLDOWN_MS = 60_000;
  const ORDER_LOOKUP_OTP_MAX_ATTEMPTS = 5;
  const ORDER_LOOKUP_SESSION_TTL_MS = 15 * 60_000;
  const orderLookupOtpStore = new Map();
  const orderLookupSessionStore = new Map();

  function pruneMapByExpiry(map, maxSize = 1000) {
    const now = Date.now();
    for (const [key, entry] of map.entries()) {
      if (!entry || entry.expiresAt <= now) {
        map.delete(key);
      }
    }
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  function resolveOrderCustomerEmail(savedRecipient, customer) {
    const recEmail = String(savedRecipient?.email ?? '').trim().toLowerCase();
    if (recEmail && recEmail.includes('@')) return recEmail;
    const custEmail = String(customer?.email ?? '').trim().toLowerCase();
    if (custEmail && custEmail.includes('@')) return custEmail;
    return '';
  }

  function hashLookupOtp(orderCode, otp) {
    return sha256Hex(`lookup-otp:${orderCode}:${String(otp).trim()}`);
  }

  function issueOrderLookupRefreshToken(orderCode) {
    pruneMapByExpiry(orderLookupSessionStore);
    const rawToken = createOpaqueToken();
    const tokenHash = sha256Hex(`lookup-session:${rawToken}`);
    orderLookupSessionStore.set(tokenHash, {
      orderCode,
      expiresAt: Date.now() + ORDER_LOOKUP_SESSION_TTL_MS,
    });
    return rawToken;
  }

  function verifyOrderLookupRefreshToken(orderCode, rawToken) {
    const clean = String(rawToken ?? '').trim();
    if (!clean || clean.length < 32) return false;
    const tokenHash = sha256Hex(`lookup-session:${clean}`);
    const entry = orderLookupSessionStore.get(tokenHash);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      orderLookupSessionStore.delete(tokenHash);
      return false;
    }
    return safeEqualStrings(entry.orderCode, orderCode);
  }

  app.post('/api/orders/lookup/send-code', orderLookupCodeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    if (!isMailerConfigured()) {
      res.json({
        ok: true,
        verificationRequired: false,
        message: 'Envio de código por e-mail indisponível no momento.',
      });
      return;
    }

    const code = normalizeOrderCode(req.body?.orderCode);
    const rawContact = String(req.body?.contact ?? '').trim().slice(0, 160);
    const genericResponse = {
      ok: true,
      verificationRequired: true,
      expiresInMinutes: 10,
      message:
        'Se o pedido e o contato estiverem corretos, enviaremos um código de 6 dígitos para o e-mail cadastrado na compra.',
    };

    if (!code || !rawContact) {
      res.json(genericResponse);
      return;
    }

    try {
      const order = await db.findOrderByCode(code);
      if (!order) {
        res.json(genericResponse);
        return;
      }

      const savedRecipient = await db.getOrderShippingDetails(code);
      const customer = order.customerId
        ? await db.findCustomerById(order.customerId)
        : null;
      const { matched } = verifyOrderContactMatch(rawContact, savedRecipient, customer);
      if (!matched) {
        res.json(genericResponse);
        return;
      }

      const targetEmail = resolveOrderCustomerEmail(savedRecipient, customer);
      if (!targetEmail) {
        res.json(genericResponse);
        return;
      }

      pruneMapByExpiry(orderLookupOtpStore);
      const existing = orderLookupOtpStore.get(code);
      const now = Date.now();
      if (existing && now - existing.sentAt < ORDER_LOOKUP_OTP_RESEND_COOLDOWN_MS) {
        res.json(genericResponse);
        return;
      }

      const otp = String(crypto.randomInt(100000, 1000000));
      orderLookupOtpStore.set(code, {
        codeHash: hashLookupOtp(code, otp),
        expiresAt: now + ORDER_LOOKUP_OTP_TTL_MS,
        sentAt: now,
        attempts: 0,
      });

      try {
        await sendOrderLookupCodeEmail({
          to: targetEmail,
          fullName: savedRecipient?.name || customer?.fullName || order.firstName || 'Cliente',
          orderCode: code,
          code: otp,
          expiresInMinutes: 10,
        });
        console.log('[ORDER_LOOKUP_CODE_SENT]', JSON.stringify({ orderCode: code }));
      } catch (mailErr) {
        orderLookupOtpStore.delete(code);
        console.error(
          '[ORDER_LOOKUP_CODE_FAILED]',
          JSON.stringify({
            orderCode: code,
            message: mailErr?.message || 'SMTP_ERROR',
          })
        );
      }

      res.json(genericResponse);
    } catch (err) {
      console.error('Order lookup send-code error:', err?.message || err);
      res.json(genericResponse);
    }
  });

  app.post('/api/orders/lookup', orderLookupRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const code = normalizeOrderCode(req.body?.orderCode);
    const rawContact = String(req.body?.contact ?? '').trim().slice(0, 160);
    const rawVerificationCode = String(req.body?.verificationCode ?? '')
      .replace(/\D/g, '')
      .slice(0, 6);
    const rawRefreshToken = String(req.body?.refreshToken ?? '').trim();
    const genericMismatchError =
      'Não encontramos um pedido com esse número e esse e-mail ou telefone. Confira os dados da compra e tente novamente.';
    const genericInvalidCodeError =
      'Código de confirmação inválido ou expirado. Solicite um novo código e tente novamente.';

    if (!code || !rawContact) {
      res.status(403).json({ error: genericMismatchError });
      return;
    }

    try {
      let order = await db.findOrderByCode(code);
      if (!order) {
        res.status(403).json({ error: genericMismatchError });
        return;
      }

      const savedRecipient = await db.getOrderShippingDetails(code);
      const customer = order.customerId
        ? await db.findCustomerById(order.customerId)
        : null;
      const { matched } = verifyOrderContactMatch(
        rawContact,
        savedRecipient,
        customer
      );
      if (!matched) {
        res.status(403).json({ error: genericMismatchError });
        return;
      }

      const customerEmail = resolveOrderCustomerEmail(savedRecipient, customer);
      let issuedRefreshToken = null;
      if (isMailerConfigured() && customerEmail) {
        const hasValidSession = verifyOrderLookupRefreshToken(code, rawRefreshToken);
        if (!hasValidSession) {
          if (rawVerificationCode.length !== 6) {
            res.status(403).json({
              code: 'VERIFICATION_REQUIRED',
              error:
                'Confirme o código de 6 dígitos enviado para o seu e-mail para ver este pedido.',
            });
            return;
          }
          pruneMapByExpiry(orderLookupOtpStore);
          const otpEntry = orderLookupOtpStore.get(code);
          if (!otpEntry || otpEntry.expiresAt <= Date.now()) {
            orderLookupOtpStore.delete(code);
            res.status(403).json({
              code: 'INVALID_CODE',
              error: genericInvalidCodeError,
            });
            return;
          }
          if (otpEntry.attempts >= ORDER_LOOKUP_OTP_MAX_ATTEMPTS) {
            orderLookupOtpStore.delete(code);
            res.status(403).json({
              code: 'INVALID_CODE',
              error: genericInvalidCodeError,
            });
            return;
          }
          const candidateHash = hashLookupOtp(code, rawVerificationCode);
          if (!safeEqualStrings(candidateHash, otpEntry.codeHash)) {
            otpEntry.attempts += 1;
            if (otpEntry.attempts >= ORDER_LOOKUP_OTP_MAX_ATTEMPTS) {
              orderLookupOtpStore.delete(code);
            }
            res.status(403).json({
              code: 'INVALID_CODE',
              error: genericInvalidCodeError,
            });
            return;
          }
          orderLookupOtpStore.delete(code);
          issuedRefreshToken = issueOrderLookupRefreshToken(code);
        } else {
          issuedRefreshToken = rawRefreshToken;
        }
      }

      const [cancellationsMap, shippedFlagsMap, fulfillmentMap, shipmentsRaw, coraMap] =
        await Promise.all([
          loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
          loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
          loadJsonObjectSetting(ORDER_FULFILLMENT_KEY),
          loadJsonObjectSetting('melhorenvio_shipments'),
          loadCoraPaymentsMap(),
        ]);

      let coraRec = coraMap[code] || null;
      const coraStatus = getCoraPublicStatus();
      // Read-only status sync with Cora while awaiting payment (never creates a new charge)
      if (
        coraStatus.configured &&
        coraRec?.coraInvoiceId &&
        (order.status || 'awaiting_payment') === 'awaiting_payment'
      ) {
        const lastMs = coraRec.lastCheckedAt
          ? new Date(coraRec.lastCheckedAt).getTime()
          : 0;
        if (!Number.isFinite(lastMs) || Date.now() - lastMs >= CORA_POLL_SYNC_COOLDOWN_MS) {
          try {
            const syncRes = await verifyAndSyncCoraOrder(code);
            if (syncRes.order) order = syncRes.order;
            if (syncRes.payment) coraRec = syncRes.payment;
          } catch (err) {
            console.error('Order lookup Cora sync failed:', err?.code || err?.message || err);
          }
        }
      }

      const shipmentsList = Array.isArray(shipmentsRaw?.items)
        ? shipmentsRaw.items
        : [];
      const cancellation = cancellationsMap[code] || null;
      const fulfillment = fulfillmentMap[code] || null;
      const shippedInfo = computeOrderShippedState(
        order,
        shippedFlagsMap,
        shipmentsList
      );
      const unifiedStatus = resolveUnifiedOrderStatus(order, {
        cancellation,
        shippedInfo,
        fulfillment,
      });

      const safeItems = Array.isArray(order.items)
        ? order.items.slice(0, 30).map((it) => {
            const qty = Math.max(1, Number(it?.qty || 1));
            const price = Number(it?.price || 0);
            return {
              productName: sanitizeText(it?.productName || it?.name || 'Produto', 80),
              label: sanitizeText(it?.label || '', 60),
              units: Number(it?.units || 0) || null,
              qty,
              unitPrice: Number.isFinite(price) ? Number(price.toFixed(2)) : 0,
              lineTotal: Number.isFinite(price) ? Number((price * qty).toFixed(2)) : 0,
            };
          })
        : [];

      const itemsSubtotal = Number(
        safeItems.reduce((sum, it) => sum + it.lineTotal, 0).toFixed(2)
      );
      const coraTotal =
        Number.isFinite(Number(coraRec?.amountCents)) && Number(coraRec.amountCents) > 0
          ? Number((Number(coraRec.amountCents) / 100).toFixed(2))
          : null;
      const dbTotal = Number(order.total || 0);
      const total = coraTotal && coraTotal >= dbTotal ? coraTotal : Number((dbTotal || itemsSubtotal).toFixed(2));
      const shippingAmount =
        itemsSubtotal > 0 && total > itemsSubtotal + 0.009
          ? Number((total - itemsSubtotal).toFixed(2))
          : 0;
      let orderShippingSelection = null;
      try {
        const allSelections = await loadJsonObjectSetting(ORDER_SHIPPING_SELECTIONS_KEY);
        orderShippingSelection = allSelections[order.code] || null;
      } catch {
        orderShippingSelection = null;
      }
      const orderHasPlastico =
        Array.isArray(order.items) &&
        order.items.some(
          (it) =>
            usesPlasticoShippingRule(it?.productId) ||
            /pl[áa]stico|infantil/i.test(String(it?.productName || it?.name || ''))
        );
      const rawSelectionReal =
        orderShippingSelection?.realShipping ?? orderShippingSelection?.price;
      const originalShippingAmount =
        orderShippingSelection &&
        Number.isFinite(Number(rawSelectionReal)) &&
        Number(rawSelectionReal) > shippingAmount + 0.004
          ? Number(Number(rawSelectionReal).toFixed(2))
          : null;
      const shippingRuleLabel =
        typeof orderShippingSelection?.ruleLabel === 'string' &&
        orderShippingSelection.ruleLabel.trim()
          ? orderShippingSelection.ruleLabel.trim()
          : shippingAmount === 0 && !orderHasPlastico
          ? 'Frete grátis para todo o Brasil'
          : null;
      const shippingCarrier = orderShippingSelection
        ? `${sanitizeText(orderShippingSelection.company, 60)} ${sanitizeText(
            orderShippingSelection.name,
            60
          )}`.trim() || null
        : null;

      const isShippedOrLater =
        shippedInfo.shipped ||
        unifiedStatus === 'shipped' ||
        unifiedStatus === 'delivered';
      const canCancel =
        !isShippedOrLater &&
        unifiedStatus !== 'cancelled' &&
        cancellation?.status !== 'refund_pending';

      const tracking = isShippedOrLater
        ? extractOrderTracking(code, fulfillment, shipmentsList)
        : null;

      const showPendingPayment =
        unifiedStatus === 'awaiting_payment' &&
        cancellation?.status !== 'refund_pending' &&
        coraRec &&
        (coraRec.emv || coraRec.bankSlip);

      const pix = showPendingPayment
        ? {
            paymentMethod: coraRec.paymentMethod || 'PIX',
            emv: coraRec.emv || null,
            bankSlip: coraRec.bankSlip || null,
            dueDate: coraRec.dueDate || null,
          }
        : null;

      // Return strictly non-sensitive order fields (no CPF, no full address, no email, no phone, no internal IDs)
      res.json({
        ...(issuedRefreshToken ? { refreshToken: issuedRefreshToken } : {}),
        order: {
          orderCode: order.code,
          createdAt: order.createdAt || null,
          firstName: sanitizeText(order.firstName || 'Cliente', 30),
          city: sanitizeText(order.city || '', 60),
          status: unifiedStatus,
          statusLabel: resolveUnifiedOrderStatusLabel(unifiedStatus, cancellation),
          items: safeItems,
          itemsSubtotal,
          shippingAmount,
          originalShippingAmount,
          shippingRuleLabel,
          shippingCarrier,
          total,
          canCancel,
          cancellationStatus: cancellation?.status || null,
          tracking,
          pix,
          shippedAt: shippedInfo.shippedAt || fulfillment?.shippedAt || null,
          whatsappUrl: buildStoreWhatsAppSupportUrl(order.code),
        },
      });
    } catch (err) {
      console.error('Order lookup error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível consultar o pedido agora.' });
    }
  });

  app.get('/api/admin/orders-tracking', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const [
        allOrders,
        cancellationsMap,
        shippedFlagsMap,
        fulfillmentMap,
        shipmentsRaw,
        coraMap,
        shippingSelectionsMap,
        meCartStateMap,
      ] = await Promise.all([
        db.listAllOrders(),
        loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
        loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
        loadJsonObjectSetting(ORDER_FULFILLMENT_KEY),
        loadJsonObjectSetting('melhorenvio_shipments'),
        loadCoraPaymentsMap(),
        loadJsonObjectSetting(ORDER_SHIPPING_SELECTIONS_KEY),
        loadJsonObjectSetting(ORDER_ME_CART_STATE_KEY),
      ]);
      const shipmentsList = Array.isArray(shipmentsRaw?.items)
        ? shipmentsRaw.items
        : [];
      const orders = allOrders.slice(0, 150).map((ord) => {
        const cancellation = cancellationsMap[ord.code] || null;
        const fulfillment = fulfillmentMap[ord.code] || null;
        const shippedInfo = computeOrderShippedState(
          ord,
          shippedFlagsMap,
          shipmentsList
        );
        const coraRec = coraMap[ord.code] || null;
        const status = resolveUnifiedOrderStatus(ord, {
          cancellation,
          shippedInfo,
          fulfillment,
        });
        const tracking = extractOrderTracking(ord.code, fulfillment, shipmentsList);
        const meInfo = computeOrderMelhorEnvioCartInfo(
          ord.code,
          shipmentsList,
          meCartStateMap[ord.code] || null
        );
        const selectedShipping = shippingSelectionsMap[ord.code] || null;
        const coraTotal =
          Number.isFinite(Number(coraRec?.amountCents)) &&
          Number(coraRec.amountCents) > 0
            ? Number((Number(coraRec.amountCents) / 100).toFixed(2))
            : null;
        const dbTotal = Number(ord.total || 0);
        return {
          orderCode: ord.code,
          firstName: ord.firstName,
          city: ord.city,
          total: coraTotal && coraTotal >= dbTotal ? coraTotal : dbTotal,
          status,
          statusLabel: resolveUnifiedOrderStatusLabel(status, cancellation),
          dbStatus: ord.status || 'awaiting_payment',
          shippedByLabel: shippedInfo.shippedByLabel,
          paymentMethod: coraRec?.paymentMethod || null,
          createdAt: ord.createdAt,
          trackingCode: tracking?.code || '',
          trackingUrl: tracking?.url || '',
          needsManualRefund: Boolean(cancellation?.needsManualRefund),
          cancellationStatus: cancellation?.status || null,
          itemCount: Array.isArray(ord.items)
            ? ord.items.reduce((sum, it) => sum + Number(it?.qty || 1), 0)
            : 0,
          items: Array.isArray(ord.items)
            ? ord.items.slice(0, 30).map((it) => ({
                productName: sanitizeText(it?.productName || it?.name || 'Produto', 80),
                label: sanitizeText(it?.label || '', 80),
                qty: Math.max(1, Number(it?.qty || 1)),
                color:
                  it?.color === 'rosa' || it?.color === 'branco' ? it.color : null,
              }))
            : [],
          selectedShipping,
          meCartStatus: meInfo.status,
          meCartLabel: meInfo.label,
          meCartError: meInfo.error,
          meShipmentId: meInfo.shipmentId,
          meProtocol: meInfo.protocol,
        };
      });
      res.json({ orders });
    } catch (err) {
      console.error('Admin orders tracking list error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar os pedidos.' });
    }
  });

  app.post(
    '/api/admin/orders/:code/fulfillment',
    requireAdmin,
    writeRateLimiter,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const code = normalizeOrderCode(req.params.code);
      if (!code) {
        res.status(400).json({ error: 'Código de pedido inválido.' });
        return;
      }

      const rawStage = String(req.body?.status ?? '').trim();
      if (!VALID_ADMIN_ORDER_STAGES.has(rawStage)) {
        res.status(400).json({ error: 'Status de pedido inválido.' });
        return;
      }

      const rawTrackingUrl = String(req.body?.trackingUrl ?? '').trim();
      let cleanTrackingUrl = null;
      if (rawTrackingUrl) {
        cleanTrackingUrl = sanitizeTrackingUrl(rawTrackingUrl);
        if (!cleanTrackingUrl) {
          res.status(400).json({
            error: 'O link de rastreio precisa começar com https://',
          });
          return;
        }
      }
      const cleanTrackingCode = sanitizeTrackingCode(req.body?.trackingCode);

      try {
        const order = await db.findOrderByCode(code);
        if (!order) {
          res.status(404).json({ error: 'Pedido não encontrado.' });
          return;
        }

        const [fulfillmentMap, shippedFlagsMap, cancellationsMap] =
          await Promise.all([
            loadJsonObjectSetting(ORDER_FULFILLMENT_KEY),
            loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
            loadJsonObjectSetting(ORDER_CANCELLATIONS_KEY),
          ]);

        const nowIso = new Date().toISOString();
        const prevFulfillment = fulfillmentMap[code] || {};

        if (rawStage === 'cancelled') {
          try {
            await cancelMelhorEnvioShipmentForOrder(code, { onlyCart: false });
          } catch (meErr) {
            console.error('[MELHOR_ENVIO_CANCEL_ERROR]', JSON.stringify({ orderCode: code, message: meErr?.message || String(meErr) }));
          }
          await db.updateOrderStatus(code, 'cancelled');
          delete shippedFlagsMap[code];
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'cancelled',
            trackingCode: cleanTrackingCode,
            trackingUrl: cleanTrackingUrl,
            updatedAt: nowIso,
          };
          if (cancellationsMap[code]) {
            cancellationsMap[code] = {
              ...cancellationsMap[code],
              status: 'resolved',
              resolvedAt: nowIso,
              needsManualRefund: false,
              needsAdminAttention: false,
            };
            await db.setStoreSetting(ORDER_CANCELLATIONS_KEY, cancellationsMap);
          }
        } else if (rawStage === 'delivered') {
          await db.updateOrderStatus(code, 'delivered');
          shippedFlagsMap[code] = {
            shipped: true,
            shippedAt: shippedFlagsMap[code]?.shippedAt || nowIso,
          };
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'delivered',
            shippedAt: prevFulfillment.shippedAt || nowIso,
            trackingCode: cleanTrackingCode,
            trackingUrl: cleanTrackingUrl,
            updatedAt: nowIso,
          };
        } else if (rawStage === 'shipped') {
          shippedFlagsMap[code] = {
            shipped: true,
            shippedAt: shippedFlagsMap[code]?.shippedAt || nowIso,
          };
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'shipped',
            shippedAt: prevFulfillment.shippedAt || nowIso,
            trackingCode: cleanTrackingCode,
            trackingUrl: cleanTrackingUrl,
            updatedAt: nowIso,
          };
        } else if (rawStage === 'preparing') {
          delete shippedFlagsMap[code];
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'preparing',
            trackingCode: cleanTrackingCode,
            trackingUrl: cleanTrackingUrl,
            updatedAt: nowIso,
          };
        } else if (rawStage === 'paid') {
          if (order.status !== 'delivered' && order.status !== 'cancelled') {
            await db.updateOrderStatus(code, 'paid');
          }
          delete shippedFlagsMap[code];
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'paid',
            trackingCode: cleanTrackingCode,
            trackingUrl: cleanTrackingUrl,
            updatedAt: nowIso,
          };
        } else {
          // awaiting_payment (does not downgrade paid/delivered in DB)
          delete shippedFlagsMap[code];
          fulfillmentMap[code] = {
            ...prevFulfillment,
            stage: 'awaiting_payment',
            trackingCode: null,
            trackingUrl: null,
            updatedAt: nowIso,
          };
        }

        await Promise.all([
          db.setStoreSetting(ORDER_FULFILLMENT_KEY, fulfillmentMap),
          db.setStoreSetting(ORDER_SHIPPED_FLAGS_KEY, shippedFlagsMap),
        ]);

        const updatedOrder = await db.findOrderByCode(code);
        const shipmentsRaw = await loadJsonObjectSetting('melhorenvio_shipments');
        const shipmentsList = Array.isArray(shipmentsRaw?.items)
          ? shipmentsRaw.items
          : [];
        const finalShipped = computeOrderShippedState(
          updatedOrder,
          shippedFlagsMap,
          shipmentsList
        );
        const finalStatus = resolveUnifiedOrderStatus(updatedOrder, {
          cancellation: cancellationsMap[code] || null,
          shippedInfo: finalShipped,
          fulfillment: fulfillmentMap[code] || null,
        });

        auditAdminAction('order_fulfillment_update', req, `order=${code}&status=${finalStatus}`);
        res.json({
          ok: true,
          orderCode: code,
          status: finalStatus,
          statusLabel:
            UNIFIED_ORDER_STATUS_LABELS[finalStatus] || 'Aguardando pagamento',
          trackingCode: fulfillmentMap[code]?.trackingCode || '',
          trackingUrl: fulfillmentMap[code]?.trackingUrl || '',
        });
      } catch (err) {
        console.error('Admin update fulfillment error:', err?.message || err);
        res.status(500).json({ error: 'Não foi possível atualizar o pedido.' });
      }
    }
  );



  // Official Banco Cora Webhook receiver (Integração Direta)
  // SECURITY: Never trust webhook headers alone — always verify invoice status via mTLS GET /v2/invoices/{id}
  app.post('/api/webhooks/cora', webhookRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!verifyCoraWebhookSecret(req)) {
      console.warn('[CORA_WEBHOOK_UNAUTHORIZED]', JSON.stringify({ path: '/api/webhooks/cora' }));
      res.status(401).json({ error: 'Unauthorized webhook.' });
      return;
    }

    const eventId = String(req.get('webhook-event-id') || '').trim();
    const eventType = String(req.get('webhook-event-type') || '').trim().toLowerCase();
    const resourceId = String(req.get('webhook-resource-id') || '').trim();

    console.log(
      '[CORA_WEBHOOK_RECEIVED]',
      JSON.stringify({ eventId: eventId || null, eventType: eventType || null, resourceId: resourceId || null })
    );

    if (!resourceId || !eventType) {
      res.status(400).json({ error: 'Missing webhook headers.' });
      return;
    }

    if (eventId && (await hasProcessedCoraWebhookEvent(eventId))) {
      res.json({ ok: true, duplicate: true });
      return;
    }

    if (eventType !== 'invoice.paid') {
      res.json({ ok: true, ignored: true });
      return;
    }

    if (!isCoraConfigured()) {
      res.status(503).json({ error: 'Cora integration not configured.' });
      return;
    }

    try {
      const match = await findCoraPaymentByInvoiceId(resourceId);
      if (!match) {
        res.json({ ok: true, ignored: true });
        return;
      }

      const result = await verifyAndSyncCoraOrder(match.orderCode, {
        expectedInvoiceId: resourceId,
      });
      if (result.ok) {
        await markCoraWebhookEventProcessed(eventId, eventType, resourceId);
        res.json({ ok: true, status: result.order?.status || 'awaiting_payment' });
        return;
      }

      // Return 200 on mismatch so we don't spin infinitely, while keeping order unpaid
      if (result.reason === 'verification_mismatch' || result.reason === 'invoice_mismatch') {
        await markCoraWebhookEventProcessed(eventId, eventType, resourceId);
        res.json({ ok: true, verified: false });
        return;
      }

      res.status(422).json({ ok: false, reason: result.reason });
    } catch (err) {
      console.error('Cora webhook verification error:', err?.code || err?.message || err);
      res.status(502).json({ error: 'Could not verify payment with Cora.' });
    }
  });

  app.get('/api/admin/cora/status', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getCoraPublicStatus());
  });

  app.post('/api/admin/orders/:code/sync-cora', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    if (!isCoraConfigured()) {
      res.status(400).json({
        error: 'Credenciais e certificados da Cora ainda não estão configurados no servidor.',
      });
      return;
    }
    try {
      const result = await verifyAndSyncCoraOrder(code);
      if (result.reason === 'order_not_found') {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      if (result.reason === 'no_cora_invoice') {
        res.status(404).json({
          error: 'Este pedido não possui uma cobrança Pix vinculada na Cora.',
        });
        return;
      }
      if (result.reason === 'verification_mismatch') {
        res.status(409).json({
          error: 'Divergência detectada entre o pedido e a cobrança na Cora. Status mantido por segurança.',
        });
        return;
      }
      res.json({
        order: await buildOrderSummaryAsync(result.order),
        coraStatus: result.payment?.rawStatus || null,
        paidAt: result.payment?.paidAt || null,
      });
    } catch (err) {
      console.error('Admin sync Cora error:', err?.code || err?.message || err);
      res.status(502).json({
        error: err?.message || 'Falha ao consultar a cobrança na Cora.',
      });
    }
  });

  // Admin-only Stage/Sandbox helper: invokes Cora Stage /v2/invoices/pay (never runs in production)
  // and immediately re-verifies payment status via mTLS GET /v2/invoices/{id}.
  app.post('/api/admin/orders/:code/cora-stage-pay', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    const coraStatus = getCoraPublicStatus();
    if (coraStatus.env !== 'stage') {
      res.status(403).json({
        error: 'Operação de pagamento de teste bloqueada em produção.',
      });
      return;
    }
    if (!coraStatus.configured) {
      res.status(400).json({
        error: 'Credenciais e certificados da Cora Stage ainda não estão configurados no servidor.',
      });
      return;
    }
    try {
      const map = await loadCoraPaymentsMap();
      const payment = map[code] || null;
      if (!payment?.coraInvoiceId) {
        res.status(404).json({
          error: 'Este pedido não possui uma cobrança Pix vinculada na Cora.',
        });
        return;
      }

      await payCoraStageInvoice(payment.coraInvoiceId);
      const result = await verifyAndSyncCoraOrder(code);
      if (!result.ok) {
        res.status(409).json({
          error:
            'Solicitação enviada à Cora Stage, mas a confirmação da cobrança ainda está pendente ou apresentou divergência.',
        });
        return;
      }
      res.json({
        order: await buildOrderSummaryAsync(result.order),
        coraStatus: result.payment?.rawStatus || null,
        paidAt: result.payment?.paidAt || null,
      });
    } catch (err) {
      console.error('Admin Cora stage pay error:', err?.code || err?.message || err);
      const httpStatus = err?.code === 'CORA_STAGE_ONLY' ? 403 : 502;
      res.status(httpStatus).json({
        error: err?.message || 'Falha ao executar pagamento de teste na Cora Stage.',
      });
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
      const { all: legacyAll } = await db.listReviews('');
      const moderated = await loadModeratedReviews();
      const approvedNew = moderated
        .filter((r) => r && r.status === 'approved')
        .map((r) => ({
          id: r.id,
          productId: r.productId,
          productName: PRODUCT_NAMES[r.productId] || r.productName,
          rating: Number(r.rating),
          authorName: r.authorName,
          city: '',
          comment: r.comment || '',
          photoUrl: r.photoUrl || '',
          createdAt: r.createdAt,
          verified: Boolean(r.verified),
        }));

      const combinedAll = [...approvedNew, ...legacyAll].sort((a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt))
      );
      const filtered =
        productFilter === 'veludo' ||
        productFilter === 'madeira' ||
        productFilter === 'plastico' ||
        productFilter === 'infantil'
          ? combinedAll.filter((r) => r.productId === productFilter)
          : combinedAll;

      res.json({
        reviews: filtered.map(toPublicReview),
        stats: computeReviewStats(combinedAll),
      });
    } catch (err) {
      console.error('List reviews error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar avaliações.' });
    }
  });

  // Public review submission — saved as pending until admin approves, with silent anti-spam checks
  app.post('/api/reviews', reviewRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const silentOk = () =>
      res.status(201).json({
        ok: true,
        status: 'pending',
        message: 'Obrigado pela sua avaliação!',
      });

    // 1. Invisible honeypot trap (real users leave it blank)
    if (String(req.body?.website ?? '').trim() !== '') {
      silentOk();
      return;
    }

    // 2. Minimum form fill time check (stops instant automated POST scripts)
    const elapsedMs = Number(req.body?.elapsedMs);
    if (!Number.isFinite(elapsedMs) || elapsedMs < 1500) {
      silentOk();
      return;
    }

    const productId = req.body?.productId;
    const rating = Number(req.body?.rating);
    const comment = sanitizeText(req.body?.comment ?? '', 600);
    const photoCheck = sanitizeReviewPhotoDataUrl(req.body?.photoDataUrl);

    if (
      productId !== 'veludo' &&
      productId !== 'madeira' &&
      productId !== 'plastico' &&
      productId !== 'infantil'
    ) {
      res.status(400).json({ error: 'Selecione o cabide que você recebeu.' });
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Escolha uma nota de 1 a 5 estrelas.' });
      return;
    }
    if (!photoCheck.ok) {
      res.status(400).json({ error: photoCheck.error });
      return;
    }

    // 3. Silent spam link / flooding filter
    const hasSpamLink = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(ru|xyz|top|tk|ml|ga|cf|zip|click)\b)/i.test(comment);
    const hasCharFlood = /(.)\1{14,}/.test(comment);
    if (hasSpamLink || hasCharFlood) {
      silentOk();
      return;
    }

    // 4. Deduplicate identical submissions from the same IP within 30 minutes
    const now = Date.now();
    for (const [k, ts] of recentReviewDigests.entries()) {
      if (now - ts > REVIEW_DEDUP_WINDOW_MS) {
        recentReviewDigests.delete(k);
      }
    }
    const clientIp = getClientIp(req);
    const digest = sha256Hex(
      `${clientIp}|${productId}|${rating}|${comment.toLowerCase().trim()}`
    );
    if (recentReviewDigests.has(digest)) {
      silentOk();
      return;
    }

    try {
      const existing = await loadModeratedReviews();
      const pendingCount = existing.filter((r) => r && r.status === 'pending').length;
      if (pendingCount >= MAX_PENDING_REVIEWS) {
        res.status(429).json({
          error: 'Muitas avaliações recebidas agora. Tente novamente mais tarde.',
        });
        return;
      }

      // Optional: attach customer identity if already signed in, never required
      let customerId = null;
      let customerEmail = '';
      let authorName = 'Cliente';
      let verified = false;
      const session = await resolveSession(req);
      if (session && session.role === 'customer' && session.userId) {
        const customer = await db.findCustomerById(session.userId);
        const rawName = customer?.fullName || session.email || 'Cliente';
        customerId = session.userId;
        customerEmail = session.email || '';
        authorName = sanitizeText(rawName.split(/\s+/)[0] || 'Cliente', 40);
        verified = true;
      }

      const newReview = {
        id: `rev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        productId,
        productName: PRODUCT_NAMES[productId],
        rating,
        customerId,
        customerEmail,
        authorName,
        comment,
        photoUrl: photoCheck.value,
        status: 'pending',
        createdAt: new Date().toISOString(),
        reviewedAt: null,
        verified,
      };

      existing.unshift(newReview);
      await saveModeratedReviews(existing);
      recentReviewDigests.set(digest, now);

      silentOk();
    } catch (err) {
      console.error('Failed to persist review:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível enviar sua avaliação agora.' });
    }
  });

  // Admin review moderation routes
  app.get('/api/admin/reviews', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const statusFilter = String(req.query?.status ?? '').trim();
    try {
      const list = await loadModeratedReviews();
      const sorted = list.slice().sort((a, b) => {
        const rank = (s) => (s === 'pending' ? 0 : s === 'approved' ? 1 : 2);
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return String(b.createdAt).localeCompare(String(a.createdAt));
      });
      const filtered = VALID_REVIEW_STATUSES.has(statusFilter)
        ? sorted.filter((r) => r.status === statusFilter)
        : sorted;
      res.json({
        reviews: filtered.map((r) => ({
          id: r.id,
          productId: r.productId,
          productName: PRODUCT_NAMES[r.productId] || r.productName,
          rating: Number(r.rating),
          authorName: r.authorName,
          customerEmail: r.customerEmail || '',
          comment: r.comment || '',
          ...(r.photoUrl ? { photoUrl: r.photoUrl } : {}),
          status: r.status || 'pending',
          createdAt: r.createdAt,
          reviewedAt: r.reviewedAt || null,
        })),
        counts: summarizeModerationCounts(list),
      });
    } catch (err) {
      console.error('Admin list reviews error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar as avaliações.' });
    }
  });

  app.post('/api/admin/reviews/:id/status', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id || '').trim();
    const nextStatus = String(req.body?.status ?? '').trim();
    if (!id || !VALID_REVIEW_STATUSES.has(nextStatus)) {
      res.status(400).json({ error: 'Status de avaliação inválido.' });
      return;
    }
    try {
      const list = await loadModeratedReviews();
      const idx = list.findIndex((r) => r && r.id === id);
      if (idx < 0) {
        res.status(404).json({ error: 'Avaliação não encontrada.' });
        return;
      }
      list[idx] = {
        ...list[idx],
        status: nextStatus,
        reviewedAt: new Date().toISOString(),
      };
      await saveModeratedReviews(list);
      res.json({
        ok: true,
        review: list[idx],
        counts: summarizeModerationCounts(list),
      });
    } catch (err) {
      console.error('Admin moderate review error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível atualizar a avaliação.' });
    }
  });

  app.delete('/api/admin/reviews/:id', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    try {
      const list = await loadModeratedReviews();
      const next = list.filter((r) => r && r.id !== id);
      if (next.length === list.length) {
        res.status(404).json({ error: 'Avaliação não encontrada.' });
        return;
      }
      await saveModeratedReviews(next);
      res.json({
        ok: true,
        counts: summarizeModerationCounts(next),
      });
    } catch (err) {
      console.error('Admin delete review error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível excluir a avaliação.' });
    }
  });

  // Anonymous WhatsApp order click counter (timestamp + product ONLY, zero personal data)
  app.post('/api/track/whatsapp-click', trackClickRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const product = String(req.body?.product ?? '').trim();
    if (!ALLOWED_CLICK_PRODUCTS.has(product)) {
      res.status(400).json({ error: 'Produto inválido.' });
      return;
    }
    try {
      const nowMs = Date.now();
      const existing = await loadWhatsAppClicks();
      existing.push({ t: nowMs, p: product });
      await saveWhatsAppClicks(existing, nowMs);
      res.status(204).end();
    } catch (err) {
      console.error('Track whatsapp click error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível registrar o clique.' });
    }
  });

  // Admin summary: anonymous WhatsApp order click totals (today, 7d, 30d)
  app.get('/api/admin/summary', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const events = await loadWhatsAppClicks();
      res.json(computeWhatsAppSummary(events, Date.now()));
    } catch (err) {
      console.error('Admin summary error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar o resumo.' });
    }
  });

  // Public flash sale state (auto-turns off when deadline passes)
  app.get('/api/flash-sale', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const saved = await db.getStoreSetting(FLASH_SALE_CONFIG_KEY);
      res.json(normalizeFlashSaleState(saved, Date.now()));
    } catch (err) {
      console.error('Get flash sale error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar a oferta relâmpago.' });
    }
  });

  // Admin flash sale management (toggle on/off, offer prices, end datetime — zero stock controls)
  app.get('/api/admin/flash-sale', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const saved = await db.getStoreSetting(FLASH_SALE_CONFIG_KEY);
      res.json(normalizeFlashSaleState(saved, Date.now()));
    } catch (err) {
      console.error('Admin get flash sale error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar a configuração da oferta.' });
    }
  });

  app.put('/api/admin/flash-sale', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const enabled = Boolean(req.body?.enabled);
    const veludoCheck = parseOfferPrice(
      req.body?.veludoPrice,
      FLASH_SALE_DEFAULTS.veludoPrice,
      FLASH_SALE_NORMAL_PRICES.veludo
    );
    const madeiraCheck = parseOfferPrice(
      req.body?.madeiraPrice,
      FLASH_SALE_DEFAULTS.madeiraPrice,
      FLASH_SALE_NORMAL_PRICES.madeira
    );

    if (!veludoCheck.ok) {
      res.status(400).json({
        error: `Informe um preço de oferta válido para o Cabide de Veludo (até R$ ${FLASH_SALE_NORMAL_PRICES.veludo.toFixed(2).replace('.', ',')}).`,
      });
      return;
    }
    if (!madeiraCheck.ok) {
      res.status(400).json({
        error: `Informe um preço de oferta válido para o Cabide de Madeira (até R$ ${FLASH_SALE_NORMAL_PRICES.madeira.toFixed(2).replace('.', ',')}).`,
      });
      return;
    }

    let endsAt = null;
    const rawEndsAt = req.body?.endsAt;
    if (rawEndsAt !== null && rawEndsAt !== undefined && String(rawEndsAt).trim() !== '') {
      const parsed = Date.parse(String(rawEndsAt).trim());
      if (!Number.isFinite(parsed)) {
        res.status(400).json({ error: 'Informe uma data e hora de término válida.' });
        return;
      }
      endsAt = new Date(parsed).toISOString();
    }

    try {
      const nowIso = new Date().toISOString();
      const record = {
        enabled,
        veludoPrice: veludoCheck.value,
        madeiraPrice: madeiraCheck.value,
        endsAt,
        updatedAt: nowIso,
      };
      await db.setStoreSetting(FLASH_SALE_CONFIG_KEY, record);
      auditAdminAction('flash_sale_update', req, `enabled=${enabled}`);
      res.json(normalizeFlashSaleState(record, Date.now()));
    } catch (err) {
      console.error('Admin update flash sale error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar a oferta relâmpago.' });
    }
  });

  // Public & Admin per-variation shipping package specs (single source of truth)
  app.get('/api/shipping-packages', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await getNormalizedShippingPackagesPayload());
    } catch (err) {
      console.error('Get shipping packages error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar as medidas das variações.' });
    }
  });

  app.get('/api/admin/shipping-packages', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await getNormalizedShippingPackagesPayload());
    } catch (err) {
      console.error('Admin get shipping packages error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar as medidas das variações.' });
    }
  });

  app.put('/api/admin/shipping-packages', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const incoming = req.body?.packages;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      res.status(400).json({ error: 'Informe o mapa de peso e medidas das variações.' });
      return;
    }

    const validVariations = getCatalogVariationsList();
    const validByKitId = new Map(validVariations.map((v) => [v.kitId, v]));

    let currentSaved = null;
    try {
      currentSaved = await db.getStoreSetting(SHIPPING_PACKAGES_KEY);
    } catch {
      currentSaved = null;
    }
    const baseItems =
      currentSaved && typeof currentSaved === 'object' && currentSaved.items && typeof currentSaved.items === 'object'
        ? { ...currentSaved.items }
        : {};

    const updatedItems = { ...baseItems };
    let changedCount = 0;

    for (const [kitId, rawSpec] of Object.entries(incoming)) {
      const meta = validByKitId.get(kitId);
      if (!meta) {
        res.status(400).json({ error: `Variação desconhecida: ${sanitizeText(kitId, 40)}.` });
        return;
      }
      if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
        res.status(400).json({ error: `Dados inválidos para ${meta.productName} — ${meta.label}.` });
        return;
      }
      const wCheck = parseShippingNumber(rawSpec.weight, 0.05, 100, `Peso de ${meta.productName} — ${meta.label} (kg)`);
      if (!wCheck.ok) {
        res.status(400).json({ error: wCheck.error });
        return;
      }
      const lCheck = parseShippingNumber(rawSpec.length, 1, 200, `Comprimento de ${meta.productName} — ${meta.label} (cm)`);
      if (!lCheck.ok) {
        res.status(400).json({ error: lCheck.error });
        return;
      }
      const wiCheck = parseShippingNumber(rawSpec.width, 1, 200, `Largura de ${meta.productName} — ${meta.label} (cm)`);
      if (!wiCheck.ok) {
        res.status(400).json({ error: wiCheck.error });
        return;
      }
      const hCheck = parseShippingNumber(rawSpec.height, 1, 200, `Altura de ${meta.productName} — ${meta.label} (cm)`);
      if (!hCheck.ok) {
        res.status(400).json({ error: hCheck.error });
        return;
      }
      updatedItems[kitId] = {
        weight: wCheck.value,
        length: lCheck.value,
        width: wiCheck.value,
        height: hCheck.value,
      };
      changedCount += 1;
    }

    if (changedCount === 0) {
      res.status(400).json({ error: 'Nenhuma variação válida foi enviada para salvar.' });
      return;
    }

    try {
      await db.setStoreSetting(SHIPPING_PACKAGES_KEY, {
        items: updatedItems,
        updatedAt: new Date().toISOString(),
      });
      auditAdminAction('shipping_packages_update', req, `count=${changedCount}`);
      res.json(await getNormalizedShippingPackagesPayload());
    } catch (err) {
      console.error('Admin update shipping packages error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar o peso e as medidas.' });
    }
  });

  // Melhor Envio OAuth2 routes (credentials & tokens strictly server-side)
  const meCookieBase = {
    httpOnly: true,
    secure: isProd,
    sameSite: useCrossSiteCookie ? 'none' : 'lax',
    path: '/',
    ...(useCrossSiteCookie ? { partitioned: true } : {}),
  };
  // First-party cookie set on top-level popup navigation (/api/melhorenvio/oauth-start)
  const meStateCookieBase = {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: MELHOR_ENVIO_CALLBACK_PATH,
  };

  const MELHOR_ENVIO_SHIPMENTS_KEY = 'melhorenvio_shipments';
  const MAX_SHIPMENT_HISTORY = 200;

  async function readShipmentHistory() {
    try {
      const raw = await db.getStoreSetting(MELHOR_ENVIO_SHIPMENTS_KEY);
      return Array.isArray(raw?.items) ? raw.items : [];
    } catch {
      return [];
    }
  }

  async function upsertShipmentRecord(recordId, patch) {
    try {
      const now = new Date().toISOString();
      const items = await readShipmentHistory();
      const idx = items.findIndex((item) => item?.id === recordId);
      if (idx >= 0) {
        items[idx] = { ...items[idx], ...patch, id: recordId, updatedAt: now };
      } else {
        items.unshift({
          id: recordId,
          orderCode: '',
          protocol: '',
          service: null,
          status: 'cart',
          price: null,
          printUrl: null,
          ...patch,
          createdAt: now,
          updatedAt: now,
        });
      }
      const trimmed = items.slice(0, MAX_SHIPMENT_HISTORY);
      await db.setStoreSetting(MELHOR_ENVIO_SHIPMENTS_KEY, { items: trimmed });
      return trimmed.find((item) => item?.id === recordId) || null;
    } catch (err) {
      console.error('Failed to persist shipment history:', err?.message || err);
      return null;
    }
  }

  const ORDER_SHIPPING_SELECTIONS_KEY = 'order_shipping_selections_v1';
  const ORDER_ME_CART_STATE_KEY = 'order_me_cart_state_v1';
  const ACTIVE_ME_SHIPMENT_STATUSES = new Set([
    'cart',
    'pending',
    'released',
    'paid',
    'generated',
    'posted',
    'delivered',
  ]);
  const GENERATED_ME_SHIPMENT_STATUSES = new Set([
    'generated',
    'posted',
    'released',
    'delivered',
  ]);

  function sanitizeShippingServiceSelection(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const serviceId = Number(raw.id ?? raw.serviceId ?? raw.service);
    if (!Number.isInteger(serviceId) || serviceId <= 0) return null;
    const rawPrice = Number(raw.price);
    const deliveryTime = Number(raw.deliveryTime ?? raw.delivery_time);
    return {
      serviceId,
      company: sanitizeText(raw.company || '', 60),
      name: sanitizeText(raw.name || '', 60),
      price: Number.isFinite(rawPrice) && rawPrice >= 0 ? Number(rawPrice.toFixed(2)) : null,
      deliveryTime: Number.isInteger(deliveryTime) && deliveryTime > 0 ? deliveryTime : null,
    };
  }

  function sanitizeMelhorEnvioDataForLog(data) {
    const REDACT_KEYS = new Set([
      'access_token',
      'refresh_token',
      'authorization',
      'token',
      'secret',
      'client_secret',
      'document',
      'company_document',
      'cpf',
      'cnpj',
      'email',
      'phone',
      'address',
      'number',
      'complement',
      'district',
      'name',
    ]);
    const scrub = (val, depth = 0) => {
      if (depth > 4) return '[depth]';
      if (val === null || val === undefined) return val;
      if (typeof val === 'string') return val.slice(0, 240);
      if (typeof val === 'number' || typeof val === 'boolean') return val;
      if (Array.isArray(val)) return val.slice(0, 12).map((x) => scrub(x, depth + 1));
      if (typeof val === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(val).slice(0, 25)) {
          out[k] = REDACT_KEYS.has(k.toLowerCase()) ? '[redacted]' : scrub(v, depth + 1);
        }
        return out;
      }
      return String(val).slice(0, 120);
    };
    try {
      return JSON.stringify(scrub(data));
    } catch {
      return '[unserializable]';
    }
  }

  function computeOrderMelhorEnvioCartInfo(orderCode, shipmentsList, cartState) {
    const matching = Array.isArray(shipmentsList)
      ? shipmentsList.filter((sh) => sh?.orderCode === orderCode)
      : [];
    const active = matching.find((sh) =>
      ACTIVE_ME_SHIPMENT_STATUSES.has(String(sh?.status || '').toLowerCase())
    );
    if (active) {
      const st = String(active.status || '').toLowerCase();
      if (GENERATED_ME_SHIPMENT_STATUSES.has(st)) {
        return {
          status: 'generated',
          label: 'Etiqueta gerada',
          error: null,
          shipmentId: String(active.id || ''),
          protocol: active.protocol || null,
        };
      }
      return {
        status: 'cart',
        label: 'No carrinho do Melhor Envio',
        error: null,
        shipmentId: String(active.id || ''),
        protocol: active.protocol || null,
      };
    }
    if (cartState?.status === 'error' && cartState?.error) {
      return {
        status: 'error',
        label: 'Erro ao enviar',
        error: String(cartState.error),
        shipmentId: null,
        protocol: null,
      };
    }
    const cancelledOnly = matching.find(
      (sh) => String(sh?.status || '').toLowerCase() === 'cancelled'
    );
    if (cancelledOnly) {
      return {
        status: 'cancelled',
        label: 'Cancelado no Melhor Envio',
        error: null,
        shipmentId: String(cancelledOnly.id || ''),
        protocol: cancelledOnly.protocol || null,
      };
    }
    return {
      status: 'not_sent',
      label: 'Ainda não enviado',
      error: null,
      shipmentId: null,
      protocol: null,
    };
  }

  async function saveOrderMeCartState(orderCode, statePatch) {
    try {
      const map = await loadJsonObjectSetting(ORDER_ME_CART_STATE_KEY);
      if (statePatch === null) {
        delete map[orderCode];
      } else {
        map[orderCode] = { ...statePatch, updatedAt: new Date().toISOString() };
      }
      await db.setStoreSetting(ORDER_ME_CART_STATE_KEY, map);
    } catch (err) {
      console.error('Failed to persist ME cart state:', err?.message || err);
    }
  }

  const activeMeCartLocks = new Set();

  async function sendOrderToMelhorEnvioCart(
    orderCode,
    { req = null, serviceIdOverride = null, toOverride = null, volumeOverride = null, trigger = 'auto' } = {}
  ) {
    const cleanCode = normalizeOrderCode(orderCode);
    if (!cleanCode) {
      return { ok: false, status: 400, error: 'Código de pedido inválido.' };
    }
    if (activeMeCartLocks.has(cleanCode)) {
      return { ok: false, status: 409, error: 'Envio para o carrinho do Melhor Envio já está em andamento para este pedido.' };
    }
    activeMeCartLocks.add(cleanCode);
    try {

    const recordError = async (httpStatus, errorMsg, extraLog = {}) => {
      await saveOrderMeCartState(cleanCode, {
        status: 'error',
        error: errorMsg,
        httpStatus: httpStatus || 0,
        trigger,
      });
      console.error(
        '[MELHOR_ENVIO_CART_ERROR]',
        JSON.stringify({
          orderCode: cleanCode,
          trigger,
          httpStatus: httpStatus || 0,
          error: errorMsg,
          ...extraLog,
        })
      );
      return { ok: false, status: httpStatus || 500, error: errorMsg };
    };

    const existingItems = await readShipmentHistory();
    const existingActive = existingItems.find(
      (sh) =>
        sh?.orderCode === cleanCode &&
        ACTIVE_ME_SHIPMENT_STATUSES.has(String(sh?.status || '').toLowerCase())
    );
    if (existingActive) {
      await saveOrderMeCartState(cleanCode, {
        status: GENERATED_ME_SHIPMENT_STATUSES.has(String(existingActive.status || '').toLowerCase())
          ? 'generated'
          : 'cart',
        shipmentId: String(existingActive.id),
        protocol: existingActive.protocol || null,
        error: null,
        trigger,
      });
      return {
        ok: true,
        alreadyExists: true,
        order: {
          id: String(existingActive.id),
          protocol: existingActive.protocol || '',
          status: existingActive.status || 'cart',
          price: existingActive.price ?? null,
        },
      };
    }

    const { session, reason } = await resolveActiveMelhorEnvioSessionWithReason(req);
    if (!session) {
      const reasonMsg =
        reason === 'sandbox_mismatch'
          ? 'Token do Melhor Envio pertence a outro ambiente (Sandbox vs Produção). Reconecte a conta no Painel Admin.'
          : reason === 'expired' || reason === 'refresh_failed'
          ? 'Sessão do Melhor Envio expirada. Reconecte a conta no Painel Admin.'
          : 'Conecte sua conta do Melhor Envio no Painel Administrativo primeiro.';
      return recordError(401, reasonMsg, { reason });
    }

    const order = await db.findOrderByCode(cleanCode);
    if (!order) {
      return recordError(404, 'Pedido não encontrado.');
    }
    const orderStatus = String(order.status || 'awaiting_payment');
    if (orderStatus !== 'paid' && orderStatus !== 'delivered') {
      return recordError(
        409,
        'Pagamento não confirmado. O envio ao Melhor Envio só é liberado após a confirmação bancária real do Pix na Cora.'
      );
    }

    const [storedSender, savedRecipient, selectionsMap, shippingPackagesMap] =
      await Promise.all([
        db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY).catch(() => null),
        db.getOrderShippingDetails(cleanCode),
        loadJsonObjectSetting(ORDER_SHIPPING_SELECTIONS_KEY),
        getNormalizedShippingPackagesMap(),
      ]);

    const { sender: fromParty, missingFields: senderMissing } =
      validateSenderFields(storedSender);
    const from = toMelhorEnvioParty(fromParty);
    if (!from) {
      const msg =
        senderMissing.length > 0
          ? `Complete e salve os dados do remetente no Painel Admin (faltando: ${senderMissing.join(', ')}).`
          : 'Cadastre e salve os dados completos do remetente no Painel Admin.';
      return recordError(400, msg, { senderMissing });
    }

    const savedSelection = selectionsMap[cleanCode] || null;
    const service = Number(serviceIdOverride ?? savedSelection?.serviceId);
    if (!Number.isInteger(service) || service <= 0) {
      return recordError(
        400,
        'Este pedido ainda não tem um serviço de frete salvo. Clique em "Carregar opções de frete" e escolha a transportadora antes de enviar.'
      );
    }

    const mergedToInput = {
      name: toOverride?.name ?? savedRecipient?.name ?? order.firstName,
      phone: toOverride?.phone ?? savedRecipient?.phone ?? '',
      email: toOverride?.email ?? savedRecipient?.email ?? '',
      document: toOverride?.document ?? savedRecipient?.document ?? '',
      address: toOverride?.address ?? savedRecipient?.address ?? '',
      number: toOverride?.number ?? savedRecipient?.number ?? '',
      complement: toOverride?.complement ?? savedRecipient?.complement ?? '',
      district: toOverride?.district ?? savedRecipient?.district ?? '',
      city: toOverride?.city ?? savedRecipient?.city ?? '',
      stateAbbr: toOverride?.stateAbbr ?? savedRecipient?.stateAbbr ?? '',
      postalCode: toOverride?.postalCode ?? savedRecipient?.postalCode ?? '',
    };
    const toNormalized = normalizeSenderForStorage(mergedToInput);
    const to = toMelhorEnvioParty(toNormalized);
    if (!to) {
      return recordError(
        400,
        'Complete os dados obrigatórios do destinatário do pedido (nome, CPF/CNPJ válido, e-mail, telefone com DDD, endereço, número, bairro, cidade, UF e CEP).'
      );
    }

    const hasManualVolume =
      volumeOverride?.width !== undefined &&
      volumeOverride?.height !== undefined &&
      volumeOverride?.length !== undefined &&
      volumeOverride?.weight !== undefined;
    const builtOrderPkg = buildPackageFromOrderItems(order.items, shippingPackagesMap);
    if (!hasManualVolume && !builtOrderPkg.ok) {
      return recordError(400, builtOrderPkg.error);
    }
    const orderPkg = builtOrderPkg.ok
      ? builtOrderPkg.pkg
      : { width: 0, height: 0, length: 0, weight: 0 };
    const width = Number(volumeOverride?.width ?? orderPkg.width);
    const height = Number(volumeOverride?.height ?? orderPkg.height);
    const length = Number(volumeOverride?.length ?? orderPkg.length);
    const weight = Number(volumeOverride?.weight ?? orderPkg.weight);
    if (
      !Number.isFinite(width) || width < 1 || width > 200 ||
      !Number.isFinite(height) || height < 1 || height > 200 ||
      !Number.isFinite(length) || length < 1 || length > 200 ||
      !Number.isFinite(weight) || weight < 0.05 || weight > 100
    ) {
      return recordError(400, 'Dados do volume inválidos.');
    }

    const products = Array.isArray(order.items) && order.items.length > 0
      ? order.items.map((it) => ({
          name: sanitizeText(`${it.productName} (${it.label})`, 80),
          quantity: Number.isInteger(Number(it.qty)) && Number(it.qty) > 0 ? Number(it.qty) : 1,
          unitary_value: Number((Number(it.price) || 89.9).toFixed(2)),
        }))
      : [
          {
            name: 'Pedido CABIDE BOM',
            quantity: 1,
            unitary_value: Number((Number(order.total) || 89.9).toFixed(2)),
          },
        ];

    const insuranceValue = Number(
      products
        .reduce((sum, p) => sum + p.quantity * p.unitary_value, 0)
        .toFixed(2)
    );
    const payload = {
      service,
      from,
      to,
      products,
      volumes: [{ height, width, length, weight }],
      options: {
        insurance_value: Math.max(1, insuranceValue),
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
        const apiError = extractMelhorEnvioError(
          result.data,
          'Não foi possível adicionar o envio ao carrinho do Melhor Envio.'
        );
        return recordError(
          result.status >= 400 && result.status < 500 ? result.status : 500,
          apiError,
          {
            httpStatus: result.status,
            contentType: result.contentType || null,
            finalUrl: result.finalUrl || null,
            redirected: Boolean(result.redirected),
            requestId: result.requestId || null,
            responseBody: sanitizeMelhorEnvioDataForLog(result.data),
            rawPreview: result.rawPreview || null,
          }
        );
      }

      const createdId = String(result.data.id);
      const protocol = sanitizeText(result.data.protocol, 60);
      const status = sanitizeText(result.data.status, 40) || 'cart';
      await upsertShipmentRecord(createdId, {
        orderCode: cleanCode,
        protocol,
        service,
        company: savedSelection?.company || '',
        serviceName: savedSelection?.name || '',
        deliveryTime: savedSelection?.deliveryTime ?? null,
        status,
        price: result.data.price ?? savedSelection?.price ?? null,
      });
      await saveOrderMeCartState(cleanCode, {
        status: 'cart',
        shipmentId: createdId,
        protocol,
        error: null,
        trigger,
      });
      console.log(
        '[MELHOR_ENVIO_CART_CREATED]',
        JSON.stringify({ orderCode: cleanCode, shipmentId: createdId, protocol, service, trigger })
      );
      return {
        ok: true,
        alreadyExists: false,
        order: {
          id: createdId,
          protocol,
          status,
          price: result.data.price ?? savedSelection?.price ?? null,
        },
      };
    } catch (err) {
      return recordError(
        500,
        'Erro de comunicação ao adicionar o envio ao carrinho do Melhor Envio.',
        {
          endpoint: `${getMelhorEnvioBaseUrl()}/api/v2/me/cart`,
          env: isMelhorEnvioSandbox() ? 'sandbox' : 'production',
          exception: formatMelhorEnvioExceptionForLog(err),
        }
      );
    }
    } finally {
      activeMeCartLocks.delete(cleanCode);
    }
  }

  async function cancelMelhorEnvioShipmentForOrder(orderCode, { onlyCart = false } = {}) {
    const cleanCode = normalizeOrderCode(orderCode);
    if (!cleanCode) return { attempted: false, ok: true, error: null };
    const items = await readShipmentHistory();
    const active = items.find(
      (sh) =>
        sh?.orderCode === cleanCode &&
        ACTIVE_ME_SHIPMENT_STATUSES.has(String(sh?.status || '').toLowerCase())
    );
    if (!active || !isValidOrderUuid(String(active.id || ''))) {
      return { attempted: false, ok: true, error: null };
    }

    const st = String(active.status || '').toLowerCase();
    const isCartOnly = st === 'cart' || st === 'pending';
    if (onlyCart && !isCartOnly) {
      return { attempted: false, ok: true, error: null };
    }

    const session = await resolveActiveMelhorEnvioSession(null);
    if (!session) {
      return {
        attempted: true,
        ok: false,
        error: 'Conta do Melhor Envio desconectada — cancele o envio manualmente no Melhor Envio.',
      };
    }

    const shipmentId = String(active.id);
    try {
      let result;
      if (isCartOnly) {
        result = await callMelhorEnvioApi(
          session,
          `/api/v2/me/cart/${shipmentId}`,
          'DELETE'
        );
      } else {
        result = await callMelhorEnvioApi(
          session,
          '/api/v2/me/shipment/cancel',
          'POST',
          {
            order: {
              id: shipmentId,
              reason_id: '2',
              description: 'Pedido cancelado pelo cliente CABIDE BOM',
            },
          }
        );
      }
      if (!result.ok) {
        const msg = extractMelhorEnvioError(
          result.data,
          'Não foi possível cancelar o envio no Melhor Envio.'
        );
        console.error(
          '[MELHOR_ENVIO_CANCEL_ERROR]',
          JSON.stringify({
            orderCode: cleanCode,
            shipmentId,
            status: result.status,
            isCartOnly,
            responseBody: sanitizeMelhorEnvioDataForLog(result.data),
          })
        );
        return { attempted: true, ok: false, error: msg };
      }

      if (!isCartOnly && result.data?.[shipmentId]?.canceled === false) {
        return {
          attempted: true,
          ok: false,
          error: 'O Melhor Envio não permitiu cancelar esta etiqueta automaticamente.',
        };
      }

      await upsertShipmentRecord(shipmentId, {
        status: 'cancelled',
        cancelledAt: new Date().toISOString(),
      });
      await saveOrderMeCartState(cleanCode, {
        status: 'cancelled',
        shipmentId,
        error: null,
        trigger: 'order_cancelled',
      });
      return { attempted: true, ok: true, error: null };
    } catch (err) {
      const msg = 'Erro de comunicação ao cancelar o envio no Melhor Envio.';
      console.error(
        '[MELHOR_ENVIO_CANCEL_ERROR]',
        JSON.stringify({ orderCode: cleanCode, shipmentId, exception: err?.message || 'failed' })
      );
      return { attempted: true, ok: false, error: msg };
    }
  }

  onOrderPaidMelhorEnvioHook = (orderCode) =>
    sendOrderToMelhorEnvioCart(orderCode, { trigger: 'cora_paid' });

  app.post('/api/admin/orders/:code/melhorenvio-quotes', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    try {
      const session = await resolveActiveMelhorEnvioSession(req);
      if (!session) {
        res.status(401).json({
          error: 'Conecte sua conta do Melhor Envio no Painel Administrativo primeiro.',
        });
        return;
      }
      const [order, savedRecipient, storedSender, shippingPackagesMap] =
        await Promise.all([
          db.findOrderByCode(code),
          db.getOrderShippingDetails(code),
          db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY).catch(() => null),
          getNormalizedShippingPackagesMap(),
        ]);
      if (!order) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }
      const fromCep = normalizeCep(normalizeSenderInputObject(storedSender).postalCode);
      const toCep = normalizeCep(savedRecipient?.postalCode);
      if (!fromCep) {
        res.status(400).json({ error: 'CEP de origem não configurado no Painel Admin.' });
        return;
      }
      if (!toCep) {
        res.status(400).json({ error: 'Este pedido não possui CEP de destino salvo.' });
        return;
      }
      const built = buildPackageFromOrderItems(order.items, shippingPackagesMap);
      if (!built.ok) {
        res.status(400).json({ error: built.error });
        return;
      }
      const { width, height, length, weight, insuranceValue, quantity } = built.pkg;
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
      const rawQuotes = result.ok ? extractMelhorEnvioQuotesList(result.data) : null;
      if (!result.ok || !rawQuotes) {
        const apiMsg = extractMelhorEnvioError(
          result.data,
          'Não foi possível carregar as opções de frete do Melhor Envio.'
        );
        console.error(
          '[MELHOR_ENVIO_ADMIN_QUOTE_ERROR]',
          JSON.stringify({
            orderCode: code,
            status: result.status,
            responseBody: sanitizeMelhorEnvioDataForLog(result.data),
          })
        );
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: apiMsg,
        });
        return;
      }
      const quotes = rawQuotes
        .filter((q) => !q?.error && Number(q?.id) > 0)
        .map((q) => ({
          id: Number(q.id),
          name: sanitizeText(q?.name, 60),
          company: sanitizeText(q?.company?.name, 60),
          price: q?.custom_price ?? q?.price ?? null,
          deliveryTime: Number(q?.custom_delivery_time ?? q?.delivery_time) || null,
        }));
      res.json({ quotes, package: { width, height, length, weight, insuranceValue } });
    } catch (err) {
      console.error('Admin order quotes error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao consultar opções de frete.' });
    }
  });

  app.post('/api/admin/orders/:code/send-melhorenvio', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    const serviceIdOverride =
      req.body?.serviceId !== undefined && req.body?.serviceId !== null && req.body?.serviceId !== ''
        ? Number(req.body.serviceId)
        : null;
    if (serviceIdOverride !== null) {
      if (!Number.isInteger(serviceIdOverride) || serviceIdOverride <= 0) {
        res.status(400).json({ error: 'Escolha um serviço de frete válido.' });
        return;
      }
      // Persist admin-chosen service for orders placed before automatic saving existed
      try {
        const selections = await loadJsonObjectSetting(ORDER_SHIPPING_SELECTIONS_KEY);
        const selObj = sanitizeShippingServiceSelection({
          id: serviceIdOverride,
          company: req.body?.company || '',
          name: req.body?.name || '',
          price: req.body?.price,
          deliveryTime: req.body?.deliveryTime,
        });
        if (selObj) {
          selections[code] = { ...selObj, savedAt: new Date().toISOString() };
          await db.setStoreSetting(ORDER_SHIPPING_SELECTIONS_KEY, selections);
        }
      } catch (err) {
        console.error('Failed to persist chosen shipping service:', err?.message || err);
      }
    }

    const result = await sendOrderToMelhorEnvioCart(code, {
      req,
      serviceIdOverride,
      trigger: 'admin_manual',
    });
    if (!result.ok) {
      res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
        error: result.error,
      });
      return;
    }
    auditAdminAction('melhorenvio_admin_send_cart', req, `order=${code}`);
    res.status(result.alreadyExists ? 200 : 201).json({
      ok: true,
      alreadyExists: Boolean(result.alreadyExists),
      order: result.order,
      message: result.alreadyExists
        ? 'Este pedido já está no carrinho do Melhor Envio.'
        : 'Pedido enviado para o carrinho do Melhor Envio com sucesso! Nenhuma etiqueta foi comprada.',
    });
  });


  // Public status: strictly returns availability boolean (zero internal flags, sender data, origin CEP, or tokens)
  app.get('/api/melhorenvio/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const creds = getMelhorEnvioCredentials();
    const configured = creds.clientIdPresent && creds.clientSecretPresent;
    const session = await resolveActiveMelhorEnvioSession(req);
    let originConfigured = false;
    try {
      const sender = await db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY);
      const norm = normalizeSenderInputObject(sender);
      originConfigured = Boolean(normalizeCep(norm.postalCode));
    } catch {
      originConfigured = false;
    }
    res.json({
      available: Boolean(configured && session && originConfigured),
    });
  });

  // Admin-only Melhor Envio status, sender settings, and real orders for label generation
  app.get('/api/admin/melhorenvio/status', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const creds = getMelhorEnvioCredentials();
    const configured = creds.clientIdPresent && creds.clientSecretPresent;
    const { session, reason } = await resolveActiveMelhorEnvioSessionWithReason(req);
    try {
      const rawSender = await db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY);
      const senderNorm = rawSender ? normalizeSenderInputObject(rawSender) : null;
      const originConfigured = Boolean(senderNorm && normalizeCep(senderNorm.postalCode));
      res.json({
        configured,
        connected: Boolean(session),
        connectionIssue: session ? null : reason,
        sandbox: isMelhorEnvioSandbox(),
        baseUrl: getMelhorEnvioBaseUrl(),
        redirectUri: getMelhorEnvioRedirectUri(),
        expiresAt: session ? new Date(session.expiresAt).toISOString() : null,
        originConfigured,
        sender: rawSender ? { ...rawSender, ...senderNorm } : null,
      });
    } catch (err) {
      console.error('Admin Melhor Envio status error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar o status do Melhor Envio.' });
    }
  });

  // Admin-only safe OAuth2 diagnostics: never exposes secrets, client ID value, tokens, or codes
  app.get('/api/admin/melhorenvio/diagnose', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const creds = getMelhorEnvioCredentials();
    const sandbox = isMelhorEnvioSandbox();
    const baseUrl = getMelhorEnvioBaseUrl();
    const redirectInfo = getMelhorEnvioRedirectUriInfo();
    const userAgent = getMelhorEnvioUserAgent();

    let probe = {
      tested: false,
      clientAuthStatus: 'missing_credentials',
      httpStatus: null,
      oauthError: null,
      basicAuthFallbackError: null,
      recommendation:
        'Configure MELHOR_ENVIO_CLIENT_ID e MELHOR_ENVIO_CLIENT_SECRET do aplicativo Sandbox nas variáveis secretas do servidor.',
    };

    if (creds.clientIdPresent && creds.clientSecretPresent) {
      try {
        const probeBody = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          redirect_uri: redirectInfo.uri,
          code: 'diagnostic_probe_not_real_code',
        }).toString();

        const formResp = await fetch(`${baseUrl}/oauth/token`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': userAgent,
          },
          body: probeBody,
          signal: AbortSignal.timeout(10_000),
        });
        const formData = await formResp.json().catch(() => ({}));
        const formErr =
          typeof formData?.error === 'string' && KNOWN_OAUTH_ERRORS.has(formData.error)
            ? formData.error
            : 'unknown';

        if (formErr === 'invalid_client' || formResp.status === 401) {
          // Cross-check HTTP Basic Auth to distinguish format vs invalid credentials
          const basicHeader = Buffer.from(
            `${creds.clientId}:${creds.clientSecret}`,
            'utf8'
          ).toString('base64');
          const basicResp = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded',
              Authorization: `Basic ${basicHeader}`,
              'User-Agent': userAgent,
            },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              redirect_uri: redirectInfo.uri,
              code: 'diagnostic_probe_not_real_code',
            }).toString(),
            signal: AbortSignal.timeout(10_000),
          });
          const basicData = await basicResp.json().catch(() => ({}));
          const basicErr =
            typeof basicData?.error === 'string' && KNOWN_OAUTH_ERRORS.has(basicData.error)
              ? basicData.error
              : 'unknown';

          const basicPassedClientAuth =
            basicResp.status !== 401 && basicErr !== 'invalid_client';

          probe = {
            tested: true,
            clientAuthStatus: basicPassedClientAuth
              ? 'basic_auth_required'
              : 'invalid_client',
            httpStatus: formResp.status,
            oauthError: formErr,
            basicAuthFallbackError: basicErr,
            recommendation: basicPassedClientAuth
              ? 'O servidor aceitou autenticação Basic Auth, mas recusou credenciais no corpo.'
              : sandbox
              ? 'O Sandbox do Melhor Envio recusou MELHOR_ENVIO_CLIENT_ID / MELHOR_ENVIO_CLIENT_SECRET (invalid_client). Confirme se ambos pertencem ao mesmo aplicativo criado em sandbox.melhorenvio.com.br (Área Dev.), se não são credenciais de Produção (melhorenvio.com.br) e se o Secret atual não foi regenerado.'
              : 'O ambiente de Produção do Melhor Envio recusou MELHOR_ENVIO_CLIENT_ID / MELHOR_ENVIO_CLIENT_SECRET (invalid_client). Confirme se não são credenciais do Sandbox.',
          };
        } else {
          // Passed client authentication (expected invalid_grant/invalid_request for dummy code)
          probe = {
            tested: true,
            clientAuthStatus: 'valid',
            httpStatus: formResp.status,
            oauthError: formErr,
            basicAuthFallbackError: null,
            recommendation:
              'Credenciais aceitas pelo Melhor Envio! Se ainda houver erro ao conectar, verifique se a URL de callback cadastrada no app é exatamente igual à exibida abaixo.',
          };
        }
      } catch (err) {
        console.error('Melhor Envio diagnostic probe error:', err?.message || 'failed');
        probe = {
          tested: true,
          clientAuthStatus: 'network_error',
          httpStatus: null,
          oauthError: null,
          basicAuthFallbackError: null,
          recommendation:
            'Falha de rede ao consultar o endpoint /oauth/token do Melhor Envio.',
        };
      }
    }

    res.json({
      sandbox,
      baseUrl,
      redirectUri: redirectInfo.uri,
      redirectUriSource: redirectInfo.source,
      userAgent,
      credentials: {
        clientIdPresent: creds.clientIdPresent,
        clientIdLength: creds.clientIdLength,
        clientIdIsNumeric: creds.clientIdIsNumeric,
        clientIdHadWhitespaceOrQuotes: creds.clientIdHadWhitespaceOrQuotes,
        clientSecretPresent: creds.clientSecretPresent,
        clientSecretLength: creds.clientSecretLength,
        clientSecretHadWhitespaceOrQuotes: creds.clientSecretHadWhitespaceOrQuotes,
      },
      probe,
    });
  });

  app.get('/api/admin/melhorenvio/sender', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const sender = await db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY);
      res.json({ sender: sender || null });
    } catch (err) {
      console.error('Admin get sender error:', err?.message || err);
      res.status(500).json({ error: 'Erro ao carregar dados do remetente.' });
    }
  });

  app.put('/api/admin/melhorenvio/sender', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { sender, missingFields } = validateSenderFields(req.body);
    if (!sender) {
      res.status(400).json({
        error: `Verifique os seguintes campos do remetente: ${missingFields.join(', ')}.`,
        missingFields,
      });
      return;
    }
    try {
      await db.setStoreSetting(MELHOR_ENVIO_SENDER_KEY, {
        ...sender,
        updatedAt: new Date().toISOString(),
      });
      auditAdminAction('update_melhorenvio_sender', req, `cep=${sender.postalCode}`);
      res.json({ ok: true, sender });
    } catch (err) {
      console.error('Admin save sender error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar os dados do remetente.' });
    }
  });

  app.get('/api/admin/orders', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const allOrders = await db.listAllOrders();
      const recent = allOrders.slice(0, 100);
      const shippingMap = await db.listOrderShippingDetailsByCodes(
        recent.map((o) => o.code)
      );
      const coraPaymentsMap = await loadCoraPaymentsMap();
      const shippingPackagesMap = await getNormalizedShippingPackagesMap();
      const customerIds = Array.from(
        new Set(recent.map((o) => o.customerId).filter(Boolean))
      );
      const customerMap = new Map();
      const addrMap =
        customerIds.length > 0
          ? await db.listAddressesByCustomerIds(customerIds)
          : new Map();
      for (const cid of customerIds) {
        const c = await db.findCustomerById(cid);
        if (c) customerMap.set(cid, c);
      }

      const orders = recent.map((ord) => {
        const savedRecipient = shippingMap.get(ord.code) || null;
        const coraRec = coraPaymentsMap[ord.code] || null;
        const customer = ord.customerId ? customerMap.get(ord.customerId) : null;
        const custAddrs = ord.customerId ? addrMap.get(ord.customerId) || [] : [];
        const defAddr = custAddrs.find((a) => a.isDefault) || custAddrs[0] || null;
        const fallbackCity = normalizeRecipientSnapshot({}, ord.city);
        const recipient = {
          name: savedRecipient?.name || customer?.fullName || ord.firstName || '',
          phone:
            savedRecipient?.phone ||
            normalizePhoneDigits(customer?.phoneRaw || customer?.phone || ''),
          email: savedRecipient?.email || customer?.email || '',
          document:
            savedRecipient?.document ||
            normalizeDocumentDigits(customer?.cpf || ''),
          address: savedRecipient?.address || defAddr?.street || '',
          number: savedRecipient?.number || defAddr?.number || '',
          complement: savedRecipient?.complement || defAddr?.complement || '',
          district: savedRecipient?.district || defAddr?.district || '',
          city: savedRecipient?.city || defAddr?.city || fallbackCity?.city || '',
          stateAbbr:
            savedRecipient?.stateAbbr ||
            defAddr?.state ||
            fallbackCity?.stateAbbr ||
            '',
          postalCode:
            savedRecipient?.postalCode || normalizeCep(defAddr?.cep || ''),
        };

        return {
          code: ord.code,
          firstName: ord.firstName,
          city: ord.city,
          items: ord.items,
          total: ord.total,
          status: ord.status || 'awaiting_payment',
          deliveryStatus: ord.deliveryStatus || 'pending',
          createdAt: ord.createdAt,
          coraInvoiceId: coraRec?.coraInvoiceId || null,
          paymentMethod: coraRec?.paymentMethod || null,
          recipient,
          packageEstimate: estimatePackageFromOrderItems(ord.items, shippingPackagesMap),
        };
      });

      res.json({ orders });
    } catch (err) {
      console.error('Admin list orders error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar os pedidos.' });
    }
  });

  app.get('/api/melhorenvio/auth-url', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { clientId } = getMelhorEnvioCredentials();
    if (!clientId) {
      res.status(400).json({
        error:
          'MELHOR_ENVIO_CLIENT_ID não está configurado nas variáveis de ambiente do servidor.',
      });
      return;
    }

    const ticket = createMelhorEnvioStartTicket();
    res.json({
      url: `${MELHOR_ENVIO_START_PATH}?ticket=${encodeURIComponent(ticket)}`,
      redirectUri: getMelhorEnvioRedirectUri(),
      sandbox: isMelhorEnvioSandbox(),
    });
  });

  // First-party top-level redirect endpoint: sets CSRF state cookie in popup context
  // so Chrome never drops it across iframe -> popup -> OAuth callback
  app.get(MELHOR_ENVIO_START_PATH, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const scriptNonce = crypto.randomBytes(16).toString('base64');
    const ticket =
      typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';

    if (!consumeMelhorEnvioStartTicket(ticket)) {
      res
        .status(400)
        .type('html')
        .send(
          renderMelhorEnvioCallbackHtml(
            false,
            'Link de autorização inválido ou expirado. Clique novamente em "Conectar conta" no Painel Admin.',
            scriptNonce
          )
        );
      return;
    }

    const { clientId } = getMelhorEnvioCredentials();
    if (!clientId) {
      res
        .status(500)
        .type('html')
        .send(
          renderMelhorEnvioCallbackHtml(
            false,
            'MELHOR_ENVIO_CLIENT_ID não está configurado nas variáveis de ambiente do servidor.',
            scriptNonce
          )
        );
      return;
    }

    const { state, nonce } = createMelhorEnvioOAuthState();
    res.cookie(MELHOR_ENVIO_STATE_COOKIE, nonce, {
      ...meStateCookieBase,
      maxAge: MELHOR_ENVIO_STATE_TTL_MS,
    });

    const scope =
      cleanEnvValue(process.env.MELHOR_ENVIO_SCOPES).value ||
      MELHOR_ENVIO_DEFAULT_SCOPES;

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getMelhorEnvioRedirectUri(),
      response_type: 'code',
      scope,
      state,
    });

    res.redirect(
      302,
      `${getMelhorEnvioBaseUrl()}/oauth/authorize?${params.toString()}`
    );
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

      const { clientId, clientSecret } = getMelhorEnvioCredentials();
      const redirectUri = getMelhorEnvioRedirectUri();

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
        const tokenForm = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          code,
        }).toString();

        const tokenResp = await fetch(`${getMelhorEnvioBaseUrl()}/oauth/token`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': getMelhorEnvioUserAgent(),
          },
          body: tokenForm,
          signal: AbortSignal.timeout(12_000),
        });

        const tokenRawText = await tokenResp.text().catch(() => '');
        let tokenData = {};
        if (tokenRawText) {
          try {
            tokenData = JSON.parse(tokenRawText) || {};
          } catch {
            tokenData = {};
          }
        }
        const receivedAccessToken =
          typeof tokenData?.access_token === 'string'
            ? tokenData.access_token.trim()
            : '';
        if (!tokenResp.ok || !receivedAccessToken) {
          const safeOAuthErr =
            typeof tokenData?.error === 'string' && KNOWN_OAUTH_ERRORS.has(tokenData.error)
              ? tokenData.error
              : 'unknown';
          console.error(
            `[MELHOR_ENVIO_OAUTH_ERROR] POST ${getMelhorEnvioBaseUrl()}/oauth/token -> HTTP ${tokenResp.status} | sandbox=${isMelhorEnvioSandbox()} | ${formatSafeMelhorEnvioLogDetail(tokenData, tokenRawText)}`
          );
          res
            .status(500)
            .type('html')
            .send(
              renderMelhorEnvioCallbackHtml(
                false,
                mapMelhorEnvioOAuthError(safeOAuthErr, redirectUri),
                scriptNonce
              )
            );
          return;
        }

        const sessionId = crypto.randomBytes(32).toString('hex');
        saveMelhorEnvioSession(sessionId, tokenData);
        const savedEntry = getMelhorEnvioSession(sessionId);
        if (savedEntry) {
          await persistActiveMelhorEnvioSession(savedEntry);
        }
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

  // Public shipping quote: uses ONLY admin-saved origin CEP + active store Melhor Envio session
  app.post('/api/melhorenvio/calculate', quoteRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedMutationOrigin(req, allowedOrigins)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const creds = getMelhorEnvioCredentials();
    const configured = creds.clientIdPresent && creds.clientSecretPresent;
    const { session, reason: sessionReason } = await resolveActiveMelhorEnvioSessionWithReason(req);

    let sender = null;
    try {
      sender = await db.getStoreSetting(MELHOR_ENVIO_SENDER_KEY);
    } catch (err) {
      console.error('Failed to read sender origin CEP:', err?.message || err);
    }
    const senderNorm = normalizeSenderInputObject(sender);
    const fromCep = normalizeCep(senderNorm.postalCode);

    const callerSession = await resolveSession(req);
    const isAdminCaller = callerSession?.role === 'admin';

    const missing = [];
    if (!configured) missing.push('credentials');
    if (!session) missing.push('oauth');
    if (!fromCep) missing.push('origin');

    if (missing.length > 0) {
      console.error(
        `[MELHOR_ENVIO_CALCULATE_UNAVAILABLE] sandbox=${isMelhorEnvioSandbox()} | baseUrl=${getMelhorEnvioBaseUrl()} | missing=${missing.join(',')} | sessionReason=${sessionReason || 'none'} | fromCepPresent=${Boolean(fromCep)}`
      );
      const requestedItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const includesPlastico = requestedItems.some((it) =>
        usesPlasticoShippingRule(it?.productId)
      );
      const includesOther = requestedItems.some(
        (it) => it?.productId === 'veludo' || it?.productId === 'madeira'
      );
      if (isAdminCaller) {
        const reasons = [];
        if (!configured) {
          reasons.push('credenciais do Melhor Envio não configuradas no servidor');
        } else if (!session) {
          if (sessionReason === 'sandbox_mismatch') {
            reasons.push(
              'token salvo pertence a outro ambiente (Sandbox/Produção) — reconecte a conta no Painel Admin'
            );
          } else if (sessionReason === 'decrypt_failed') {
            reasons.push(
              'token salvo inválido após troca de MELHOR_ENVIO_CLIENT_SECRET — reconecte a conta no Painel Admin'
            );
          } else if (sessionReason === 'expired' || sessionReason === 'refresh_failed') {
            reasons.push(
              'token expirado e não foi possível renovar — reconecte a conta no Painel Admin'
            );
          } else {
            reasons.push('conta do Melhor Envio não conectada no Painel Admin');
          }
        }
        if (!fromCep) {
          reasons.push('CEP de origem não cadastrado no Painel Admin');
        }
        res.status(!session || !configured ? 503 : 400).json({
          error: includesPlastico
            ? `Cotação automática indisponível (${reasons.join(' e ')}).`
            : `Cotação automática indisponível (${reasons.join(' e ')}). O frete grátis continua garantido para seu pedido.`,
          missing,
          sessionReason,
        });
      } else {
        res.status(503).json({
          error: includesPlastico
            ? 'A cotação automática do Melhor Envio está indisponível no momento. Tente novamente em instantes.'
            : 'A consulta automática de prazo por transportadora está indisponível no momento. O frete grátis (R$ 0,00) continua garantido para seu pedido.',
        });
      }
      return;
    }

    const toCep = normalizeCep(req.body?.toPostalCode);
    if (!toCep) {
      res.status(400).json({ error: 'Informe um CEP de destino válido (8 dígitos).' });
      return;
    }

    let pkg;
    let quoteItemsForRule = null;
    let packagesMapForRule = DEFAULT_SHIPPING_PACKAGES;
    if (isAdminCaller && req.body?.width !== undefined && req.body?.weight !== undefined) {
      pkg = {
        width: Number(req.body.width),
        height: Number(req.body.height),
        length: Number(req.body.length),
        weight: Number(req.body.weight),
        insuranceValue: Number(req.body.insuranceValue ?? 89.9),
        quantity: Number(req.body.quantity ?? 1),
      };
    } else {
      const shippingPackagesMap = await getNormalizedShippingPackagesMap();
      packagesMapForRule = shippingPackagesMap;
      let activeFlash = null;
      try {
        const savedFlash = await db.getStoreSetting(FLASH_SALE_CONFIG_KEY);
        activeFlash = normalizeFlashSaleState(savedFlash, Date.now());
      } catch {
        activeFlash = normalizeFlashSaleState(null, Date.now());
      }
      const resolveLivePrice = (_prodId, _kId, basePrice) => {
        return basePrice;
      };
      const itemsToQuote = Array.isArray(req.body?.items) && req.body.items.length > 0
        ? req.body.items.slice(0, 20)
        : [{ productId: 'veludo', kitId: 'veludo-10', qty: 1 }];
      quoteItemsForRule = itemsToQuote;
      const built = buildPackageFromOrderItems(
        itemsToQuote,
        shippingPackagesMap,
        resolveLivePrice
      );
      if (!built.ok) {
        res.status(400).json({
          error: built.error,
          missingVariation: built.missingVariation,
        });
        return;
      }
      pkg = built.pkg;
    }

    const { width, height, length, weight, insuranceValue, quantity } = pkg;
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

      const rawQuotes = result.ok ? extractMelhorEnvioQuotesList(result.data) : null;
      if (!result.ok || !rawQuotes) {
        const apiMessage = extractMelhorEnvioError(
          result.data,
          'Não foi possível calcular o frete no Melhor Envio.'
        );
        if (result.ok && !rawQuotes) {
          const dataType = Array.isArray(result.data)
            ? 'array'
            : result.data === null
            ? 'null'
            : typeof result.data;
          const objectKeys =
            result.data && typeof result.data === 'object' && !Array.isArray(result.data)
              ? Object.keys(result.data).slice(0, 12).join(',')
              : '';
          console.error(
            `[MELHOR_ENVIO_API_ERROR] POST ${getMelhorEnvioBaseUrl()}/api/v2/me/shipment/calculate -> HTTP ${result.status} | resposta inesperada (não é array) | env=${isMelhorEnvioSandbox() ? 'sandbox' : 'production'} | tokenSandbox=${Boolean(session.sandbox)} | redirected=${Boolean(result.redirected)} | finalUrl=${result.finalUrl || 'n/a'} | contentType=${result.contentType || 'n/a'} | dataType=${dataType} | keys=${objectKeys || 'none'} | bodyPreview=${result.rawPreview || 'empty'}`
          );
        }
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error:
            result.status === 401 && isAdminCaller
              ? `Token do Melhor Envio recusado (HTTP 401): ${apiMessage}. Reconecte a conta no Painel Admin.`
              : apiMessage,
        });
        return;
      }

      const destinationStateAbbr = sanitizeText(req.body?.stateAbbr, 2).toUpperCase();
      const destinationIsSp = resolveIsSaoPauloDestination(toCep, destinationStateAbbr);

      const quotes = rawQuotes.map((q) => {
        const rawPrice = q?.custom_price ?? q?.price ?? null;
        const priceNum = Number(rawPrice);
        const hasValidPrice =
          !q?.error && rawPrice !== null && Number.isFinite(priceNum) && priceNum > 0;
        const breakdown =
          hasValidPrice && quoteItemsForRule
            ? calculatePlasticoShippingBreakdown({
                realShipping: priceNum,
                items: quoteItemsForRule,
                packagesMap: packagesMapForRule,
                postalCode: toCep,
                stateAbbr: destinationStateAbbr,
              })
            : null;
        return {
          id: Number(q?.id),
          name: sanitizeText(q?.name, 60),
          company: sanitizeText(q?.company?.name, 60),
          price: rawPrice,
          realPrice: hasValidPrice ? roundMoneyCents(priceNum) : null,
          chargedPrice: breakdown ? breakdown.chargedPrice : null,
          absorbedPrice: breakdown ? breakdown.absorbedPrice : null,
          hasDiscount: breakdown ? breakdown.hasDiscount : false,
          discountPct: breakdown ? breakdown.discountPct : 0,
          ruleCode: breakdown ? breakdown.ruleCode : null,
          ruleLabel: breakdown ? breakdown.ruleLabel : null,
          plasticoRealShare: breakdown ? breakdown.plasticoRealShare : null,
          plasticoShareRatio: breakdown ? breakdown.plasticoShareRatio : null,
          maxPlasticoUnits: breakdown ? breakdown.maxPlasticoUnits : 0,
          isMixed: breakdown ? breakdown.isMixed : false,
          isSp: breakdown ? breakdown.isSp : destinationIsSp,
          deliveryTime: Number(q?.custom_delivery_time ?? q?.delivery_time) || null,
          error: typeof q?.error === 'string' ? sanitizeText(q.error, 140) : null,
        };
      });

      const packageSummary = {
        width,
        height,
        length,
        weight,
        insuranceValue: Number(insuranceValue.toFixed(2)),
        quantity,
      };
      const destination = {
        cep: toCep,
        cepGroup: getEstadoFromCepPrefix(toCep),
        isSp: destinationIsSp,
      };

      if (isAdminCaller) {
        res.json({ sandbox: session.sandbox, quotes, package: packageSummary, destination });
      } else {
        res.json({ quotes, package: packageSummary, destination });
      }
    } catch (err) {
      console.error('Melhor Envio calculate error:', err?.message || 'failed');
      res.status(500).json({
        error: 'Erro de comunicação ao calcular o frete no Melhor Envio.',
      });
    }
  });

  // Admin-only label creation: ALWAYS uses server-stored sender + real order data
  app.post('/api/melhorenvio/cart', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const orderCode = normalizeOrderCode(req.body?.orderCode);
    if (!orderCode) {
      res.status(400).json({
        error: 'Selecione um pedido real válido para gerar a etiqueta.',
      });
      return;
    }
    const service = Number(req.body?.service);
    if (!Number.isInteger(service) || service <= 0) {
      res.status(400).json({ error: 'Escolha um serviço de frete válido na cotação.' });
      return;
    }
    const hasManualVolume =
      req.body?.volume?.width !== undefined &&
      req.body?.volume?.height !== undefined &&
      req.body?.volume?.length !== undefined &&
      req.body?.volume?.weight !== undefined;
    const result = await sendOrderToMelhorEnvioCart(orderCode, {
      req,
      serviceIdOverride: service,
      toOverride: req.body?.to || null,
      volumeOverride: hasManualVolume ? req.body.volume : null,
      trigger: 'admin_tab',
    });
    if (!result.ok) {
      res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
        error: result.error,
      });
      return;
    }
    auditAdminAction('melhorenvio_cart_created', req, `order=${orderCode}`);
    res.status(result.alreadyExists ? 200 : 201).json({
      order: result.order,
    });
  });

  app.post('/api/melhorenvio/checkout', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await resolveActiveMelhorEnvioSession(req);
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
      const checkoutStatus = sanitizeText(result.data?.purchase?.status, 40) || 'paid';
      await upsertShipmentRecord(orderId, { status: checkoutStatus });
      auditAdminAction('melhorenvio_checkout', req, `shipment=${orderId}`);
      res.json({
        ok: true,
        orderId,
        status: checkoutStatus,
      });
    } catch (err) {
      console.error('Melhor Envio checkout error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação no checkout do Melhor Envio.' });
    }
  });

  app.post('/api/melhorenvio/generate', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await resolveActiveMelhorEnvioSession(req);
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
          error:
            sanitizeText(orderInfo.message, 200) ||
            'Não foi possível gerar esta etiqueta agora (aguarde a aprovação do pagamento no Sandbox).',
        });
        return;
      }
      // Fetch tracking code from Melhor Envio order details (read-only) and sync order status to "shipped"
      let trackingCode = sanitizeTrackingCode(orderInfo?.tracking || orderInfo?.self_tracking || '');
      let trackingUrl = sanitizeTrackingUrl(orderInfo?.tracking_url || '');
      try {
        const detailsRes = await callMelhorEnvioApi(
          session,
          `/api/v2/me/orders/${orderId}`,
          'GET'
        );
        if (detailsRes.ok && detailsRes.data && typeof detailsRes.data === 'object') {
          trackingCode =
            trackingCode ||
            sanitizeTrackingCode(
              detailsRes.data.tracking || detailsRes.data.self_tracking || ''
            );
          trackingUrl =
            trackingUrl ||
            sanitizeTrackingUrl(detailsRes.data.tracking_url || '');
        }
      } catch (trackErr) {
        console.error(
          '[MELHOR_ENVIO_TRACKING_FETCH_ERROR]',
          JSON.stringify({ shipmentId: orderId, message: trackErr?.message || 'failed' })
        );
      }

      const updatedShipment = await upsertShipmentRecord(orderId, {
        status: 'generated',
        ...(trackingCode ? { tracking: trackingCode } : {}),
        ...(trackingUrl ? { trackingUrl } : {}),
      });
      const linkedOrderCode = normalizeOrderCode(updatedShipment?.orderCode);
      if (linkedOrderCode) {
        const nowIso = new Date().toISOString();
        const [fulfillmentMap, shippedFlagsMap] = await Promise.all([
          loadJsonObjectSetting(ORDER_FULFILLMENT_KEY),
          loadJsonObjectSetting(ORDER_SHIPPED_FLAGS_KEY),
        ]);
        const prevFulfillment = fulfillmentMap[linkedOrderCode] || {};
        fulfillmentMap[linkedOrderCode] = {
          ...prevFulfillment,
          stage: 'shipped',
          shippedAt: prevFulfillment.shippedAt || nowIso,
          trackingCode: trackingCode || prevFulfillment.trackingCode || null,
          trackingUrl: trackingUrl || prevFulfillment.trackingUrl || null,
          updatedAt: nowIso,
        };
        shippedFlagsMap[linkedOrderCode] = {
          shipped: true,
          shippedAt: shippedFlagsMap[linkedOrderCode]?.shippedAt || nowIso,
        };
        await Promise.all([
          db.setStoreSetting(ORDER_FULFILLMENT_KEY, fulfillmentMap),
          db.setStoreSetting(ORDER_SHIPPED_FLAGS_KEY, shippedFlagsMap),
        ]);
        await saveOrderMeCartState(linkedOrderCode, {
          status: 'generated',
          shipmentId: orderId,
          protocol: updatedShipment?.protocol || null,
          error: null,
          trigger: 'label_generated',
        });
      }

      auditAdminAction('melhorenvio_generate', req, `shipment=${orderId}`);
      res.json({
        ok: true,
        orderId,
        trackingCode: trackingCode || null,
        trackingUrl: trackingUrl || null,
        message: sanitizeText(orderInfo?.message, 180) || 'Etiqueta gerada com sucesso.',
      });
    } catch (err) {
      console.error('Melhor Envio generate error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação ao gerar a etiqueta.' });
    }
  });

  app.post('/api/melhorenvio/print', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await resolveActiveMelhorEnvioSession(req);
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
      await upsertShipmentRecord(orderId, { printUrl });
      auditAdminAction('melhorenvio_print', req, `shipment=${orderId}`);
      res.json({ ok: true, url: printUrl });
    } catch (err) {
      console.error('Melhor Envio print error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação ao gerar link de impressão.' });
    }
  });

  app.post('/api/melhorenvio/cancel', requireAdmin, writeRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await resolveActiveMelhorEnvioSession(req);
    if (!session) {
      res.status(401).json({ error: 'Conecte sua conta do Melhor Envio primeiro.' });
      return;
    }
    const orderId = String(req.body?.orderId ?? '').trim();
    if (!isValidOrderUuid(orderId)) {
      res.status(400).json({ error: 'ID de envio inválido.' });
      return;
    }
    const description =
      sanitizeText(req.body?.description, 140) ||
      'Cancelado pelo administrador CABIDE BOM';
    try {
      const result = await callMelhorEnvioApi(
        session,
        '/api/v2/me/shipment/cancel',
        'POST',
        {
          order: {
            id: orderId,
            reason_id: '2',
            description,
          },
        }
      );
      if (!result.ok) {
        res.status(result.status >= 400 && result.status < 500 ? result.status : 500).json({
          error: extractMelhorEnvioError(
            result.data,
            'Não foi possível cancelar esta etiqueta no Melhor Envio.'
          ),
        });
        return;
      }
      const cancelInfo = result.data?.[orderId] ?? null;
      if (cancelInfo && cancelInfo.canceled === false) {
        res.status(400).json({
          error: 'O Melhor Envio não permitiu cancelar esta etiqueta no status atual.',
        });
        return;
      }
      await upsertShipmentRecord(orderId, {
        status: 'cancelled',
        cancelledAt: new Date().toISOString(),
      });
      auditAdminAction('melhorenvio_cancel', req, `shipment=${orderId}`);
      res.json({ ok: true, orderId, status: 'cancelled' });
    } catch (err) {
      console.error('Melhor Envio cancel error:', err?.message || 'failed');
      res.status(500).json({ error: 'Erro de comunicação ao cancelar a etiqueta.' });
    }
  });

  app.get('/api/admin/melhorenvio/shipments', requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const shipments = await readShipmentHistory();
      res.json({ shipments });
    } catch (err) {
      console.error('Admin shipments history error:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível carregar o histórico de envios.' });
    }
  });

  app.post('/api/melhorenvio/disconnect', requireAdmin, async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[MELHOR_ENVIO_SESSION_COOKIE];
    if (sid) meSessions.delete(sid);
    if (globalOAuthStore.__melhorEnvioActiveSessionId) {
      meSessions.delete(globalOAuthStore.__melhorEnvioActiveSessionId);
      globalOAuthStore.__melhorEnvioActiveSessionId = null;
    }
    try {
      await db.deleteStoreSetting(MELHOR_ENVIO_TOKEN_KEY);
    } catch (err) {
      console.error('Failed to clear persisted Melhor Envio token:', err?.message || err);
    }
    res.clearCookie(MELHOR_ENVIO_SESSION_COOKIE, meCookieBase);
    auditAdminAction('melhorenvio_disconnect', req);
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

  // Lightweight background Cora poller: checks ONLY recent unpaid orders with a Cora invoice
  // (idempotent via activeCoraSyncLocks + activeMeCartLocks; triggers auto-cart once paid)
  let coraAutoPollRunning = false;
  async function runCoraAutoPollCycle() {
    if (coraAutoPollRunning || !isCoraConfigured()) return;
    coraAutoPollRunning = true;
    try {
      const [allOrders, coraMap] = await Promise.all([
        db.listAllOrders(),
        loadCoraPaymentsMap(),
      ]);
      const nowMs = Date.now();
      const cutoffMs = nowMs - CORA_AUTO_POLL_MAX_AGE_MS;
      const candidates = allOrders
        .filter((ord) => {
          if (!ord || (ord.status || 'awaiting_payment') !== 'awaiting_payment') {
            return false;
          }
          const pay = coraMap[ord.code];
          if (!pay?.coraInvoiceId || pay.status === 'cancelled' || pay.status === 'paid') {
            return false;
          }
          const createdMs = ord.createdAt ? new Date(ord.createdAt).getTime() : 0;
          if (!Number.isFinite(createdMs) || createdMs < cutoffMs) {
            return false;
          }
          const lastMs = pay.lastCheckedAt ? new Date(pay.lastCheckedAt).getTime() : 0;
          return !Number.isFinite(lastMs) || nowMs - lastMs >= CORA_AUTO_POLL_MIN_COOLDOWN_MS;
        })
        .slice(0, CORA_AUTO_POLL_MAX_PER_CYCLE);

      for (const ord of candidates) {
        if (activeCoraSyncLocks.has(ord.code)) continue;
        try {
          const syncRes = await verifyAndSyncCoraOrder(ord.code);
          if (syncRes?.markedPaid) {
            console.log(
              '[CORA_AUTO_POLL_CONFIRMED]',
              JSON.stringify({ orderCode: ord.code })
            );
          }
        } catch (err) {
          console.error(
            '[CORA_AUTO_POLL_ERROR]',
            JSON.stringify({
              orderCode: ord.code,
              code: err?.code || null,
              message: err?.message || String(err),
            })
          );
        }
      }
    } catch (err) {
      console.error('[CORA_AUTO_POLL_CYCLE_ERROR]', err?.message || String(err));
    } finally {
      coraAutoPollRunning = false;
    }
  }
  const coraPollBootTimer = setTimeout(() => {
    void runCoraAutoPollCycle();
  }, CORA_AUTO_POLL_INITIAL_DELAY_MS);
  coraPollBootTimer.unref();
  const coraPollInterval = setInterval(() => {
    void runCoraAutoPollCycle();
  }, CORA_AUTO_POLL_INTERVAL_MS);
  coraPollInterval.unref();
  server.on('close', () => {
    clearTimeout(coraPollBootTimer);
    clearInterval(coraPollInterval);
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
