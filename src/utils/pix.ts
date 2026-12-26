import type { PixKeyType } from '../config/store';

function tlv(id: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${id}${len}${value}`;
}

function sanitizeAscii(text: string, maxLen: number): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

export function normalizePixKey(key: string, type: PixKeyType): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  switch (type) {
    case 'cpf':
    case 'cnpj':
      return trimmed.replace(/\D/g, '');
    case 'phone': {
      const digits = trimmed.replace(/\D/g, '');
      if (!digits) return '';
      if (trimmed.startsWith('+')) return `+${digits}`;
      if (digits.startsWith('55') && digits.length >= 12) return `+${digits}`;
      return `+55${digits}`;
    }
    case 'email':
      return trimmed.toLowerCase();
    case 'evp':
      return trimmed;
  }
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface PixPayloadInput {
  key: string;
  keyType: PixKeyType;
  merchantName: string;
  merchantCity: string;
  amount: number;
  txid: string;
}

/**
 * Gera payload BR Code (EMV QRCPS-MPM) padrão Banco Central do Brasil para Pix estático com valor.
 */
export function buildPixPayload(input: PixPayloadInput): string {
  const normalizedKey = normalizePixKey(input.key, input.keyType);
  if (!normalizedKey) return '';

  const name = sanitizeAscii(input.merchantName || 'CABIDE BOM', 25) || 'LOJA';
  const city = sanitizeAscii(input.merchantCity || 'SAO PAULO', 15) || 'BRASIL';
  const txid = input.txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || '***';
  const amountStr = input.amount.toFixed(2);

  const gui = tlv('00', 'br.gov.bcb.pix');
  const keyField = tlv('01', normalizedKey);
  const merchantAccountInfo = tlv('26', `${gui}${keyField}`);

  const additionalData = tlv('62', tlv('05', txid));

  const body =
    tlv('00', '01') +
    merchantAccountInfo +
    tlv('52', '0000') +
    tlv('53', '986') +
    (input.amount > 0 ? tlv('54', amountStr) : '') +
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', city) +
    additionalData +
    '6304';

  const crc = crc16Ccitt(body);
  return `${body}${crc}`;
}
