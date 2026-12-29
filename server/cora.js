import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const CORA_ENDPOINTS = {
  stage: 'https://matls-clients.api.stage.cora.com.br',
  production: 'https://matls-clients.api.cora.com.br',
};

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB

let cachedToken = null; // { env, accessToken, expiresAtMs }
let cachedAgent = null; // { fingerprint, agent }

function stripSurroundingQuotes(raw) {
  const s = String(raw ?? '').trim();
  if (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function decodePemMaterial(raw) {
  const trimmed = stripSurroundingQuotes(raw);
  if (!trimmed) return '';
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  // Support base64-encoded PEM values for hosting panels that strip newlines
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (decoded.includes('-----BEGIN')) {
      return decoded;
    }
  } catch {
    // Fall through and return empty string (do not accept arbitrary strings)
  }
  return '';
}

function readPemFromPath(rawPath) {
  const p = stripSurroundingQuotes(rawPath);
  if (!p) return { pem: '', error: null };
  const resolved = path.resolve(p);
  if (!fs.existsSync(resolved)) {
    return { pem: '', error: 'file_not_found' };
  }
  try {
    const content = fs.readFileSync(resolved, 'utf8');
    const pem = decodePemMaterial(content);
    if (!pem) return { pem: '', error: 'invalid_pem_format' };
    return { pem, error: null };
  } catch {
    return { pem: '', error: 'unreadable_file' };
  }
}

export function getCoraConfig() {
  const rawEnv = stripSurroundingQuotes(process.env.CORA_ENV).toLowerCase();
  const env = rawEnv === 'production' || rawEnv === 'prod' ? 'production' : 'stage';
  const baseUrl = CORA_ENDPOINTS[env];
  const clientId = stripSurroundingQuotes(process.env.CORA_CLIENT_ID);
  const webhookSecret = stripSurroundingQuotes(process.env.CORA_WEBHOOK_SECRET);
  const phpProxyUrl = stripSurroundingQuotes(process.env.CORA_PHP_PROXY_URL);
  const proxySecret = stripSurroundingQuotes(process.env.CORA_PROXY_SECRET);

  // Preferred hybrid mode when certs live outside public_html on Hostinger PHP
  const hasValidProxyUrl = /^https:\/\//i.test(phpProxyUrl);
  if (hasValidProxyUrl && proxySecret) {
    return {
      mode: 'php_proxy',
      env,
      baseUrl,
      phpProxyUrl,
      proxySecret,
      clientId: '',
      certPem: '',
      keyPem: '',
      webhookSecret,
      configured: true,
      missing: [],
    };
  }

  let certPem = decodePemMaterial(process.env.CORA_CERT_PEM);
  let certError = null;
  if (!certPem && process.env.CORA_CERT_PATH) {
    const loaded = readPemFromPath(process.env.CORA_CERT_PATH);
    certPem = loaded.pem;
    certError = loaded.error;
  }

  let keyPem = decodePemMaterial(process.env.CORA_KEY_PEM);
  let keyError = null;
  if (!keyPem && process.env.CORA_KEY_PATH) {
    const loaded = readPemFromPath(process.env.CORA_KEY_PATH);
    keyPem = loaded.pem;
    keyError = loaded.error;
  }

  const missing = [];
  if (phpProxyUrl && !hasValidProxyUrl) {
    missing.push('CORA_PHP_PROXY_URL (use https://)');
  } else if (phpProxyUrl && !proxySecret) {
    missing.push('CORA_PROXY_SECRET');
  } else {
    if (!clientId) missing.push('CORA_CLIENT_ID');
    if (!certPem) {
      missing.push(
        certError
          ? `CORA_CERT_PATH (${certError})`
          : 'CORA_CERT_PEM / CORA_CERT_PATH'
      );
    }
    if (!keyPem) {
      missing.push(
        keyError
          ? `CORA_KEY_PATH (${keyError})`
          : 'CORA_KEY_PEM / CORA_KEY_PATH'
      );
    }
  }

  return {
    mode: 'mtls_direct',
    env,
    baseUrl,
    phpProxyUrl: '',
    proxySecret: '',
    clientId,
    certPem,
    keyPem,
    webhookSecret,
    configured: missing.length === 0,
    missing,
  };
}

export function isCoraConfigured() {
  return getCoraConfig().configured;
}

export function getCoraPublicStatus() {
  const cfg = getCoraConfig();
  return {
    configured: cfg.configured,
    mode: cfg.mode,
    env: cfg.env,
    baseUrl: cfg.baseUrl,
    missing: cfg.missing,
    webhookSecretConfigured: Boolean(cfg.webhookSecret),
    webhookPath: '/api/webhooks/cora',
  };
}

function phpProxyRequest(cfg, payload) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(cfg.phpProxyUrl);
    if (parsed.protocol !== 'https:') {
      reject(new Error('CORA_PHP_PROXY_URL requires HTTPS.'));
      return;
    }

    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Cora-Proxy-Secret': cfg.proxySecret,
          'Content-Length': String(bodyBuf.length),
        },
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;

        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy(new Error('Cora PHP proxy response exceeded max size.'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (text) {
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
          }
          resolve({
            status: res.statusCode || 0,
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            json,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Cora PHP proxy request timed out.'));
    });
    req.on('error', (err) => reject(err));
    req.write(bodyBuf);
    req.end();
  });
}

