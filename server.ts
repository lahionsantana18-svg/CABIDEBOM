import 'dotenv/config';
import {
  Behavior,
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type { FunctionDeclaration, LiveServerMessage } from '@google/genai';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'evp';

const VALID_PIX_KEY_TYPES = new Set<PixKeyType>([
  'cpf',
  'cnpj',
  'email',
  'phone',
  'evp',
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, 'dist');
const isProd = process.env.NODE_ENV === 'production';
const isCloudRunEnv = Boolean(process.env.K_SERVICE);
const port = Number(process.env.PORT) || 3000;

// Shared server-side client for Interactions API (web search grounding)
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

const searchWebTool: FunctionDeclaration = {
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

const STORE_VOICE_SYSTEM_INSTRUCTION = `Você é a assistente inteligente de voz da loja CABIDE BOM. Fale exclusivamente em português do Brasil, com tom simpático, acolhedor, natural e objetivo — como em uma conversa fluida de voz.

Suas capacidades:
- Você consegue responder QUALQUER pergunta do cliente: tanto dúvidas sobre os cabides da CABIDE BOM quanto assuntos gerais (moda, organização de guarda-roupa, cuidados com tecidos, medidas, notícias, clima, cálculos, curiosidades, tecnologia, receitas, viagens, ou qualquer outro tema).
- Sempre que a pergunta envolver informações atuais, notícias, clima, preços de mercado, fatos que você não tenha certeza absoluta ou qualquer assunto que se beneficie de verificação, chame automaticamente a ferramenta searchWeb para pesquisar por conta própria na internet antes de responder.
- Responda sempre em 1 a 3 frases curtas e naturais para ouvir em voz alta (sem listar URLs em voz alta; as fontes aparecem na tela automaticamente).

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
   - Frete grátis para pedidos a partir de R$ 149,00.
   - Abaixo de R$ 149,00, frete fixo de R$ 18,90.
   - Envio imediato após confirmação do pagamento.

4. Pagamento:
   - Pix instantâneo direto para o CNPJ 66.336.797/0001-00 (QR Code e Copia e Cola gerados automaticamente na sacola).
   - Cartão de crédito ou boleto ficam disponíveis quando a loja ativa o link oficial de pagamento no checkout.

5. Garantia:
   - 30 dias de satisfação garantida (troca ou reembolso sem burocracia).
   - 90 dias contra defeitos de fabricação.`;

interface WebSource {
  url: string;
  title?: string;
}

function sanitizeSafeWebUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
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

function sanitizeHttpsUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

async function runGroundedWebSearch(
  query: string
): Promise<{ result: string; sources: WebSource[] }> {
  const cleanQuery = query.trim().slice(0, 300);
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

  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const step of interaction.steps ?? []) {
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

  const answer =
    interaction.output_text?.trim() ||
    'Não encontrei informações confiáveis sobre esse assunto agora.';
  return { result: answer, sources: sources.slice(0, 4) };
}

function getAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS ?? '';
  const list = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return new Set(list);
}

function isAllowedWsOrigin(req: IncomingMessage, allowedOrigins: Set<string>): boolean {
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
  const rawType = (process.env.STORE_PIX_KEY_TYPE ?? '').trim().toLowerCase();
  const pixKeyType: PixKeyType = VALID_PIX_KEY_TYPES.has(rawType as PixKeyType)
    ? (rawType as PixKeyType)
    : 'cnpj';

  return {
    pixKeyType,
    pixKey: ((process.env.STORE_PIX_KEY ?? '').trim() || '66.336.797/0001-00').slice(0, 120),
    merchantName: ((process.env.STORE_MERCHANT_NAME ?? '').trim() || 'CABIDE BOM').slice(0, 25),
    merchantCity: ((process.env.STORE_MERCHANT_CITY ?? '').trim() || 'SAO PAULO').slice(0, 15),
    whatsapp: (process.env.STORE_WHATSAPP ?? '').trim().slice(0, 25),
    cardPaymentUrl: sanitizeHttpsUrl(process.env.STORE_CARD_PAYMENT_URL),
  };
}

// Simple in-memory rate limiter for /api/* (no extra dependencies)
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 120;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets.entries()) {
    if (bucket.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }
}, RATE_WINDOW_MS).unref();

function apiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const existing = rateBuckets.get(ip);

  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }

  existing.count += 1;
  if (existing.count > RATE_MAX_REQUESTS) {
    res.setHeader('Retry-After', String(Math.ceil((existing.resetAt - now) / 1000)));
    res.status(429).json({ error: 'Muitas requisições. Tente novamente em instantes.' });
    return;
  }
  next();
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function safeSendWs(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

const MAX_SESSIONS_PER_IP = 2;
const MAX_VOICE_SESSION_MS = 5 * 60 * 1000; // 5 minutes per voice session
const activeVoiceByIp = new Map<string, number>();

async function startServer() {
  const app = express();
  const allowedOrigins = getAllowedOrigins();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with standalone hosting and AI Studio iframe preview
  app.use(
    helmet({
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hsts: isProd
        ? { maxAge: 15552000, includeSubDomains: true }
        : false,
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
        res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota não encontrada.' });
  });

  if (isProd) {
    if (!fs.existsSync(distDir)) {
      console.error('Pasta dist não encontrada. Execute "npm run build" antes de iniciar.');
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

    const indexHtml = path.resolve(distDir, 'index.html');
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (!indexHtml.startsWith(distDir + path.sep)) {
        res.status(403).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (!isProd) {
      console.error(err);
    } else {
      console.error(err.message);
    }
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

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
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

  wss.on('connection', (clientWs: WebSocket, req: IncomingMessage) => {
    const ip = getClientIp(req);
    activeVoiceByIp.set(ip, (activeVoiceByIp.get(ip) ?? 0) + 1);

    let closed = false;
    let searchCount = 0;
    let textCount = 0;
    const MAX_SEARCHES_PER_SESSION = 12;
    const MAX_TEXT_MESSAGES_PER_SESSION = 40;

    let sessionRef: {
      sendRealtimeInput: (input: {
        audio?: { data: string; mimeType: string };
        text?: string;
      }) => void;
      sendToolResponse: (params: {
        functionResponses: Array<{
          id?: string;
          name?: string;
          response: Record<string, unknown>;
        }>;
      }) => void;
      close: () => void;
    } | null = null;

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
        message: 'Tempo limite da conversa atingido. Toque no botão para iniciar novamente.',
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
          systemInstruction: STORE_VOICE_SYSTEM_INSTRUCTION,
        },
        callbacks: {
          onopen: () => {
            safeSendWs(clientWs, { type: 'ready' });
          },
          onmessage: (message: LiveServerMessage) => {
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
                .catch((err: unknown) => {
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
      .catch((err: unknown) => {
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
      let parsed: { audio?: unknown; text?: unknown };
      try {
        parsed = JSON.parse(raw.toString()) as { audio?: unknown; text?: unknown };
      } catch {
        return;
      }

      if (
        typeof parsed.audio === 'string' &&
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
      } else if (typeof parsed.text === 'string') {
        if (textCount >= MAX_TEXT_MESSAGES_PER_SESSION) {
          safeSendWs(clientWs, {
            type: 'error',
            message: 'Limite de mensagens desta conversa atingido. Abra uma nova sessão.',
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
