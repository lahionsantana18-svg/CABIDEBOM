import { FormEvent, useCallback, useEffect, useState } from 'react';
import type {
  AdminCustomerDetail,
  AdminCustomerRow,
  AdminSetupStatus,
} from '../types/auth';
import AdminMelhorEnvioTab from './AdminMelhorEnvioTab';
import AdminReviewsTab from './AdminReviewsTab';
import AdminSummaryTab from './AdminSummaryTab';
import AdminFlashSaleTab from './AdminFlashSaleTab';
import AdminCancellationsTab from './AdminCancellationsTab';
import AdminOrdersTab from './AdminOrdersTab';
import type { AdminReviewsCounts } from '../types/reviews';
import type {
  CapybPromoConfig,
  FlashSaleConfig,
  ShippingPackagesPayload,
} from '../types/admin';

interface AdminPanelModalProps {
  open: boolean;
  authToken: string;
  authRole: 'customer' | 'admin' | null;
  adminEmail: string;
  onClose: () => void;
  onAdminAuthSuccess: (payload: { token: string; email: string }) => void;
  onAdminLogout: () => void;
  onPublicReviewsChanged?: () => void;
  onFlashSaleUpdated?: (config: FlashSaleConfig) => void;
  onCapybPromoUpdated?: (config: CapybPromoConfig) => void;
  onShippingPackagesUpdated?: (payload: ShippingPackagesPayload) => void;
}

const formatBRL = (value: number) =>
  Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

const formatDateBR = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
};

