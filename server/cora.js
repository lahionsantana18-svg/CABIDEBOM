import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
  const trimmed = stripSurroundingQuotes(String(raw ?? '').replace(/^\uFEFF/, ''));
  if (!trimmed) return '';
  const normalized = trimmed.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized.includes('-----BEGIN')) {
    return normalized.replace(/\\n/g, '\n');
  }
  // Support base64-encoded PEM values for hosting panels that strip newlines
  try {
    const decoded = Buffer.from(normalized, 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
    if (decoded.includes('-----BEGIN')) {
      return decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }
  } catch {
    // Fall through and return empty string (do not accept arbitrary strings)
  }
  return '';
}

function resolveCertFilePath(rawPath) {
  const p = stripSurroundingQuotes(rawPath);
  if (!p) return '';
  if (path.isAbsolute(p)) return p;
  // On Hostinger Passenger, process.cwd() can differ from the app directory
  const cwdCandidate = path.resolve(process.cwd(), p);
  if (fs.existsSync(cwdCandidate)) return cwdCandidate;
  return path.resolve(APP_ROOT_DIR, p);
}

function readPemFromPath(rawPath) {
  const p = stripSurroundingQuotes(rawPath);
  if (!p) return { pem: '', error: null, resolvedPath: '' };
  const resolved = resolveCertFilePath(p);
  if (!fs.existsSync(resolved)) {
    return { pem: '', error: 'file_not_found', resolvedPath: resolved };
  }
  try {
    const content = fs.readFileSync(resolved, 'utf8');
    const pem = decodePemMaterial(content);
    if (!pem) return { pem: '', error: 'invalid_pem_format', resolvedPath: resolved };
    return { pem, error: null, resolvedPath: resolved };
  } catch {
    return { pem: '', error: 'unreadable_file', resolvedPath: resolved };
  }
}

export function getCoraConfig() {
  const rawEnv = stripSurroundingQuotes(process.env.CORA_ENV).toLowerCase();
  const env = rawEnv === 'production' || rawEnv === 'prod' ? 'production' : 'stage';
  const baseUrl = CORA_ENDPOINTS[env];
  const clientId = stripSurroundingQuotes(process.env.CORA_CLIENT_ID);
  const webhookSecret = stripSurroundingQuotes(process.env.CORA_WEBHOOK_SECRET);

  const hasCertPath = Boolean(stripSurroundingQuotes(process.env.CORA_CERT_PATH));
  const hasKeyPath = Boolean(stripSurroundingQuotes(process.env.CORA_KEY_PATH));

  let certPem = '';
  let certError = null;
  let certSource = 'missing';
  if (hasCertPath) {
    const loaded = readPemFromPath(process.env.CORA_CERT_PATH);
    certPem = loaded.pem;
    certError = loaded.error;
    if (certPem) certSource = 'CORA_CERT_PATH';
  }
  if (!certPem && process.env.CORA_CERT_PEM) {
    const inlineCert = decodePemMaterial(process.env.CORA_CERT_PEM);
    if (inlineCert) {
      certPem = inlineCert;
      certSource = 'CORA_CERT_PEM';
      certError = null;
    } else if (!certError) {
      certError = 'invalid_pem_format';
    }
  }

  let keyPem = '';
  let keyError = null;
  let keySource = 'missing';
  if (hasKeyPath) {
    const loaded = readPemFromPath(process.env.CORA_KEY_PATH);
    keyPem = loaded.pem;
    keyError = loaded.error;
    if (keyPem) keySource = 'CORA_KEY_PATH';
  }
  if (!keyPem && process.env.CORA_KEY_PEM) {
    const inlineKey = decodePemMaterial(process.env.CORA_KEY_PEM);
    if (inlineKey) {
      keyPem = inlineKey;
      keySource = 'CORA_KEY_PEM';
      keyError = null;
    } else if (!keyError) {
      keyError = 'invalid_pem_format';
    }
  }

  const missing = [];
  if (!clientId) missing.push('CORA_CLIENT_ID');
  if (!certPem) {
    missing.push(
      certError
        ? `${hasCertPath ? 'CORA_CERT_PATH' : 'CORA_CERT_PEM'} (${certError})`
        : 'CORA_CERT_PATH / CORA_CERT_PEM'
    );
  }
  if (!keyPem) {
    missing.push(
      keyError
        ? `${hasKeyPath ? 'CORA_KEY_PATH' : 'CORA_KEY_PEM'} (${keyError})`
        : 'CORA_KEY_PATH / CORA_KEY_PEM'
    );
  }

  const rawBoletoDays = Number.parseInt(
    stripSurroundingQuotes(process.env.CORA_BOLETO_DUE_BUSINESS_DAYS),
    10
  );
  const boletoDueBusinessDays =
    Number.isInteger(rawBoletoDays) && rawBoletoDays >= 1 && rawBoletoDays <= 30
      ? rawBoletoDays
      : 3;

  const rawPixDays = Number.parseInt(
    stripSurroundingQuotes(process.env.CORA_PIX_DUE_DAYS),
    10
  );
  const pixDueDays =
    Number.isInteger(rawPixDays) && rawPixDays >= 0 && rawPixDays <= 15
      ? rawPixDays
      : 1;

  return {
    env,
    baseUrl,
    clientId,
    certPem,
    keyPem,
    certSource,
    keySource,
    certError,
    keyError,
    hasCertPath,
    hasKeyPath,
    webhookSecret,
    boletoDueBusinessDays,
    pixDueDays,
    configured: missing.length === 0,
    missing,
  };
}

