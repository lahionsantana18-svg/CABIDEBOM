import { FormEvent, useCallback, useEffect, useState } from 'react';
import type {
  ShippingPackageSpec,
  ShippingPackagesPayload,
} from '../types/admin';

interface AdminShippingSpecsSectionProps {
  authHeaders: () => Record<string, string>;
  onUpdated?: (payload: ShippingPackagesPayload) => void;
}

type DraftRow = {
  weight: string;
  length: string;
  width: string;
  height: string;
};

const toInput = (val: number | null | undefined): string => {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) {
    return '';
  }
  return String(val).replace('.', ',');
};

export default function AdminShippingSpecsSection({
  authHeaders,
  onUpdated,
}: AdminShippingSpecsSectionProps) {
  const [variations, setVariations] = useState<ShippingPackageSpec[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const applyPayload = useCallback((payload: ShippingPackagesPayload) => {
    const list = Array.isArray(payload?.variations) ? payload.variations : [];
    setVariations(list);
    setUpdatedAt(payload?.updatedAt ?? null);
    const nextDrafts: Record<string, DraftRow> = {};
    for (const v of list) {
      nextDrafts[v.kitId] = {
        weight: toInput(v.weight),
        length: toInput(v.length),
        width: toInput(v.width),
        height: toInput(v.height),
      };
    }
    setDrafts(nextDrafts);
  }, []);

  const loadSpecs = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/shipping-packages', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível carregar o peso e as medidas.'
        );
        return;
      }
      applyPayload(data as ShippingPackagesPayload);
    } catch {
      setErrorMsg('Erro de conexão ao carregar peso e medidas das variações.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, applyPayload]);

  useEffect(() => {
    void loadSpecs();
  }, [loadSpecs]);

  const updateField = (kitId: string, field: keyof DraftRow, value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [kitId]: {
        ...(prev[kitId] ?? { weight: '', length: '', width: '', height: '' }),
        [field]: value,
      },
    }));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const packagesPayload: Record<
      string,
      {
        weight: string | null;
        length: string | null;
        width: string | null;
        height: string | null;
      }
    > = {};

    for (const v of variations) {
      const row = drafts[v.kitId] ?? {
        weight: '',
        length: '',
        width: '',
        height: '',
      };
      packagesPayload[v.kitId] = {
        weight: row.weight.trim() === '' ? null : row.weight.trim(),
        length: row.length.trim() === '' ? null : row.length.trim(),
        width: row.width.trim() === '' ? null : row.width.trim(),
        height: row.height.trim() === '' ? null : row.height.trim(),
      };
    }

    setSaving(true);
    try {
      const res = await fetch('/api/admin/shipping-packages', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ packages: packagesPayload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível salvar peso e medidas das variações.'
        );
        return;
      }
      const saved = data as ShippingPackagesPayload;
      applyPayload(saved);
      onUpdated?.(saved);
      const pendingCount = saved.variations.filter((v) => !v.configured).length;
      setSuccessMsg(
        pendingCount > 0
          ? `Salvo! Atenção: ${pendingCount} variação(ões) ainda está(ão) sem peso ou medidas completos.`
          : 'Peso e medidas salvos! A página do produto e o cálculo do Melhor Envio já usam estes valores.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao salvar peso e medidas.');
    } finally {
      setSaving(false);
    }
  };

  const groups: Array<{
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil';
    title: string;
    items: ShippingPackageSpec[];
  }> = [
    {
      productId: 'veludo' as const,
      title: 'Cabide de Veludo Preto',
      items: variations.filter((v) => v.productId === 'veludo'),
    },
    {
      productId: 'madeira' as const,
      title: 'Cabide de Madeira Natural',
      items: variations.filter((v) => v.productId === 'madeira'),
    },
    {
      productId: 'plastico' as const,
      title: 'Cabide de Plástico Preto',
      items: variations.filter((v) => v.productId === 'plastico'),
    },
    {
      productId: 'infantil' as const,
      title: 'Cabides Infantis',
      items: variations.filter((v) => v.productId === 'infantil'),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <form className="me-section" onSubmit={handleSave}>
      <div className="admin-detail-head">
        <h3 className="me-section-title">
          Peso e medidas por variação (fonte única)
        </h3>
        <button
          type="button"
          className="link-btn"
          disabled={loading}
          onClick={() => void loadSpecs()}
        >
          {loading ? 'Atualizando…' : 'Recarregar'}
        </button>
      </div>
      <p className="me-helper">
        Os valores cadastrados aqui são exibidos na página do produto e enviados
        exatamente assim ao Melhor Envio. Se deixar alguma variação em branco, o
        site exibe um aviso claro em vez de calcular errado.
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

      {loading && variations.length === 0 ? (
        <p className="me-helper">Carregando variações…</p>
      ) : (
        <div className="ship-specs-groups">
          {groups.map((group) => (
            <div key={group.productId} className="ship-specs-group">
              <strong className="ship-specs-group-title">{group.title}</strong>
              <div className="admin-table-wrap">
                <table className="admin-table ship-specs-table">
                  <thead>
                    <tr>
                      <th>Variação</th>
                      <th>Peso (kg)</th>
                      <th>Comp. (cm)</th>
                      <th>Larg. (cm)</th>
                      <th>Alt. (cm)</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.items.map((v) => {
                      const row = drafts[v.kitId] ?? {
                        weight: '',
                        length: '',
                        width: '',
                        height: '',
                      };
                      const rowFilled =
                        row.weight.trim() !== '' &&
                        row.length.trim() !== '' &&
                        row.width.trim() !== '' &&
                        row.height.trim() !== '';
                      return (
                        <tr key={v.kitId}>
                          <td>
                            <strong>{v.label}</strong>
                          </td>
                          <td>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="field-input tabular ship-spec-input"
                              aria-label={`Peso em kg de ${v.productName} ${v.label}`}
                              placeholder="ex: 1,45"
                              value={row.weight}
                              onChange={(e) =>
                                updateField(v.kitId, 'weight', e.target.value)
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="field-input tabular ship-spec-input"
                              aria-label={`Comprimento em cm de ${v.productName} ${v.label}`}
                              placeholder="ex: 44"
                              value={row.length}
                              onChange={(e) =>
                                updateField(v.kitId, 'length', e.target.value)
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="field-input tabular ship-spec-input"
                              aria-label={`Largura em cm de ${v.productName} ${v.label}`}
                              placeholder="ex: 28"
                              value={row.width}
                              onChange={(e) =>
                                updateField(v.kitId, 'width', e.target.value)
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="field-input tabular ship-spec-input"
                              aria-label={`Altura em cm de ${v.productName} ${v.label}`}
                              placeholder="ex: 14"
                              value={row.height}
                              onChange={(e) =>
                                updateField(v.kitId, 'height', e.target.value)
                              }
                            />
                          </td>
                          <td>
                            <span
                              className={`status-tag${
                                rowFilled && v.configured ? ' is-ok' : ''
                              }`}
                            >
                              {rowFilled ? (v.configured ? 'OK' : 'Salvar') : 'Pendente'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="admin-toolbar-actions">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || loading || variations.length === 0}
        >
          {saving ? 'Salvando…' : 'Salvar peso e medidas'}
        </button>
        {updatedAt && (
          <span className="me-helper">
            Última atualização: {new Date(updatedAt).toLocaleString('pt-BR')}
          </span>
        )}
      </div>
    </form>
  );
}
