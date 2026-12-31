import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { FlashSaleConfig } from '../types/admin';

interface AdminFlashSaleTabProps {
  authHeaders: () => Record<string, string>;
  onFlashSaleUpdated?: (config: FlashSaleConfig) => void;
}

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

export default function AdminFlashSaleTab({
  authHeaders,
  onFlashSaleUpdated,
}: AdminFlashSaleTabProps) {
  const [config, setConfig] = useState<FlashSaleConfig | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [endsAtInput, setEndsAtInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const applyConfig = useCallback((next: FlashSaleConfig) => {
    setConfig(next);
    setEnabled(Boolean(next.enabled));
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

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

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
          veludoPrice: config?.veludoPrice ?? 89.9,
          madeiraPrice: config?.madeiraPrice ?? 99.9,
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
          ? 'Salvo. Como o prazo já encerrou, a oferta está desligada no site.'
          : 'Oferta relâmpago desligada no site.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao salvar a oferta relâmpago.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !config) {
    return <p className="me-helper">Carregando oferta relâmpago...</p>;
  }

  return (
    <form className="admin-flash-form" onSubmit={handleSave}>
      <div className="admin-flash-status-card">
        <div>
          <h3 className="me-section-title">Estado da oferta no site</h3>
          <p className="me-helper">
            {config?.active
              ? 'Oferta ligada e exibindo o Cabide de Plástico Preto (Kit 20 unidades).'
              : config?.expired
              ? 'Prazo encerrado: a seção foi ocultada automaticamente no site.'
              : 'Oferta desligada: a seção está oculta no site.'}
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

      <div className="admin-flash-status-card">
        <div>
          <h3 className="me-section-title">Produto em destaque</h3>
          <p className="me-helper">
            Cabide de Plástico Preto · Kit 20 unidades · R$ 29,90 (Menos de R$ 1,50 cada).
          </p>
          <p className="me-helper">
            Leve e prático, para roupas leves. Sem preço anterior riscado nem barra de vendidos.
          </p>
        </div>
      </div>

      <div className="field-group">
        <div className="admin-flash-label-row">
          <label className="field-label" htmlFor="flash-ends-at">
            Data e hora de término (opcional)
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
            ? 'Essa data já passou — ao salvar, a oferta ficará oculta no site.'
            : 'Se definir uma data real, o cronômetro aparece no site e desliga a seção ao encerrar. Sem data, a oferta fica exibida sem cronômetro.'}
        </span>
      </div>

      <p className="me-helper">
        Atenção: o preço de R$ 29,90 do Kit 20 está fixo no servidor para não mexer no checkout nem no frete. Além disso, o interruptor ligar/desligar ainda divide a mesma chave interna de preços legados de veludo e madeira no servidor — evite desligar antes de autorizar o desacoplamento no servidor.
      </p>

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
  );
}