export function isCoraConfigured() {
  return getCoraConfig().configured;
}

export function getCoraPublicStatus() {
  const cfg = getCoraConfig();
  const recommendations = [];
  if (!cfg.clientId) {
    recommendations.push('Defina CORA_CLIENT_ID no painel da Hostinger.');
  }
  if (!cfg.certPem) {
    recommendations.push(
      cfg.certError === 'file_not_found'
        ? 'O arquivo apontado por CORA_CERT_PATH não foi encontrado no servidor.'
        : cfg.certError === 'unreadable_file'
        ? 'Sem permissão de leitura no arquivo apontado por CORA_CERT_PATH.'
        : cfg.certError === 'invalid_pem_format'
        ? 'O certificado informado em CORA_CERT_PATH / CORA_CERT_PEM não está em formato PEM válido (-----BEGIN...).'
        : 'Defina CORA_CERT_PATH apontando para certificate.pem (recomendado na Hostinger) ou CORA_CERT_PEM.'
    );
  }
  if (!cfg.keyPem) {
    recommendations.push(
      cfg.keyError === 'file_not_found'
        ? 'O arquivo apontado por CORA_KEY_PATH não foi encontrado no servidor.'
        : cfg.keyError === 'unreadable_file'
        ? 'Sem permissão de leitura no arquivo apontado por CORA_KEY_PATH.'
        : cfg.keyError === 'invalid_pem_format'
        ? 'A chave privada informada em CORA_KEY_PATH / CORA_KEY_PEM não está em formato PEM válido (-----BEGIN...).'
        : 'Defina CORA_KEY_PATH apontando para private-key.key (recomendado na Hostinger) ou CORA_KEY_PEM.'
    );
  }
  return {
    configured: cfg.configured,
    mode: 'mtls_direct',
    env: cfg.env,
    baseUrl: cfg.baseUrl,
    clientIdConfigured: Boolean(cfg.clientId),
    certConfigured: Boolean(cfg.certPem),
    certSource: cfg.certSource,
    certError: cfg.certError,
    keyConfigured: Boolean(cfg.keyPem),
    keySource: cfg.keySource,
    keyError: cfg.keyError,
    missing: cfg.missing,
    recommendation:
      recommendations.length > 0
        ? recommendations.join(' ')
        : 'Credenciais e certificados mTLS da Cora carregados corretamente.',
    boletoDueBusinessDays: cfg.boletoDueBusinessDays,
    pixDueDays: cfg.pixDueDays,
    webhookSecretConfigured: Boolean(cfg.webhookSecret),
    webhookPath: '/api/webhooks/cora',
  };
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

function sanitizeHttpsUrl(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  try {
    const parsed = new URL(str);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function addBusinessDaysSaoPaulo(businessDays = 3) {
  const target = new Date();
  let remaining = Math.max(1, Math.min(30, Math.round(Number(businessDays) || 3)));
  while (remaining > 0) {
    target.setUTCDate(target.getUTCDate() + 1);
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
    }).format(target);
    if (weekday !== 'Sat' && weekday !== 'Sun') {
      remaining -= 1;
    }
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

function extractBankSlip(rawInvoice) {
  const src =
    rawInvoice?.payment_options?.bank_slip || rawInvoice?.bank_slip || null;
  if (!src || typeof src !== 'object') return null;
  const barcode =
    typeof src.barcode === 'string' && src.barcode.trim()
      ? src.barcode.trim()
      : null;
  const digitable =
    typeof src.digitable === 'string' && src.digitable.trim()
      ? src.digitable.trim()
      : null;
  const url = sanitizeHttpsUrl(src.url);
  const ourNumber =
    typeof src.our_number === 'string' && src.our_number.trim()
      ? src.our_number.trim()
      : null;
  if (!barcode && !digitable && !url) return null;
  return {
    barcode,
    digitable,
    url,
    ourNumber,
    registered: Boolean(src.registered),
  };
}

function extractPixEmv(rawInvoice) {
  const candidate =
    rawInvoice?.pix?.emv ?? rawInvoice?.payment_options?.pix?.emv ?? '';
  return typeof candidate === 'string' && candidate.trim()
    ? candidate.trim()
    : null;
}

function maskCoraTextField(val) {
  if (val === null || val === undefined) return val;
  const s = String(val);
  if (!s) return '';
  return `<redacted len=${s.length}>`;
}

function maskCoraEmail(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  const at = s.indexOf('@');
  if (at <= 0 || at === s.length - 1) return `<invalid_email len=${s.length}>`;
  return `${s.slice(0, Math.min(2, at))}***@${s.slice(at + 1)}`;
}

function maskCoraPayloadForLog(payload) {
  const addr = payload?.customer?.address;
  const doc = payload?.customer?.document;
  const docStr = String(doc?.identity ?? '');
  const zipStr = String(addr?.zip_code ?? '');
  return {
    code: payload?.code,
    payment_forms: payload?.payment_forms,
    customer: {
      name: maskCoraTextField(payload?.customer?.name),
      email: maskCoraEmail(payload?.customer?.email),
      document: {
        type: doc?.type,
        identity: docStr
          ? `<digits len=${docStr.length} numeric=${/^\d+$/.test(docStr)}>`
          : '',
      },
      ...(addr
        ? {
            address: {
              street: maskCoraTextField(addr.street),
              number: maskCoraTextField(addr.number),
              district: maskCoraTextField(addr.district),
              city: addr.city,
              state: addr.state,
              zip_code: zipStr
                ? `<digits len=${zipStr.length} numeric=${/^\d+$/.test(zipStr)}>`
                : '',
              ...(Object.prototype.hasOwnProperty.call(addr, 'complement')
                ? { complement: maskCoraTextField(addr.complement) }
                : {}),
            },
          }
        : {}),
    },
    services: Array.isArray(payload?.services)
      ? payload.services.map((s) => ({
          name: s?.name,
          description: s?.description,
          amount: s?.amount,
        }))
      : payload?.services,
    payment_terms: payload?.payment_terms,
  };
}

function formatCoraErrorDetails(json) {
  const list = Array.isArray(json?.errors) ? json.errors : [];
  return list
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (!item || typeof item !== 'object') return '';
      const field = item.field || item.id || item.path || item.property || item.parameter || '';
      const msg = item.message || item.detail || item.description || item.code || '';
      if (field && msg) return `${field}: ${msg}`;
      return String(msg || field).trim();
    })
    .filter(Boolean);
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function createCoraInvoice({
  orderCode,
  amountCents,
  customer,
  items,
  paymentMethod = 'PIX',
  dueDate,
}) {
  const cfg = getCoraConfig();
  assertConfigured(cfg);

  const integerCents = Math.round(Number(amountCents));
  if (!Number.isSafeInteger(integerCents) || integerCents < 100) {
    const err = new Error('Valor inválido para cobrança na Cora (mínimo R$ 1,00).');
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
  const cleanStreet = sanitizeCoraText(customer?.address || '', 60);
  const cleanNumber = sanitizeCoraText(customer?.number || 'S/N', 20);
  const cleanDistrict = sanitizeCoraText(customer?.district || '', 40);
  const cleanCity = sanitizeCoraText(customer?.city || '', 40);
  const cleanState = sanitizeCoraText(customer?.stateAbbr || 'SP', 2).toUpperCase();
  const cleanComplement = sanitizeCoraText(customer?.complement || '', 40);

  if (
    zipDigits.length !== 8 ||
    !cleanStreet ||
    !cleanDistrict ||
    !cleanCity ||
    !/^[A-Z]{2}$/.test(cleanState)
  ) {
    const err = new Error(
      'Preencha endereço completo (CEP, rua, número, bairro, cidade e UF) para emitir a cobrança na Cora.'
    );
    err.code = 'CORA_INVALID_ADDRESS';
    throw err;
  }

  const rawEmail = sanitizeCoraText(customer?.email || '', 80);
  const cleanEmail = rawEmail
    ? SIMPLE_EMAIL_RE.test(rawEmail)
      ? rawEmail
      : ''
    : 'cliente@cabidebom.com.br';
  if (!cleanEmail) {
    const err = new Error('Informe um e-mail válido para emitir a cobrança na Cora.');
    err.code = 'CORA_INVALID_EMAIL';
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

  const methodNormalized = String(paymentMethod || 'PIX').trim().toUpperCase();
  if (methodNormalized !== 'PIX' && methodNormalized !== 'BANK_SLIP') {
    const err = new Error('Método de pagamento inválido. Escolha Pix ou Boleto bancário.');
    err.code = 'CORA_INVALID_PAYMENT_METHOD';
    throw err;
  }

  const todaySp = getSaoPauloDateString(0);
  const finalDueDate =
    typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
      ? dueDate
      : methodNormalized === 'BANK_SLIP'
      ? addBusinessDaysSaoPaulo(cfg.boletoDueBusinessDays)
      : getSaoPauloDateString(cfg.pixDueDays);

  if (finalDueDate < todaySp) {
    const err = new Error('A data de vencimento da cobrança Cora não pode estar no passado.');
    err.code = 'CORA_INVALID_DUE_DATE';
    throw err;
  }

  const paymentForms =
    methodNormalized === 'BANK_SLIP' ? ['BANK_SLIP', 'PIX'] : ['PIX'];

  const addressPayload = {
    street: cleanStreet,
    number: cleanNumber,
    district: cleanDistrict,
    city: cleanCity,
    state: cleanState,
    zip_code: zipDigits,
    ...(cleanComplement ? { complement: cleanComplement } : {}),
  };

  const payload = {
    code: String(orderCode),
    payment_forms: paymentForms,
    customer: {
      name: sanitizeCoraText(customer?.name || 'Cliente CABIDE BOM', 60),
      email: cleanEmail,
      document: {
        identity: docDigits,
        type: docType,
      },
      address: addressPayload,
    },
    services,
    payment_terms: {
      due_date: finalDueDate,
    },
  };

  const agent = getMtlsAgent(cfg);
  const idempotencyKey = crypto.randomUUID();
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
  let resp = await callCreate(token);
  if (resp.status === 401) {
    token = await getCoraAccessToken({ forceRefresh: true });
    resp = await callCreate(token);
  }

  if (!resp.ok || !resp.json?.id) {
    const fieldErrors = formatCoraErrorDetails(resp.json);
    const rawResponseBody = resp.json ?? (resp.text ? resp.text.slice(0, 2000) : null);
    console.error(
      '[CORA_API_ERROR]',
      JSON.stringify({
        endpoint: `POST ${cfg.baseUrl}/v2/invoices`,
        env: cfg.env,
        paymentMethod: methodNormalized,
        orderCode: String(orderCode),
        httpStatus: resp.status,
        requestPayload: maskCoraPayloadForLog(payload),
        responseBody: rawResponseBody,
      })
    );

    const baseErrMsg =
      resp.json?.message || fieldErrors[0] || `HTTP ${resp.status}`;
    const detailsSuffix =
      fieldErrors.length > 0 ? ` [${fieldErrors.join('; ')}]` : '';
    const joinedErrText = `${baseErrMsg} ${fieldErrors.join(' ')}`.toLowerCase();
    const looksLikeMinAmount =
      integerCents < 500 &&
      (joinedErrText.includes('amount') ||
        joinedErrText.includes('500') ||
        joinedErrText.includes('minim') ||
        joinedErrText.includes('valor'));
    const minAmountHint = looksLikeMinAmount
      ? ' A API da Cora exige valor mínimo de R$ 5,00 (500 centavos) para emissão de cobranças.'
      : '';

    const err = new Error(
      methodNormalized === 'BANK_SLIP'
        ? `Cora recusou a emissão do boleto (${baseErrMsg}${detailsSuffix}).${minAmountHint}`
        : `Cora recusou a criação da cobrança Pix (${baseErrMsg}${detailsSuffix}).${minAmountHint}`
    );
    err.code = 'CORA_CREATE_FAILED';
    err.httpStatus = resp.status;
    err.coraErrors = fieldErrors;
    throw err;
  }

  return {
    env: cfg.env,
    paymentMethod: methodNormalized,
    invoiceId: String(resp.json.id),
    rawStatus: String(resp.json.status || 'OPEN').toUpperCase(),
    totalAmountCents: Number(resp.json.total_amount ?? integerCents),
    emv: extractPixEmv(resp.json),
    bankSlip: extractBankSlip(resp.json),
    dueDate:
      typeof resp.json?.payment_terms?.due_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(resp.json.payment_terms.due_date)
        ? resp.json.payment_terms.due_date
        : finalDueDate,
  };
}

export async function createCoraPixInvoice(params) {
  return createCoraInvoice({ ...params, paymentMethod: 'PIX' });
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
  let resp = await callGet(token);
  if (resp.status === 401) {
    token = await getCoraAccessToken({ forceRefresh: true });
    resp = await callGet(token);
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
    emv: extractPixEmv(resp.json),
    bankSlip: extractBankSlip(resp.json),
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

// Cancels an unpaid invoice via Cora API v2 (DELETE /v2/invoices/{id}).
// Never throws on 422/network failures — returns a structured outcome so callers can react safely.
export async function cancelCoraInvoice(invoiceId) {
  const cfg = getCoraConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      reason: 'not_configured',
      status: 0,
      alreadyPaid: false,
      alreadyCancelled: false,
      message: 'Cora não configurada no servidor.',
    };
  }

  const cleanId = String(invoiceId ?? '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{6,120}$/.test(cleanId)) {
    return {
      ok: false,
      reason: 'invalid_id',
      status: 400,
      alreadyPaid: false,
      alreadyCancelled: false,
      message: 'ID de cobrança Cora inválido.',
    };
  }

  const agent = getMtlsAgent(cfg);
  const callDelete = async (token) =>
    mtlsRequest({
      url: `${cfg.baseUrl}/v2/invoices/${encodeURIComponent(cleanId)}`,
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      agent,
    });

  try {
    let token = await getCoraAccessToken();
    let resp = await callDelete(token);
    if (resp.status === 401) {
      token = await getCoraAccessToken({ forceRefresh: true });
      resp = await callDelete(token);
    }

    if (resp.ok || resp.status === 204) {
      return {
        ok: true,
        status: resp.status,
        alreadyPaid: false,
        alreadyCancelled: false,
        message: 'Cobrança cancelada na Cora.',
      };
    }

    const rawMsg = String(
      resp.json?.message ||
        (Array.isArray(resp.json?.errors) && resp.json.errors[0]?.message) ||
        ''
    );
    const errCode = String(
      resp.json?.code ||
        (Array.isArray(resp.json?.errors) && resp.json.errors[0]?.code) ||
        ''
    );
    const joined = `${errCode} ${rawMsg}`.toLowerCase();

    const alreadyPaid =
      joined.includes('paid') ||
      joined.includes('in_payment') ||
      joined.includes('pago') ||
      joined.includes('liquidad');
    const alreadyCancelled =
      joined.includes('cancel') || joined.includes('pay-0005');

    console.error(
      '[CORA_CANCEL_RESPONSE]',
      JSON.stringify({
        endpoint: `DELETE ${cfg.baseUrl}/v2/invoices/${cleanId}`,
        env: cfg.env,
        httpStatus: resp.status,
        code: errCode || null,
        message: rawMsg || null,
      })
    );

    if (alreadyCancelled && !alreadyPaid) {
      return {
        ok: true,
        status: resp.status,
        alreadyPaid: false,
        alreadyCancelled: true,
        message: 'Cobrança já estava cancelada na Cora.',
      };
    }

    return {
      ok: false,
      reason: alreadyPaid ? 'already_paid' : 'api_rejected',
      status: resp.status,
      alreadyPaid,
      alreadyCancelled: false,
      message: rawMsg || `Cora retornou HTTP ${resp.status} ao cancelar a cobrança.`,
    };
  } catch (err) {
    console.error('[CORA_CANCEL_ERROR]', err?.message || 'failed');
    return {
      ok: false,
      reason: 'network_error',
      status: 0,
      alreadyPaid: false,
      alreadyCancelled: false,
      message: 'Erro de comunicação ao cancelar a cobrança na Cora.',
    };
  }
}