function getMtlsAgent(cfg) {
  const fp = crypto
    .createHash('sha256')
    .update(cfg.certPem)
    .update('\0')
    .update(cfg.keyPem)
    .digest('hex');

  if (cachedAgent && cachedAgent.fingerprint === fp) {
    return cachedAgent.agent;
  }

  const agent = new https.Agent({
    cert: cfg.certPem,
    key: cfg.keyPem,
    keepAlive: true,
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
  });
  cachedAgent = { fingerprint: fp, agent };
  return agent;
}

function mtlsRequest({ url, method = 'GET', headers = {}, body = null, agent }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      reject(new Error('Cora API requires HTTPS.'));
      return;
    }

    const reqHeaders = { ...headers };
    let payloadBuf = null;
    if (body !== null && body !== undefined) {
      payloadBuf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
      reqHeaders['Content-Length'] = String(payloadBuf.length);
    }

    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        agent,
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;

        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy(new Error('Cora response exceeded maximum allowed size.'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (text) {
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
          }
          resolve({
            status: res.statusCode || 0,
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            headers: res.headers,
            text,
            json,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Cora API request timed out.'));
    });
    req.on('error', (err) => reject(err));

    if (payloadBuf) {
      req.write(payloadBuf);
    }
    req.end();
  });
}

function assertConfigured(cfg) {
  if (!cfg.configured) {
    const err = new Error(
      `Integração Banco Cora não configurada no servidor (pendente: ${cfg.missing.join(', ')}).`
    );
    err.code = 'CORA_NOT_CONFIGURED';
    throw err;
  }
}

export async function getCoraAccessToken({ forceRefresh = false } = {}) {
  const cfg = getCoraConfig();
  assertConfigured(cfg);

  if (
    !forceRefresh &&
    cachedToken &&
    cachedToken.env === cfg.env &&
    cachedToken.expiresAtMs > Date.now()
  ) {
    return cachedToken.accessToken;
  }

  const formBody = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: cfg.clientId,
  }).toString();

  const agent = getMtlsAgent(cfg);
  const resp = await mtlsRequest({
    url: `${cfg.baseUrl}/token`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: formBody,
    agent,
  });

  if (!resp.ok || !resp.json?.access_token) {
    const err = new Error(
      `Falha ao autenticar na API da Cora (HTTP ${resp.status}).`
    );
    err.code = 'CORA_AUTH_FAILED';
    err.httpStatus = resp.status;
    throw err;
  }

  const expiresInSec = Number(resp.json.expires_in) || 3600;
  const ttlMs = Math.max(30_000, (expiresInSec - 60) * 1000);
  cachedToken = {
    env: cfg.env,
    accessToken: String(resp.json.access_token),
    expiresAtMs: Date.now() + ttlMs,
  };
  return cachedToken.accessToken;
}

