import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { CapybPromoConfig, FlashSaleConfig } from '../types/admin';

interface AdminFlashSaleTabProps {
  authHeaders: () => Record<string, string>;
  onFlashSaleUpdated?: (config: FlashSaleConfig) => void;
  onCapybPromoUpdated?: (config: CapybPromoConfig) => void;
}

const formatBRL = (value: number) =>
  Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

function isoToDatetimeLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function datetimeLocalToIso(value: string): string | null {
  if (!value.trim()) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function formatPriceInput(value: number): string {
  return Number(value || 0).toFixed(2).replace('.', ',');
}

function parsePriceInput(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  return Number(cleaned);
}

export default function AdminFlashSaleTab({
  authHeaders,
  onFlashSaleUpdated,
  onCapybPromoUpdated,
}: AdminFlashSaleTabProps) {
  const [config, setConfig] = useState<FlashSaleConfig | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [veludoPriceInput, setVeludoPriceInput] = useState('89,90');
  const [madeiraPriceInput, setMadeiraPriceInput] = useState('99,90');
  const [endsAtInput, setEndsAtInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Promoção temporária Capyb (R$ 1,00)
  const [capyb, setCapyb] = useState<CapybPromoConfig | null>(null);
  const [capybEnabled, setCapybEnabled] = useState(true);
  const [capybPromoPriceInput, setCapybPromoPriceInput] = useState('1,00');
  const [capybNormalPriceInput, setCapybNormalPriceInput] = useState('19,90');
  const [capybMaxPerOrderInput, setCapybMaxPerOrderInput] = useState('1');
  const [capybStockLimitInput, setCapybStockLimitInput] = useState('50');
  const [capybSaving, setCapybSaving] = useState(false);
  const [capybErrorMsg, setCapybErrorMsg] = useState('');
  const [capybSuccessMsg, setCapybSuccessMsg] = useState('');

  const applyConfig = useCallback((next: FlashSaleConfig) => {
    setConfig(next);
    setEnabled(Boolean(next.enabled));
    setVeludoPriceInput(formatPriceInput(next.veludoPrice));
    setMadeiraPriceInput(formatPriceInput(next.madeiraPrice));
    setEndsAtInput(isoToDatetimeLocal(next.endsAt));
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/flash-sale', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível carregar a oferta relâmpago.'
        );
        return;
      }
      applyConfig(data as FlashSaleConfig);
    } catch {
      setErrorMsg('Erro de conexão ao carregar a oferta relâmpago.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, applyConfig]);

  const applyCapyb = useCallback((next: CapybPromoConfig) => {
    setCapyb(next);
    setCapybEnabled(Boolean(next.enabled));
    setCapybPromoPriceInput(formatPriceInput(next.promoPrice));
    setCapybNormalPriceInput(formatPriceInput(next.normalPrice));
    setCapybMaxPerOrderInput(String(next.maxPerOrder || 1));
    setCapybStockLimitInput(
      next.stockLimit !== null && next.stockLimit !== undefined
        ? String(next.stockLimit)
        : ''
    );
  }, []);

  const loadCapyb = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/capyb-promo', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        applyCapyb(data as CapybPromoConfig);
      }
    } catch {
      // Keep current values on transient network error
    }
  }, [authHeaders, applyCapyb]);

  useEffect(() => {
    void loadConfig();
    void loadCapyb();
  }, [loadConfig, loadCapyb]);

  const veludoNormal = config?.veludoNormalPrice ?? 119.9;
  const madeiraNormal = config?.madeiraNormalPrice ?? 129.9;

  const isExpiredInput =
    Boolean(endsAtInput.trim()) &&
    (() => {
      const ms = new Date(endsAtInput).getTime();
      return Number.isFinite(ms) && ms <= Date.now();
    })();

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const veludoVal = parsePriceInput(veludoPriceInput);
    const madeiraVal = parsePriceInput(madeiraPriceInput);

    if (!Number.isFinite(veludoVal) || veludoVal <= 0 || veludoVal > veludoNormal) {
      setErrorMsg(
        `Informe um preço válido para o Cabide de Veludo (entre R$ 0,01 e ${formatBRL(
          veludoNormal
        )}).`
      );
      return;
    }
    if (!Number.isFinite(madeiraVal) || madeiraVal <= 0 || madeiraVal > madeiraNormal) {
      setErrorMsg(
        `Informe um preço válido para o Cabide de Madeira (entre R$ 0,01 e ${formatBRL(
          madeiraNormal
        )}).`
      );
      return;
    }

    const endsAtIso = endsAtInput.trim() ? datetimeLocalToIso(endsAtInput) : null;
    if (endsAtInput.trim() && !endsAtIso) {
      setErrorMsg('Informe uma data e hora de término válida.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/admin/flash-sale', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          enabled,
          veludoPrice: veludoVal,
          madeiraPrice: madeiraVal,
          endsAt: endsAtIso,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível salvar a oferta relâmpago.');
        return;
      }
      const saved = data as FlashSaleConfig;
      applyConfig(saved);
      onFlashSaleUpdated?.(saved);
      setSuccessMsg(
        saved.active
          ? 'Oferta relâmpago salva e ativa no site agora.'
          : saved.expired
          ? 'Salvo. Como o prazo já encerrou, a oferta está desligada e o preço normal está ativo.'
          : 'Oferta relâmpago desligada. O preço normal já está ativo no site.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao salvar a oferta relâmpago.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCapyb = async (e: FormEvent) => {
    e.preventDefault();
    setCapybErrorMsg('');
    setCapybSuccessMsg('');

    const promoVal = parsePriceInput(capybPromoPriceInput);
    const normalVal = parsePriceInput(capybNormalPriceInput);
    const maxOrderVal = Number.parseInt(capybMaxPerOrderInput, 10);
    const trimmedStock = capybStockLimitInput.trim();
    const stockLimitVal = trimmedStock ? Number.parseInt(trimmedStock, 10) : null;

    if (!Number.isFinite(promoVal) || promoVal < 0.01) {
      setCapybErrorMsg('Informe um preço promocional válido (mínimo R$ 0,01).');
      return;
    }
    if (!Number.isFinite(normalVal) || normalVal < promoVal) {
      setCapybErrorMsg('O preço normal deve ser igual ou maior que o promocional.');
      return;
    }
    if (!Number.isInteger(maxOrderVal) || maxOrderVal < 1 || maxOrderVal > 50) {
      setCapybErrorMsg('O limite por pedido deve ser entre 1 e 50 unidades.');
      return;
    }
    if (
      stockLimitVal !== null &&
      (!Number.isInteger(stockLimitVal) || stockLimitVal < 0)
    ) {
      setCapybErrorMsg('O estoque promocional deve ser um número inteiro ou em branco.');
      return;
    }

    setCapybSaving(true);
    try {
      const res = await fetch('/api/admin/capyb-promo', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          enabled: capybEnabled,
          promoPrice: promoVal,
          normalPrice: normalVal,
          maxPerOrder: maxOrderVal,
          stockLimit: stockLimitVal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCapybErrorMsg(
          data?.error || 'Não foi possível salvar a promoção Capyb.'
        );
        return;
      }
      const saved = data as CapybPromoConfig;
      applyCapyb(saved);
      onCapybPromoUpdated?.(saved);
      setCapybSuccessMsg(
        saved.active
          ? `Promoção Capyb ativa no site por ${formatBRL(saved.promoPrice)}.`
          : saved.soldOut
          ? 'Salvo. Estoque promocional esgotado — item pausado no site.'
          : 'Promoção Capyb desligada e removida da vitrine.'
      );
    } catch {
      setCapybErrorMsg('Erro de conexão ao salvar a promoção Capyb.');
    } finally {
      setCapybSaving(false);
    }
  };

  if (loading && !config) {
    return <p className="me-helper">Carregando oferta relâmpago...</p>;
  }

  return (
    <div className="admin-flash-stack">
    <form className="admin-flash-form" onSubmit={handleSave}>
      <div className="admin-flash-status-card">
        <div>
          <h3 className="me-section-title">Estado da oferta no site</h3>
          <p className="me-helper">
            {config?.active
              ? 'Oferta ligada e sendo exibida agora para os clientes.'
              : config?.expired
              ? 'Prazo encerrado: a oferta desligou sozinha e o preço normal voltou.'
              : 'Oferta desligada: o preço normal está sendo exibido no site.'}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          className={`admin-toggle-btn${enabled ? ' is-on' : ''}`}
          onClick={() => {
            setEnabled((prev) => !prev);
            setSuccessMsg('');
          }}
        >
          <span className="admin-toggle-dot" aria-hidden="true" />
          <span>{enabled ? 'Oferta ligada' : 'Oferta desligada'}</span>
        </button>
      </div>

      <div className="field-row">
        <div className="field-group">
          <label className="field-label" htmlFor="flash-veludo-price">
            Preço da oferta — Veludo (Kit 20 un)
          </label>
          <input
            id="flash-veludo-price"
            type="text"
            inputMode="decimal"
            className="field-input tabular"
            value={veludoPriceInput}
            onChange={(e) => {
              setVeludoPriceInput(e.target.value);
              setSuccessMsg('');
            }}
            placeholder="89,90"
            required
          />
          <span className="me-helper">
            Preço normal: {formatBRL(veludoNormal)}
          </span>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="flash-madeira-price">
            Preço da oferta — Madeira (Kit 12 un)
          </label>
          <input
            id="flash-madeira-price"
            type="text"
            inputMode="decimal"
            className="field-input tabular"
            value={madeiraPriceInput}
            onChange={(e) => {
              setMadeiraPriceInput(e.target.value);
              setSuccessMsg('');
            }}
            placeholder="99,90"
            required
          />
          <span className="me-helper">
            Preço normal: {formatBRL(madeiraNormal)}
          </span>
        </div>
      </div>

      <div className="field-group">
        <div className="admin-flash-label-row">
          <label className="field-label" htmlFor="flash-ends-at">
            Data e hora de término
          </label>
          {endsAtInput && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setEndsAtInput('');
                setSuccessMsg('');
              }}
            >
              Limpar prazo
            </button>
          )}
        </div>
        <input
          id="flash-ends-at"
          type="datetime-local"
          className="field-input"
          value={endsAtInput}
          onChange={(e) => {
            setEndsAtInput(e.target.value);
            setSuccessMsg('');
          }}
        />
        <span className="me-helper">
          {isExpiredInput
            ? 'Essa data já passou — ao salvar, a oferta ficará desligada e o preço normal voltará.'
            : 'Quando o prazo acabar, a oferta desliga sozinha e o preço normal volta automaticamente.'}
        </span>
      </div>

      {errorMsg && (
        <p className="checkout-error" role="alert">
          {errorMsg}
        </p>
      )}
      {successMsg && (
        <div className="review-success-banner" role="status">
          {successMsg}
        </div>
      )}

      <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
        {saving ? 'Salvando...' : 'Salvar oferta relâmpago'}
      </button>
    </form>

    <form className="admin-flash-form admin-capyb-card" onSubmit={handleSaveCapyb}>
      <div className="admin-flash-status-card">
        <div>
          <h3 className="me-section-title">Promoção Capyb (teste / lançamento)</h3>
          <p className="me-helper">
            {capyb?.active
              ? `Ativa na vitrine por ${formatBRL(capyb.promoPrice)} · ${capyb.soldCount} pago(s)${
                  capyb.remainingStock !== null
                    ? ` · ${capyb.remainingStock} restante(s)`
                    : ' · estoque ilimitado'
                }`
              : capyb?.soldOut
              ? 'Estoque promocional esgotado.'
              : 'Desativada — o item Capyb não aparece na vitrine.'}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={capybEnabled}
          className={`admin-toggle-btn${capybEnabled ? ' is-on' : ''}`}
          onClick={() => {
            setCapybEnabled((prev) => !prev);
            setCapybSuccessMsg('');
          }}
        >
          <span className="admin-toggle-dot" aria-hidden="true" />
          <span>{capybEnabled ? 'Promoção ligada' : 'Promoção desligada'}</span>
        </button>
      </div>

      <div className="field-row">
        <div className="field-group">
          <label className="field-label" htmlFor="capyb-promo-price">
            Preço promocional (R$)
          </label>
          <input
            id="capyb-promo-price"
            type="text"
            inputMode="decimal"
            className="field-input tabular"
            value={capybPromoPriceInput}
            onChange={(e) => {
              setCapybPromoPriceInput(e.target.value);
              setCapybSuccessMsg('');
            }}
            placeholder="1,00"
            required
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="capyb-normal-price">
            Preço normal (R$)
          </label>
          <input
            id="capyb-normal-price"
            type="text"
            inputMode="decimal"
            className="field-input tabular"
            value={capybNormalPriceInput}
            onChange={(e) => {
              setCapybNormalPriceInput(e.target.value);
              setCapybSuccessMsg('');
            }}
            placeholder="19,90"
            required
          />
        </div>
      </div>

      <div className="field-row">
        <div className="field-group">
          <label className="field-label" htmlFor="capyb-max-order">
            Limite por pedido
          </label>
          <input
            id="capyb-max-order"
            type="number"
            min="1"
            max="50"
            step="1"
            className="field-input tabular"
            value={capybMaxPerOrderInput}
            onChange={(e) => {
              setCapybMaxPerOrderInput(e.target.value);
              setCapybSuccessMsg('');
            }}
            required
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="capyb-stock-limit">
            Estoque promocional (em branco = ilimitado)
          </label>
          <input
            id="capyb-stock-limit"
            type="number"
            min="0"
            step="1"
            className="field-input tabular"
            value={capybStockLimitInput}
            onChange={(e) => {
              setCapybStockLimitInput(e.target.value);
              setCapybSuccessMsg('');
            }}
            placeholder="50"
          />
        </div>
      </div>

      <p className="me-helper">
        Para encerrar o teste depois, basta desligar o botão acima e salvar (ou
        ajustar o preço promocional para o preço normal).
      </p>

      {capybErrorMsg && (
        <p className="checkout-error" role="alert">
          {capybErrorMsg}
        </p>
      )}
      {capybSuccessMsg && (
        <div className="review-success-banner" role="status">
          {capybSuccessMsg}
        </div>
      )}

      <button type="submit" className="btn btn-primary btn-full" disabled={capybSaving}>
        {capybSaving ? 'Salvando...' : 'Salvar promoção Capyb'}
      </button>
    </form>
    </div>
  );
}
