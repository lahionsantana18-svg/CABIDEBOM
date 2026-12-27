import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'cb_session';
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days (customer)
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (admin)
export const RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_UF = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function createOpaqueToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function createEntityId(prefix) {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(sha256Hex(a), 'utf8');
  const bufB = Buffer.from(sha256Hex(b), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase().slice(0, 160);
  return EMAIL_RE.test(clean) ? clean : '';
}

export function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeCep(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length !== 8) return '';
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) return '';
  return digits;
}

export function formatPhoneDisplay(digits) {
  const d = String(digits ?? '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

export function normalizeState(raw) {
  const uf = String(raw ?? '').trim().toUpperCase();
  return VALID_UF.has(uf) ? uf : '';
}

export function normalizeAndValidateCpf(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return { valid: true, value: null };
  if (digits.length !== 11) return { valid: false, value: null };
  if (/^(\d)\1{10}$/.test(digits)) return { valid: false, value: null };

  const calc = (sliceLen) => {
    let sum = 0;
    for (let i = 0; i < sliceLen; i += 1) {
      sum += Number(digits[i]) * (sliceLen + 1 - i);
    }
    const rem = (sum * 10) % 11;
    return rem === 10 ? 0 : rem;
  };

  if (calc(9) !== Number(digits[9]) || calc(10) !== Number(digits[10])) {
    return { valid: false, value: null };
  }
  const formatted = `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  return { valid: true, value: formatted };
}

export function validateAddressInput(raw) {
  const label = cleanText(raw?.label, 50) || 'Principal';
  const cep = normalizeCep(raw?.cep);
  const street = cleanText(raw?.street, 140);
  const number = cleanText(raw?.number, 20);
  const complement = cleanText(raw?.complement, 80);
  const district = cleanText(raw?.district, 80);
  const city = cleanText(raw?.city, 80);
  const state = normalizeState(raw?.state);
  const isDefault = Boolean(raw?.isDefault);

  if (!cep) return { error: 'Informe um CEP válido com 8 dígitos.' };
  if (!street) return { error: 'Informe a rua ou avenida.' };
  if (!number) return { error: 'Informe o número (ou "S/N").' };
  if (!district) return { error: 'Informe o bairro.' };
  if (!city) return { error: 'Informe a cidade.' };
  if (!state) return { error: 'Informe uma UF válida (ex: SP, RJ).' };

  return {
    value: { label, cep, street, number, complement, district, city, state, isDefault },
  };
}

export function toPublicCustomer(customer) {
  return {
    id: customer.id,
    fullName: customer.fullName,
    email: customer.email,
    phone: formatPhoneDisplay(customer.phone),
    phoneRaw: customer.phone,
    cpf: customer.cpf || '',
    lgpdConsentAt: customer.lgpdConsentAt,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

export function escapeCsvCell(raw) {
  const str = String(raw ?? '').replace(/\r\n|\r|\n/g, ' ');
  // Guard against spreadsheet formula injection
  const neutralized = /^[=+\-@\t]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