export function getSaoPauloDateString(offsetDays = 0) {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

function onlyDigits(raw) {
  return String(raw ?? '').replace(/\D/g, '');
}

function sanitizeCoraText(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export async function createCoraPixInvoice({
  orderCode,
  amountCents,
  customer,
  items,
  dueDate,
}) {
  const cfg = getCoraConfig();
  assertConfigured(cfg);

  const integerCents = Math.round(Number(amountCents));
  if (!Number.isSafeInteger(integerCents) || integerCents < 100) {
    const err = new Error('Valor inválido para cobrança Pix na Cora.');
    err.code = 'CORA_INVALID_AMOUNT';
    throw err;
  }

  const docDigits = onlyDigits(customer?.document);
  if (docDigits.length !== 11 && docDigits.length !== 14) {
    const err = new Error('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.');
    err.code = 'CORA_INVALID_DOCUMENT';
    throw err;
  }
  const docType = docDigits.length === 14 ? 'CNPJ' : 'CPF';

  const zipDigits = onlyDigits(customer?.postalCode);
  if (zipDigits.length !== 8) {
    const err = new Error('CEP de entrega inválido para emissão da cobrança Pix.');
    err.code = 'CORA_INVALID_ADDRESS';
    throw err;
  }

  const services = Array.isArray(items) && items.length > 0
    ? items.map((it) => {
        const qty = Number.isInteger(Number(it.qty)) && Number(it.qty) > 0 ? Number(it.qty) : 1;
        const unitCents = Math.round(Number(it.price) * 100);
        return {
          name: sanitizeCoraText(`${it.productName} (${it.label})`, 60),
          description: sanitizeCoraText(`Pedido #${orderCode} - ${qty}x ${it.productName} (${it.label})`, 100),
          amount: Math.max(1, unitCents * qty),
        };
      })
    : [
        {
          name: sanitizeCoraText(`Pedido #${orderCode}`, 60),
          description: sanitizeCoraText(`Compra CABIDE BOM #${orderCode}`, 100),
          amount: integerCents,
        },
      ];

  // Guarantee exact cent-level parity with server-computed order total
  const servicesTotal = services.reduce((sum, s) => sum + s.amount, 0);
  if (servicesTotal !== integerCents && services.length > 0) {
    const diff = integerCents - servicesTotal;
    services[services.length - 1].amount = Math.max(
      1,
      services[services.length - 1].amount + diff
    );
  }

  const finalDueDate =
    typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
      ? dueDate
      : getSaoPauloDateString(1);

  const payload = {
    code: String(orderCode),
    payment_forms: ['PIX'],
    customer: {
      name: sanitizeCoraText(customer?.name || 'Cliente CABIDE BOM', 60),
      email: sanitizeCoraText(customer?.email || 'cliente@cabidebom.com.br', 80),
      document: {
        identity: docDigits,
        type: docType,
      },
      address: {
        street: sanitizeCoraText(customer?.address || '', 60),
        number: sanitizeCoraText(customer?.number || 'S/N', 20),
        district: sanitizeCoraText(customer?.district || '', 40),
        city: sanitizeCoraText(customer?.city || '', 40),
        state: sanitizeCoraText(customer?.stateAbbr || 'SP', 2).toUpperCase(),
        zip_code: zipDigits,
        ...(customer?.complement
          ? { complement: sanitizeCoraText(customer.complement, 40) }
          : {}),
      },
    },
    services,
    payment_terms: {
      due_date: finalDueDate,
    },
  };

  const idempotencyKey = crypto.randomUUID();
  let resp;
  if (cfg.mode === 'php_proxy') {
    resp = await phpProxyRequest(cfg, {
      action: 'create_invoice',
      payload,
      idempotencyKey,
    });
  } else {
    const agent = getMtlsAgent(cfg);
    const bodyStr = JSON.stringify(payload);
    const callCreate = async (token) =>
      mtlsRequest({
        url: `${cfg.baseUrl}/v2/invoices`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': idempotencyKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: bodyStr,
        agent,
      });

    let token = await getCoraAccessToken();
    resp = await callCreate(token);
    if (resp.status === 401) {
      token = await getCoraAccessToken({ forceRefresh: true });
      resp = await callCreate(token);
    }
  }

  if (!resp.ok || !resp.json?.id) {
    const apiErrMsg =
      resp.json?.message ||
      (Array.isArray(resp.json?.errors) && resp.json.errors[0]?.message) ||
      `HTTP ${resp.status}`;
    const err = new Error(`Cora recusou a criação da cobrança Pix (${apiErrMsg}).`);
    err.code = 'CORA_CREATE_FAILED';
    err.httpStatus = resp.status;
    throw err;
  }

  const emv =
    typeof resp.json?.pix?.emv === 'string' && resp.json.pix.emv.trim()
      ? resp.json.pix.emv.trim()
      : null;

  return {
    env: cfg.env,
    invoiceId: String(resp.json.id),
    rawStatus: String(resp.json.status || 'OPEN').toUpperCase(),
    totalAmountCents: Number(resp.json.total_amount ?? integerCents),
    emv,
    dueDate: finalDueDate,
  };
}

export async function getCoraInvoice(invoiceId) {
  const cfg = getCoraConfig();
  assertConfigured(cfg);

  const cleanId = String(invoiceId ?? '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{6,120}$/.test(cleanId)) {
    const err = new Error('ID de cobrança Cora inválido.');
    err.code = 'CORA_INVALID_INVOICE_ID';
    throw err;
  }

  let resp;
  if (cfg.mode === 'php_proxy') {
    resp = await phpProxyRequest(cfg, {
      action: 'get_invoice',
      invoiceId: cleanId,
    });
  } else {
    const agent = getMtlsAgent(cfg);
    const callGet = async (token) =>
      mtlsRequest({
        url: `${cfg.baseUrl}/v2/invoices/${encodeURIComponent(cleanId)}`,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        agent,
      });

    let token = await getCoraAccessToken();
    resp = await callGet(token);
    if (resp.status === 401) {
      token = await getCoraAccessToken({ forceRefresh: true });
      resp = await callGet(token);
    }
  }

  if (!resp.ok || !resp.json?.id) {
    const err = new Error(`Falha ao consultar cobrança na Cora (HTTP ${resp.status}).`);
    err.code = 'CORA_GET_FAILED';
    err.httpStatus = resp.status;
    throw err;
  }

  return {
    env: cfg.env,
    id: String(resp.json.id),
    code: typeof resp.json.code === 'string' ? resp.json.code : '',
    status: String(resp.json.status || '').toUpperCase(),
    totalAmountCents: Number(resp.json.total_amount ?? NaN),
    emv:
      typeof resp.json?.pix?.emv === 'string' && resp.json.pix.emv.trim()
        ? resp.json.pix.emv.trim()
        : null,
    paidAt:
      typeof resp.json?.payment_options?.pix?.paid_at === 'string'
        ? resp.json.payment_options.pix.paid_at
        : typeof resp.json?.paid_at === 'string'
        ? resp.json.paid_at
        : null,
  };
}

export async function payCoraStageInvoice(invoiceId) {
  const cfg = getCoraConfig();
  assertConfigured(cfg);

  if (cfg.env !== 'stage') {
    const err = new Error(
      'O pagamento de teste (/v2/invoices/pay) é permitido apenas no ambiente Stage/Sandbox da Cora.'
    );
    err.code = 'CORA_STAGE_ONLY';
    throw err;
  }

  const cleanId = String(invoiceId ?? '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{6,120}$/.test(cleanId)) {
    const err = new Error('ID de cobrança Cora inválido.');
    err.code = 'CORA_INVALID_INVOICE_ID';
    throw err;
  }

  const agent = getMtlsAgent(cfg);
  const idempotencyKey = crypto.randomUUID();
  const bodyStr = JSON.stringify({ id: cleanId });

  const callPay = async (token) =>
    mtlsRequest({
      url: `${cfg.baseUrl}/v2/invoices/pay`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': idempotencyKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: bodyStr,
      agent,
    });

  let token = await getCoraAccessToken();
  let resp = await callPay(token);
  if (resp.status === 401) {
    token = await getCoraAccessToken({ forceRefresh: true });
    resp = await callPay(token);
  }

  if (!resp.ok) {
    const apiErrMsg =
      resp.json?.message ||
      (Array.isArray(resp.json?.errors) && resp.json.errors[0]?.message) ||
      `HTTP ${resp.status}`;
    const err = new Error(
      `Falha ao liquidar cobrança de teste na Cora Stage (${apiErrMsg}).`
    );
    err.code = 'CORA_STAGE_PAY_FAILED';
    err.httpStatus = resp.status;
    throw err;
  }

  return {
    id: String(resp.json?.id || cleanId),
    status: String(resp.json?.status || '').toUpperCase(),
  };
}

export function verifyCoraWebhookSecret(req) {
  const cfg = getCoraConfig();
  if (!cfg.webhookSecret) {
    // Optional secret: when unset, authenticity is still enforced by querying
    // GET /v2/invoices/{id} directly over mTLS before changing any order status.
    return true;
  }
  const supplied = stripSurroundingQuotes(
    req.get('x-webhook-secret') ||
      req.get('x-cora-webhook-secret') ||
      req.query?.token ||
      ''
  );
  if (!supplied) return false;
  const a = Buffer.from(cfg.webhookSecret, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
