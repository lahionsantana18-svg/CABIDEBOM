import { FormEvent, useEffect, useState } from 'react';
import {
  isValidPaymentUrl,
  type PixKeyType,
  type StorePaymentConfig,
} from '../config/store';

interface PixSettingsModalProps {
  open: boolean;
  config: StorePaymentConfig;
  onSave: (next: StorePaymentConfig) => void;
  onClose: () => void;
}

const KEY_TYPE_OPTIONS: { value: PixKeyType; label: string; placeholder: string }[] = [
  { value: 'cnpj', label: 'CNPJ', placeholder: '66.336.797/0001-00' },
  { value: 'cpf', label: 'CPF', placeholder: '000.000.000-00' },
  { value: 'email', label: 'E-mail', placeholder: 'vendas@sualoja.com.br' },
  { value: 'phone', label: 'Telefone', placeholder: '(11) 99999-0000' },
  { value: 'evp', label: 'Chave aleatória', placeholder: '00000000-0000-0000-0000-000000000000' },
];

export default function PixSettingsModal({
  open,
  config,
  onSave,
  onClose,
}: PixSettingsModalProps) {
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>(config.pixKeyType);
  const [pixKey, setPixKey] = useState<string>(config.pixKey);
  const [merchantName, setMerchantName] = useState<string>(config.merchantName);
  const [merchantCity, setMerchantCity] = useState<string>(config.merchantCity);
  const [whatsapp, setWhatsapp] = useState<string>(config.whatsapp);
  const [cardPaymentUrl, setCardPaymentUrl] = useState<string>(config.cardPaymentUrl);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (open) {
      setPixKeyType(config.pixKeyType);
      setPixKey(config.pixKey);
      setMerchantName(config.merchantName);
      setMerchantCity(config.merchantCity);
      setWhatsapp(config.whatsapp);
      setCardPaymentUrl(config.cardPaymentUrl);
      setError('');
    }
  }, [open, config]);

  if (!open) return null;

  const activeMeta =
    KEY_TYPE_OPTIONS.find((opt) => opt.value === pixKeyType) ?? KEY_TYPE_OPTIONS[0];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!pixKey.trim()) {
      setError('Informe sua chave Pix para ativar o QR Code.');
      return;
    }
    if (!merchantName.trim()) {
      setError('Informe o nome do recebedor.');
      return;
    }
    if (cardPaymentUrl.trim() && !isValidPaymentUrl(cardPaymentUrl)) {
      setError('O link de pagamento por cartão deve começar com https://');
      return;
    }
    setError('');
    onSave({
      pixKeyType,
      pixKey: pixKey.trim(),
      merchantName: merchantName.trim(),
      merchantCity: merchantCity.trim() || 'SAO PAULO',
      whatsapp: whatsapp.trim(),
      cardPaymentUrl: cardPaymentUrl.trim(),
    });
    onClose();
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pix-settings-title"
      >
        <div className="drawer-header">
          <h2 id="pix-settings-title" className="drawer-title">
            Configurar recebimento
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar configurações"
            onClick={onClose}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6L18 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <form className="settings-body" onSubmit={handleSubmit}>
          <p className="settings-note">
            O Pix cai diretamente na conta da chave cadastrada abaixo. Para
            aceitar cartão ou boleto na mesma conta com segurança, adicione um
            link de pagamento hospedado (Mercado Pago, Asaas, InfinitePay ou
            PagBank). Alterações salvas neste navegador; para fixar para todos os
            clientes, atualize <code>src/config/store.ts</code>.
          </p>

          <div className="field-group">
            <label className="field-label" htmlFor="pix-type">
              Tipo de chave Pix
            </label>
            <select
              id="pix-type"
              className="field-input"
              value={pixKeyType}
              onChange={(e) => setPixKeyType(e.target.value as PixKeyType)}
            >
              {KEY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="pix-key-input">
              Chave Pix
            </label>
            <input
              id="pix-key-input"
              type="text"
              className="field-input"
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder={activeMeta.placeholder}
            />
          </div>

          <div className="field-row">
            <div className="field-group">
              <label className="field-label" htmlFor="merchant-name">
                Razão social / Nome
              </label>
              <input
                id="merchant-name"
                type="text"
                className="field-input"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                placeholder="Nome na conta bancária"
                maxLength={25}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="merchant-city">
                Cidade
              </label>
              <input
                id="merchant-city"
                type="text"
                className="field-input"
                value={merchantCity}
                onChange={(e) => setMerchantCity(e.target.value)}
                placeholder="São Paulo"
                maxLength={15}
              />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="store-whatsapp">
              WhatsApp da loja (comprovantes)
            </label>
            <input
              id="store-whatsapp"
              type="tel"
              className="field-input"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="(11) 99999-0000"
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="card-payment-url">
              Link de pagamento cartão / boleto (opcional)
            </label>
            <input
              id="card-payment-url"
              type="url"
              className="field-input"
              value={cardPaymentUrl}
              onChange={(e) => setCardPaymentUrl(e.target.value)}
              placeholder="https://link.mercadopago.com.br/..."
            />
          </div>

          {error && (
            <p className="checkout-error" role="alert">
              {error}
            </p>
          )}

          <div className="settings-actions">
            <button type="submit" className="btn btn-primary btn-full">
              Salvar dados de recebimento
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-full"
              onClick={onClose}
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
