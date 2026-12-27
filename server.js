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
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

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

// Persistent JSON storage for real orders and post-delivery customer reviews (no fake data)
const dataDir = path.resolve(__dirname, 'data');
const storeFilePath = path.resolve(dataDir, 'store.json');
const MAX_STORED_ORDERS = 500;
const MAX_STORED_REVIEWS = 500;
const ORDER_CODE_RE = /^CB\d{4,6}$/;
const PRODUCT_NAMES = {
  veludo: 'Cabide de Veludo Preto',
  madeira: 'Cabide de Madeira Natural',
};

function createEmptyStore() {
  return { orders: [], reviews: [] };
}

function readStore() {
  try {
    if (!storeFilePath.startsWith(dataDir + path.sep)) {
      return createEmptyStore();
    }
    if (!fs.existsSync(storeFilePath)) {
      return createEmptyStore();
    }
    const raw = fs.readFileSync(storeFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
      reviews: Array.isArray(parsed?.reviews) ? parsed.reviews : [],
    };
  } catch (err) {
    console.error('Failed to read store.json:', err?.message || err);
    return createEmptyStore();
  }
}

function writeStore(data) {
  if (!storeFilePath.startsWith(dataDir + path.sep)) {
    throw new Error('Invalid store file path');
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpPath = `${storeFilePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, storeFilePath);
}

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

function toSafeOrderSummary(order, reviews) {
  const reviewedProductIds = Array.from(
    new Set(
      reviews
        .filter((r) => r.orderCode === order.code)
        .map((r) => r.productId)
    )
  );
  return {
    code: order.code,
    firstName: order.firstName,
    city: order.city,
    items: order.items,
    total: order.total,
    createdAt: order.createdAt,
    deliveryStatus: order.deliveryStatus,
    receivedAt: order.receivedAt ?? null,
    reviewedProductIds,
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
  const app = express();
  const allowedOrigins = getAllowedOrigins();
  const apiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const chatRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const writeRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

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
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              mediaSrc: ["'self'", 'blob:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: ["'self'", 'ws:', 'wss:'],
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
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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

  // Orders & real post-delivery customer reviews
  app.post('/api/orders', writeRateLimiter, (req, res) => {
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
      const label = sanitizeText(item?.label, 60);
      const units = Number(item?.units);
      const qty = Number(item?.qty);
      const price = Number(item?.price);
      if (
        !kitId ||
        !label ||
        !Number.isInteger(units) ||
        units <= 0 ||
        units > 500 ||
        !Number.isInteger(qty) ||
        qty <= 0 ||
        qty > 50 ||
        !Number.isFinite(price) ||
        price <= 0 ||
        price > 10000
      ) {
        res.status(400).json({ error: 'Dados de item inválidos.' });
        return;
      }
      items.push({
        productId,
        productName: PRODUCT_NAMES[productId],
        kitId,
        label,
        units,
        qty,
        price: Number(price.toFixed(2)),
      });
    }

    const computedTotal = Number(
      items.reduce((sum, it) => sum + it.price * it.qty, 0).toFixed(2)
    );

    const store = readStore();
    if (store.orders.some((o) => o.code === code)) {
      res.status(409).json({ error: 'Já existe um pedido com este código.' });
      return;
    }

    const newOrder = {
      code,
      firstName,
      city,
      items,
      total: computedTotal,
      createdAt: new Date().toISOString(),
      deliveryStatus: 'pending',
      receivedAt: null,
    };

    store.orders.unshift(newOrder);
    if (store.orders.length > MAX_STORED_ORDERS) {
      store.orders = store.orders.slice(0, MAX_STORED_ORDERS);
    }

    try {
      writeStore(store);
    } catch (err) {
      console.error('Failed to persist order:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível salvar o pedido agora.' });
      return;
    }

    res.status(201).json({ order: toSafeOrderSummary(newOrder, store.reviews) });
  });

  app.get('/api/orders/:code', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Informe um código válido (ex: CB1234).' });
      return;
    }
    const store = readStore();
    const order = store.orders.find((o) => o.code === code);
    if (!order) {
      res.status(404).json({ error: 'Pedido não encontrado. Confira o código informado.' });
      return;
    }
    res.json({ order: toSafeOrderSummary(order, store.reviews) });
  });

  app.post('/api/orders/:code/confirm-delivery', writeRateLimiter, (req, res) => {
    const code = normalizeOrderCode(req.params.code);
    if (!code) {
      res.status(400).json({ error: 'Código de pedido inválido.' });
      return;
    }
    const store = readStore();
    const order = store.orders.find((o) => o.code === code);
    if (!order) {
      res.status(404).json({ error: 'Pedido não encontrado.' });
      return;
    }
    if (order.deliveryStatus !== 'received') {
      order.deliveryStatus = 'received';
      order.receivedAt = new Date().toISOString();
      try {
        writeStore(store);
      } catch (err) {
        console.error('Failed to confirm delivery:', err?.message || err);
        res.status(500).json({ error: 'Não foi possível confirmar o recebimento.' });
        return;
      }
    }
    res.json({ order: toSafeOrderSummary(order, store.reviews) });
  });

  app.get('/api/reviews', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const store = readStore();
    const productFilter = String(req.query?.productId ?? '').trim();
    const allPublic = store.reviews
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const filtered =
      productFilter === 'veludo' || productFilter === 'madeira'
        ? allPublic.filter((r) => r.productId === productFilter)
        : allPublic;
    res.json({
      reviews: filtered.map(toPublicReview),
      stats: computeReviewStats(allPublic),
    });
  });

  app.post('/api/reviews', writeRateLimiter, (req, res) => {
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

    const store = readStore();
    const order = store.orders.find((o) => o.code === orderCode);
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
    const alreadyReviewed = store.reviews.some(
      (r) => r.orderCode === orderCode && r.productId === productId
    );
    if (alreadyReviewed) {
      res.status(409).json({
        error: 'Você já avaliou este produto neste pedido.',
      });
      return;
    }

    const review = {
      id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      orderCode,
      productId,
      productName: PRODUCT_NAMES[productId],
      rating,
      authorName,
      city,
      comment,
      createdAt: new Date().toISOString(),
      verified: true,
    };

    store.reviews.unshift(review);
    if (store.reviews.length > MAX_STORED_REVIEWS) {
      store.reviews = store.reviews.slice(0, MAX_STORED_REVIEWS);
    }

    try {
      writeStore(store);
    } catch (err) {
      console.error('Failed to persist review:', err?.message || err);
      res.status(500).json({ error: 'Não foi possível publicar sua avaliação agora.' });
      return;
    }

    res.status(201).json({
      review: toPublicReview(review),
      order: toSafeOrderSummary(order, store.reviews),
      stats: computeReviewStats(store.reviews),
    });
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