export default function AdminPanelModal({
  open,
  authToken,
  authRole,
  adminEmail,
  onClose,
  onAdminAuthSuccess,
  onAdminLogout,
  onPublicReviewsChanged,
  onFlashSaleUpdated,
  onCapybPromoUpdated,
  onShippingPackagesUpdated,
}: AdminPanelModalProps) {
  const [setupStatus, setSetupStatus] = useState<AdminSetupStatus | null>(null);
  const [loadingSetup, setLoadingSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Login / one-time bootstrap forms
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');

  // Customers list & search
  const [searchQuery, setSearchQuery] = useState('');
  const [customers, setCustomers] = useState<AdminCustomerRow[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  // Selected customer detail / editor
  const [selectedDetail, setSelectedDetail] =
    useState<AdminCustomerDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCpf, setEditCpf] = useState('');
  const [generatedResetCode, setGeneratedResetCode] = useState('');
  const [copiedReset, setCopiedReset] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'summary' | 'orders' | 'flashsale' | 'customers' | 'melhorenvio' | 'reviews' | 'cancellations'
  >('summary');
  const [pendingReviewsCount, setPendingReviewsCount] = useState(0);
  const [pendingCancelCount, setPendingCancelCount] = useState(0);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    return headers;
  }, [authToken]);

  const fetchSetupStatus = useCallback(async () => {
    setLoadingSetup(true);
    try {
      const res = await fetch('/api/admin/setup-status', {
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setSetupStatus(data as AdminSetupStatus);
      }
    } catch {
      // Leave null on error
    } finally {
      setLoadingSetup(false);
    }
  }, []);

  const fetchCustomers = useCallback(
    async (query: string) => {
      setLoadingCustomers(true);
      setErrorMsg('');
      try {
        const qs = query.trim()
          ? `?q=${encodeURIComponent(query.trim())}`
          : '';
        const res = await fetch(`/api/admin/customers${qs}`, {
          credentials: 'include',
          headers: authHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(data?.error || 'Não foi possível carregar os clientes.');
          return;
        }
        setCustomers(
          Array.isArray(data.customers)
            ? (data.customers as AdminCustomerRow[])
            : []
        );
      } catch {
        setErrorMsg('Erro de conexão ao consultar clientes.');
      } finally {
        setLoadingCustomers(false);
      }
    },
    [authHeaders]
  );

  useEffect(() => {
    if (!open) {
      setErrorMsg('');
      setSuccessMsg('');
      setGeneratedResetCode('');
      setCopiedReset(false);
      return;
    }
    void fetchSetupStatus();
    if (authRole === 'admin') {
      void fetchCustomers(searchQuery);
      void fetch('/api/admin/reviews?status=pending', {
        credentials: 'include',
        headers: authHeaders(),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.counts) {
            setPendingReviewsCount(Number(data.counts.pending || 0));
          }
        })
        .catch(() => {});
      void fetch('/api/admin/cancellations', {
        credentials: 'include',
        headers: authHeaders(),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.pendingAttentionCount !== undefined) {
            setPendingCancelCount(Number(data.pendingAttentionCount || 0));
          }
        })
        .catch(() => {});
    }
    // Intentionally run when modal opens or authRole becomes admin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, authRole]);

  if (!open) return null;

  const isAdmin = authRole === 'admin';

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    if (passwordInput !== confirmPasswordInput) {
      setErrorMsg('As senhas não coincidem.');
      return;
    }
    if (passwordInput.length < 10) {
      setErrorMsg('A senha de administrador deve ter pelo menos 10 caracteres.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailInput.trim(),
          password: passwordInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível configurar o acesso.');
        return;
      }
      setPasswordInput('');
      setConfirmPasswordInput('');
      onAdminAuthSuccess({ token: data.token || '', email: data.email });
      setSetupStatus((prev) =>
        prev ? { ...prev, needsBootstrap: false } : prev
      );
      setSuccessMsg('Administrador inicial configurado com segurança.');
    } catch {
      setErrorMsg('Erro de conexão ao configurar administrador.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailInput.trim(),
          password: passwordInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.needsBootstrap) {
          void fetchSetupStatus();
        }
        setErrorMsg(data?.error || 'Credenciais inválidas.');
        return;
      }
      setPasswordInput('');
      onAdminAuthSuccess({ token: data.token || '', email: data.email });
    } catch {
      setErrorMsg('Erro de conexão ao entrar no painel.');
    } finally {
      setBusy(false);
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    void fetchCustomers(searchQuery);
  };

  const handleOpenDetail = async (id: string) => {
    setLoadingDetail(true);
    setErrorMsg('');
    setSuccessMsg('');
    setGeneratedResetCode('');
    setCopiedReset(false);
    try {
      const res = await fetch(
        `/api/admin/customers/${encodeURIComponent(id)}`,
        {
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Erro ao abrir detalhes do cliente.');
        return;
      }
      const detail = data as AdminCustomerDetail;
      setSelectedDetail(detail);
      setEditName(detail.customer.fullName);
      setEditEmail(detail.customer.email);
      setEditPhone(detail.customer.phone || detail.customer.phoneRaw);
      setEditCpf(detail.customer.cpf || '');
    } catch {
      setErrorMsg('Erro de conexão ao consultar cliente.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSaveCustomer = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDetail) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/customers/${encodeURIComponent(selectedDetail.customer.id)}`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify({
            fullName: editName.trim(),
            email: editEmail.trim(),
            phone: editPhone.trim(),
            cpf: editCpf.trim(),
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível atualizar o cadastro.');
        return;
      }
      setSelectedDetail((prev) =>
        prev ? { ...prev, customer: data.customer } : prev
      );
      setSuccessMsg('Cadastro do cliente atualizado.');
      void fetchCustomers(searchQuery);
    } catch {
      setErrorMsg('Erro de conexão ao salvar alterações.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateResetCode = async () => {
    if (!selectedDetail) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setCopiedReset(false);
    try {
      const res = await fetch(
        `/api/admin/customers/${encodeURIComponent(
          selectedDetail.customer.id
        )}/reset-token`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Erro ao gerar código.');
        return;
      }
      setGeneratedResetCode(data.token || '');
      setSuccessMsg(
        `Código de redefinição gerado (válido por ${data.expiresInMinutes || 30} min).`
      );
    } catch {
      setErrorMsg('Erro de conexão ao gerar código.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    setErrorMsg('');
    try {
      const qs = searchQuery.trim()
        ? `?q=${encodeURIComponent(searchQuery.trim())}`
        : '';
      const res = await fetch(`/api/admin/customers/export.csv${qs}`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data?.error || 'Não foi possível exportar o CSV.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'clientes-cabidebom.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setErrorMsg('Erro ao baixar o arquivo CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleLogoutClick = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
      });
    } catch {
      // Proceed cleanly
    }
    setCustomers([]);
    setSelectedDetail(null);
    setActiveTab('summary');
    onAdminLogout();
  };

  const handleCopyResetCode = () => {
    if (!generatedResetCode) return;
    navigator.clipboard?.writeText(generatedResetCode).catch(() => {});
    setCopiedReset(true);
    window.setTimeout(() => setCopiedReset(false), 2000);
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        className="settings-modal admin-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-modal-title"
      >
        <div className="drawer-header">
          <div>
            <h2 id="admin-modal-title" className="drawer-title">
              Painel Administrativo
            </h2>
            <p className="me-subtitle">
              {isAdmin
                ? `Logado como ${adminEmail || 'administrador'}`
                : 'Área restrita para gestão de clientes, remetente e etiquetas do Melhor Envio.'}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar painel administrativo"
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

        <div className="settings-body admin-body">
          {setupStatus && (
            <div className="admin-db-note">
              <span
                className={`status-tag${
                  setupStatus.dbMode === 'mysql' ? ' is-ok' : ''
                }`}
              >
                {setupStatus.dbMode === 'mysql'
                  ? 'MySQL conectado'
                  : 'Armazenamento local temporário'}
              </span>
              <span
                className={`status-tag${
                  setupStatus.smtpConfigured ? ' is-ok' : ''
                }`}
              >
                {setupStatus.smtpConfigured
                  ? 'E-mail SMTP ativo'
                  : 'SMTP não configurado'}
              </span>
              <span className="me-helper">
                {setupStatus.dbMode === 'mysql'
                  ? 'Dados salvos de forma segura no banco MySQL.'
                  : 'Configure as variáveis MYSQL_* na Hostinger (ou nos Secrets) para ativar automaticamente o MySQL.'}
              </span>
            </div>
          )}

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

          {loadingSetup && !isAdmin ? (
            <p className="me-helper">Verificando configuração...</p>
          ) : !isAdmin ? (
            setupStatus?.needsBootstrap ? (
              <form className="checkout-form" onSubmit={handleBootstrap}>
                <p className="settings-note">
                  Primeiro acesso detectado. Defina o e-mail e a senha do
                  administrador principal (mínimo 10 caracteres). Após entrar,
                  você terá acesso às abas Clientes e Melhor Envio e Etiquetas.
                </p>
                <div className="field-group">
                  <label className="field-label" htmlFor="adm-boot-email">
                    E-mail do administrador
                  </label>
                  <input
                    id="adm-boot-email"
                    type="email"
                    className="field-input"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="admin@cabidebom.com.br"
                    required
                  />
                </div>
                <div className="field-row">
                  <div className="field-group">
                    <label className="field-label" htmlFor="adm-boot-pass">
                      Senha (mín. 10 caracteres)
                    </label>
                    <input
                      id="adm-boot-pass"
                      type="password"
                      className="field-input"
                      minLength={10}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="adm-boot-confirm">
                      Confirmar senha
                    </label>
                    <input
                      id="adm-boot-confirm"
                      type="password"
                      className="field-input"
                      minLength={10}
                      value={confirmPasswordInput}
                      onChange={(e) => setConfirmPasswordInput(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-full"
                  disabled={busy}
                >
                  {busy ? 'Configurando...' : 'Criar acesso de administrador'}
                </button>
              </form>
            ) : (
              <form className="checkout-form" onSubmit={handleAdminLogin}>
                {authRole === 'customer' && (
                  <div className="me-status-card" role="status">
                    <p className="me-helper">
                      Você está conectado como cliente. Entre com o e-mail e a
                      senha de administrador para liberar as abas{' '}
                      <strong>Clientes</strong> e{' '}
                      <strong>Melhor Envio e Etiquetas</strong>.
                    </p>
                  </div>
                )}
                <p className="settings-note">
                  Apenas o administrador autorizado pode acessar as abas
                  Clientes e Melhor Envio e Etiquetas (OAuth, remetente,
                  cotações e etiquetas).
                </p>
                <div className="field-group">
                  <label className="field-label" htmlFor="adm-email">
                    E-mail do administrador
                  </label>
                  <input
                    id="adm-email"
                    type="email"
                    className="field-input"
                    autoComplete="username"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="admin@cabidebom.com.br"
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="adm-pass">
                    Senha
                  </label>
                  <input
                    id="adm-pass"
                    type="password"
                    className="field-input"
                    autoComplete="current-password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-full"
                  disabled={busy}
                >
                  {busy ? 'Entrando...' : 'Entrar no painel'}
                </button>
              </form>
            )
          ) : (
            <>
              <div className="admin-tabs" role="tablist" aria-label="Seções administrativas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'summary'}
                  className={`admin-tab${activeTab === 'summary' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('summary')}
                >
                  Resumo
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'orders'}
                  className={`admin-tab${activeTab === 'orders' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('orders')}
                >
                  Pedidos
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'flashsale'}
                  className={`admin-tab${activeTab === 'flashsale' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('flashsale')}
                >
                  Oferta relâmpago
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'customers'}
                  className={`admin-tab${activeTab === 'customers' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('customers')}
                >
                  Clientes
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'melhorenvio'}
                  className={`admin-tab${activeTab === 'melhorenvio' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('melhorenvio')}
                >
                  Melhor Envio e Etiquetas
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'reviews'}
                  className={`admin-tab${activeTab === 'reviews' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('reviews')}
                >
                  Avaliações{pendingReviewsCount > 0 ? ` (${pendingReviewsCount})` : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'cancellations'}
                  className={`admin-tab${activeTab === 'cancellations' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('cancellations')}
                >
                  Cancelamentos{pendingCancelCount > 0 ? ` (${pendingCancelCount})` : ''}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost me-compact-btn admin-logout-btn"
                  onClick={handleLogoutClick}
                >
                  Sair
                </button>
              </div>

              {activeTab === 'summary' ? (
                <AdminSummaryTab authHeaders={authHeaders} />
              ) : activeTab === 'orders' ? (
                <AdminOrdersTab authHeaders={authHeaders} />
              ) : activeTab === 'flashsale' ? (
                <AdminFlashSaleTab
                  authHeaders={authHeaders}
                  onFlashSaleUpdated={onFlashSaleUpdated}
                  onCapybPromoUpdated={onCapybPromoUpdated}
                />
              ) : activeTab === 'melhorenvio' ? (
                <AdminMelhorEnvioTab
                  authHeaders={authHeaders}
                  onShippingPackagesUpdated={onShippingPackagesUpdated}
                />
              ) : activeTab === 'reviews' ? (
                <AdminReviewsTab
                  authHeaders={authHeaders}
                  onCountsChange={(counts: AdminReviewsCounts) =>
                    setPendingReviewsCount(counts.pending)
                  }
                  onPublicReviewsChanged={onPublicReviewsChanged}
                />
              ) : activeTab === 'cancellations' ? (
                <AdminCancellationsTab
                  authHeaders={authHeaders}
                  onPendingCountChange={(count) => setPendingCancelCount(count)}
                />
              ) : (
                <>
              <div className="admin-toolbar">
                <form
                  className="admin-search-form"
                  onSubmit={handleSearchSubmit}
                >
                  <input
                    type="search"
                    className="field-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar por nome, e-mail, telefone ou cidade..."
                    aria-label="Pesquisar clientes"
                  />
                  <button
                    type="submit"
                    className="btn btn-ghost me-compact-btn"
                    disabled={loadingCustomers}
                  >
                    Buscar
                  </button>
                </form>

                <div className="admin-toolbar-actions">
                  <button
                    type="button"
                    className="btn btn-primary me-compact-btn"
                    disabled={exportingCsv}
                    onClick={handleExportCsv}
                  >
                    {exportingCsv ? 'Exportando...' : 'Exportar CSV'}
                  </button>
                </div>
              </div>

              {selectedDetail ? (
                <div className="admin-detail-pane">
                  <div className="admin-detail-head">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setSelectedDetail(null);
                        setGeneratedResetCode('');
                      }}
                    >
                      ← Voltar para lista de clientes
                    </button>
                    <span className="me-helper">
                      Cadastrado em{' '}
                      {formatDateBR(selectedDetail.customer.createdAt)}
                    </span>
                  </div>

                  {loadingDetail ? (
                    <p className="me-helper">Carregando ficha...</p>
                  ) : (
                    <div className="admin-detail-grid">
                      <form
                        className="checkout-form me-section"
                        onSubmit={handleSaveCustomer}
                      >
                        <h3 className="me-section-title">Dados cadastrais</h3>
                        <div className="field-group">
                          <label className="field-label" htmlFor="adm-edit-name">
                            Nome completo
                          </label>
                          <input
                            id="adm-edit-name"
                            type="text"
                            className="field-input"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            required
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label" htmlFor="adm-edit-email">
                            E-mail
                          </label>
                          <input
                            id="adm-edit-email"
                            type="email"
                            className="field-input"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            required
                          />
                        </div>
                        <div className="field-row">
                          <div className="field-group">
                            <label className="field-label" htmlFor="adm-edit-phone">
                              Telefone
                            </label>
                            <input
                              id="adm-edit-phone"
                              type="tel"
                              className="field-input"
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              required
                            />
                          </div>
                          <div className="field-group">
                            <label className="field-label" htmlFor="adm-edit-cpf">
                              CPF
                            </label>
                            <input
                              id="adm-edit-cpf"
                              type="text"
                              className="field-input"
                              value={editCpf}
                              onChange={(e) => setEditCpf(e.target.value)}
                            />
                          </div>
                        </div>
                        <button
                          type="submit"
                          className="btn btn-primary btn-full"
                          disabled={busy}
                        >
                          {busy ? 'Salvando...' : 'Salvar alterações'}
                        </button>

                        <div className="admin-reset-box">
                          <span className="me-helper">
                            Suporte ao cliente: gere um código único de 30 min
                            para redefinir a senha via WhatsApp.
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-full"
                            disabled={busy}
                            onClick={handleGenerateResetCode}
                          >
                            Gerar código de redefinição
                          </button>
                          {generatedResetCode && (
                            <div className="me-callback-row">
                              <code className="me-code">
                                {generatedResetCode}
                              </code>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={handleCopyResetCode}
                              >
                                {copiedReset ? 'Copiado' : 'Copiar'}
                              </button>
                            </div>
                          )}
                        </div>
                      </form>

                      <div className="admin-side-col">
                        <div className="me-section">
                          <h3 className="me-section-title">
                            Endereços ({selectedDetail.addresses.length})
                          </h3>
                          {selectedDetail.addresses.length === 0 ? (
                            <p className="me-helper">Nenhum endereço salvo.</p>
                          ) : (
                            selectedDetail.addresses.map((addr) => (
                              <div key={addr.id} className="address-card">
                                <div className="address-card-title">
                                  <strong>{addr.label}</strong>
                                  {addr.isDefault && (
                                    <span className="status-tag is-ok">
                                      Padrão
                                    </span>
                                  )}
                                </div>
                                <p className="address-card-line">
                                  {addr.street}, {addr.number}
                                  {addr.complement
                                    ? ` · ${addr.complement}`
                                    : ''}
                                </p>
                                <p className="address-card-line">
                                  {addr.district} · {addr.city} - {addr.state} ·
                                  CEP {addr.cep}
                                </p>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="me-section">
                          <h3 className="me-section-title">
                            Histórico de pedidos ({selectedDetail.orders.length})
                          </h3>
                          {selectedDetail.orders.length === 0 ? (
                            <p className="me-helper">
                              Nenhum pedido vinculado a esta conta.
                            </p>
                          ) : (
                            <div className="orders-list">
                              {selectedDetail.orders.map((ord) => (
                                <div key={ord.code} className="order-card">
                                  <div className="order-card-head">
                                    <div>
                                      <div className="order-card-code">
                                        #{ord.code}
                                      </div>
                                      <div className="order-card-date">
                                        {formatDateBR(ord.createdAt)}
                                      </div>
                                    </div>
                                    <strong className="tabular">
                                      {formatBRL(ord.total)}
                                    </strong>
                                  </div>
                                  <ul className="order-card-items">
                                    {ord.items.map((it, idx) => (
                                      <li key={`${ord.code}-${idx}`}>
                                        {it.qty}x {it.productName} ({it.label})
                                      </li>
                                    ))}
                                  </ul>
                                  <span className="me-helper">
                                    Entrega:{' '}
                                    {ord.deliveryStatus === 'received'
                                      ? 'Recebido pelo cliente'
                                      : 'Pendente'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : loadingCustomers ? (
                <p className="me-helper">Carregando clientes cadastrados...</p>
              ) : customers.length === 0 ? (
                <div className="orders-empty">
                  <p className="orders-empty-title">Nenhum cliente encontrado</p>
                  <p className="orders-empty-sub">
                    {searchQuery.trim()
                      ? 'Tente outro termo na busca.'
                      : 'Os novos cadastros feitos na loja aparecerão aqui automaticamente.'}
                  </p>
                </div>
              ) : (
                <>
                  <p className="me-helper">
                    {customers.length}{' '}
                    {customers.length === 1
                      ? 'cliente cadastrado'
                      : 'clientes cadastrados'}
                  </p>
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Cliente</th>
                          <th>Contato</th>
                          <th>Cidade / UF</th>
                          <th>Pedidos</th>
                          <th>Total</th>
                          <th aria-label="Ações" />
                        </tr>
                      </thead>
                      <tbody>
                        {customers.map((c) => (
                          <tr key={c.id}>
                            <td>
                              <strong>{c.fullName}</strong>
                              <div className="me-helper">{c.email}</div>
                            </td>
                            <td className="tabular">{c.phone}</td>
                            <td>
                              {c.defaultAddress
                                ? `${c.defaultAddress.city} - ${c.defaultAddress.state}`
                                : '—'}
                            </td>
                            <td className="tabular">{c.orderCount}</td>
                            <td className="tabular">
                              {formatBRL(c.totalSpent)}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-ghost me-compact-btn"
                                onClick={() => handleOpenDetail(c.id)}
                              >
                                Ver / Editar
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
