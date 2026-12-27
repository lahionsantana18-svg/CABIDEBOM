import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  BRAZIL_UFS,
  type CustomerAddress,
  type CustomerOrder,
  type CustomerUser,
} from '../types/auth';
import type { StoredOrderSummary } from '../types/reviews';

interface CustomerAccountModalProps {
  open: boolean;
  authToken: string;
  authRole: 'customer' | 'admin' | null;
  user: CustomerUser | null;
  addresses: CustomerAddress[];
  onClose: () => void;
  onAuthSuccess: (payload: {
    token: string;
    role: 'customer';
    user: CustomerUser;
    addresses: CustomerAddress[];
  }) => void;
  onUserUpdated: (user: CustomerUser) => void;
  onAddressesUpdated: (addresses: CustomerAddress[]) => void;
  onLogout: () => void;
  onTokenRotated?: (token: string) => void;
  initialResetToken?: string;
  onInitialResetTokenConsumed?: () => void;
  onOpenOrdersDrawer: (linkedOrders?: StoredOrderSummary[]) => void;
}

type GuestTab = 'login' | 'register' | 'recover';
type AccountTab = 'profile' | 'addresses' | 'orders';

interface AddressDraft {
  id: string | null;
  label: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  isDefault: boolean;
}

const EMPTY_ADDRESS_DRAFT: AddressDraft = {
  id: null,
  label: 'Principal',
  cep: '',
  street: '',
  number: '',
  complement: '',
  district: '',
  city: '',
  state: 'SP',
  isDefault: false,
};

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

const formatOrderStatus = (status?: string) => {
  switch (status) {
    case 'paid':
      return 'Pago';
    case 'shipped':
      return 'Enviado';
    case 'delivered':
      return 'Entregue';
    case 'cancelled':
      return 'Cancelado';
    default:
      return 'Aguardando pagamento';
  }
};

export default function CustomerAccountModal({
  open,
  authToken,
  authRole,
  user,
  addresses,
  onClose,
  onAuthSuccess,
  onUserUpdated,
  onAddressesUpdated,
  onLogout,
  onTokenRotated,
  initialResetToken,
  onInitialResetTokenConsumed,
  onOpenOrdersDrawer,
}: CustomerAccountModalProps) {
  const [guestTab, setGuestTab] = useState<GuestTab>('login');
  const [accountTab, setAccountTab] = useState<AccountTab>('profile');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regCpf, setRegCpf] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regLgpd, setRegLgpd] = useState(false);
  const [regAddr, setRegAddr] = useState<AddressDraft>({
    ...EMPTY_ADDRESS_DRAFT,
    isDefault: true,
  });

  // Password recovery
  const [recoverEmail, setRecoverEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [previewResetCode, setPreviewResetCode] = useState('');
  const [showResetStep, setShowResetStep] = useState(false);

  // Profile editing
  const [profName, setProfName] = useState('');
  const [profEmail, setProfEmail] = useState('');
  const [profPhone, setProfPhone] = useState('');
  const [profCpf, setProfCpf] = useState('');
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [deletePass, setDeletePass] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Address CRUD
  const [editingAddress, setEditingAddress] = useState<AddressDraft | null>(
    null
  );

  // Linked orders
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return headers;
  }, [authToken]);

  useEffect(() => {
    if (user) {
      setProfName(user.fullName);
      setProfEmail(user.email);
      setProfPhone(user.phone || user.phoneRaw);
      setProfCpf(user.cpf || '');
    }
  }, [user]);

  useEffect(() => {
    if (!open) {
      setErrorMsg('');
      setSuccessMsg('');
      setConfirmDeleteOpen(false);
      setDeletePass('');
    }
  }, [open]);

  useEffect(() => {
    if (open && initialResetToken) {
      setGuestTab('recover');
      setResetToken(initialResetToken);
      setShowResetStep(true);
      setSuccessMsg('Código carregado do e-mail. Defina sua nova senha abaixo.');
      onInitialResetTokenConsumed?.();
    }
  }, [open, initialResetToken, onInitialResetTokenConsumed]);

  const fetchCustomerOrders = useCallback(async () => {
    if (!user || authRole !== 'customer') return;
    setOrdersLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/customer/orders', {
        credentials: 'include',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.orders)) {
        setOrders(data.orders as CustomerOrder[]);
      }
    } catch {
      // Keep current list on transient error
    } finally {
      setOrdersLoading(false);
    }
  }, [authRole, authToken, user]);

  useEffect(() => {
    if (open && user && authRole === 'customer' && accountTab === 'orders') {
      void fetchCustomerOrders();
    }
  }, [open, user, authRole, accountTab, fetchCustomerOrders]);

  if (!open) return null;

  const isCustomerLoggedIn = Boolean(user && authRole === 'customer');

  const clearFeedback = () => {
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível entrar.');
        return;
      }
      setLoginPassword('');
      onAuthSuccess({
        token: data.token || '',
        role: 'customer',
        user: data.user as CustomerUser,
        addresses: Array.isArray(data.addresses)
          ? (data.addresses as CustomerAddress[])
          : [],
      });
      setAccountTab('profile');
      setSuccessMsg('Login realizado com sucesso.');
    } catch {
      setErrorMsg('Erro de conexão ao tentar entrar.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!regLgpd) {
      setErrorMsg(
        'Aceite a autorização de uso dos dados conforme a LGPD para criar sua conta.'
      );
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: regName.trim(),
          email: regEmail.trim(),
          phone: regPhone.trim(),
          cpf: regCpf.trim(),
          password: regPassword,
          lgpdConsent: regLgpd,
          address: {
            label: 'Principal',
            cep: regAddr.cep.trim(),
            street: regAddr.street.trim(),
            number: regAddr.number.trim(),
            complement: regAddr.complement.trim(),
            district: regAddr.district.trim(),
            city: regAddr.city.trim(),
            state: regAddr.state,
            isDefault: true,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível concluir o cadastro.');
        return;
      }
      setRegPassword('');
      onAuthSuccess({
        token: data.token || '',
        role: 'customer',
        user: data.user as CustomerUser,
        addresses: Array.isArray(data.addresses)
          ? (data.addresses as CustomerAddress[])
          : [],
      });
      setAccountTab('profile');
      setSuccessMsg('Conta criada com sucesso! Seus dados estão protegidos.');
    } catch {
      setErrorMsg('Erro de conexão ao cadastrar conta.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setPreviewResetCode('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: recoverEmail.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível iniciar a recuperação.');
        return;
      }
      setSuccessMsg(
        data?.message ||
          'Se o e-mail estiver cadastrado, um código de redefinição foi gerado (válido por 30 minutos).'
      );
      if (typeof data?.previewResetToken === 'string' && data.previewResetToken) {
        setPreviewResetCode(data.previewResetToken);
        setResetToken(data.previewResetToken);
      }
      setShowResetStep(true);
    } catch {
      setErrorMsg('Erro de conexão ao solicitar código.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: resetToken.trim(),
          newPassword: resetNewPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Código inválido ou expirado.');
        return;
      }
      setResetToken('');
      setResetNewPassword('');
      setPreviewResetCode('');
      setShowResetStep(false);
      setGuestTab('login');
      setSuccessMsg(
        data?.message || 'Senha atualizada! Faça login com sua nova senha.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao redefinir a senha.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateProfile = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch('/api/customer/profile', {
        method: 'PUT',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify({
          fullName: profName.trim(),
          email: profEmail.trim(),
          phone: profPhone.trim(),
          cpf: profCpf.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível salvar seus dados.');
        return;
      }
      if (data.user) {
        onUserUpdated(data.user as CustomerUser);
      }
      setSuccessMsg('Seus dados foram atualizados.');
    } catch {
      setErrorMsg('Erro de conexão ao salvar dados.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch('/api/customer/password', {
        method: 'PUT',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify({
          currentPassword: currPass,
          newPassword: newPass,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível alterar a senha.');
        return;
      }
      if (typeof data?.token === 'string' && data.token) {
        onTokenRotated?.(data.token);
      }
      setCurrPass('');
      setNewPass('');
      setSuccessMsg(
        'Senha alterada com sucesso. Suas outras sessões foram encerradas.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao alterar senha.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch('/api/customer/delete-account', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify({ password: deletePass }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível excluir a conta.');
        return;
      }
      setDeletePass('');
      setConfirmDeleteOpen(false);
      onLogout();
      setGuestTab('login');
      setSuccessMsg(
        'Sua conta foi encerrada e seus dados pessoais foram anonimizados conforme a LGPD.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao excluir conta.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAddress = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingAddress) return;
    clearFeedback();
    setBusy(true);
    try {
      const isEdit = Boolean(editingAddress.id);
      const url = isEdit
        ? `/api/customer/addresses/${encodeURIComponent(editingAddress.id!)}`
        : '/api/customer/addresses';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify({
          label: editingAddress.label.trim() || 'Endereço',
          cep: editingAddress.cep.trim(),
          street: editingAddress.street.trim(),
          number: editingAddress.number.trim(),
          complement: editingAddress.complement.trim(),
          district: editingAddress.district.trim(),
          city: editingAddress.city.trim(),
          state: editingAddress.state,
          isDefault: editingAddress.isDefault,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível salvar o endereço.');
        return;
      }
      if (Array.isArray(data.addresses)) {
        onAddressesUpdated(data.addresses as CustomerAddress[]);
      }
      setEditingAddress(null);
      setSuccessMsg('Endereço salvo com sucesso.');
    } catch {
      setErrorMsg('Erro de conexão ao salvar endereço.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefaultAddress = async (addr: CustomerAddress) => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch(
        `/api/customer/addresses/${encodeURIComponent(addr.id)}`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: authHeaders(),
          body: JSON.stringify({ ...addr, isDefault: true }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível definir como padrão.');
        return;
      }
      if (Array.isArray(data.addresses)) {
        onAddressesUpdated(data.addresses as CustomerAddress[]);
      }
      setSuccessMsg('Endereço padrão atualizado.');
    } catch {
      setErrorMsg('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAddress = async (id: string) => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch(
        `/api/customer/addresses/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível remover o endereço.');
        return;
      }
      if (Array.isArray(data.addresses)) {
        onAddressesUpdated(data.addresses as CustomerAddress[]);
      }
      setSuccessMsg('Endereço removido.');
    } catch {
      setErrorMsg('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogoutClick = async () => {
    clearFeedback();
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
      });
    } catch {
      // Clear local state regardless
    }
    setOrders([]);
    setEditingAddress(null);
    onLogout();
    setGuestTab('login');
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        className="settings-modal account-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-modal-title"
      >
        <div className="drawer-header">
          <div>
            <h2 id="account-modal-title" className="drawer-title">
              {isCustomerLoggedIn ? 'Minha conta' : 'Área do cliente'}
            </h2>
            <p className="me-subtitle">
              {isCustomerLoggedIn
                ? `Olá, ${user?.fullName.split(/\s+/)[0]} · ${user?.email}`
                : 'Entre ou cadastre-se para acompanhar seus pedidos com segurança.'}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar área do cliente"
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

        <div className="settings-body account-body">
          {!isCustomerLoggedIn ? (
            <>
              <div className="auth-tabs" role="tablist" aria-label="Acesso do cliente">
                <button
                  type="button"
                  role="tab"
                  aria-selected={guestTab === 'login'}
                  className={`auth-tab${guestTab === 'login' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setGuestTab('login');
                  }}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={guestTab === 'register'}
                  className={`auth-tab${guestTab === 'register' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setGuestTab('register');
                  }}
                >
                  Criar conta
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={guestTab === 'recover'}
                  className={`auth-tab${guestTab === 'recover' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setGuestTab('recover');
                  }}
                >
                  Recuperar senha
                </button>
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

              {guestTab === 'login' && (
                <form className="checkout-form" onSubmit={handleLogin}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="login-email">
                      E-mail
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      className="field-input"
                      autoComplete="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="seuemail@exemplo.com"
                      required
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="login-password">
                      Senha
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      className="field-input"
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Sua senha"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary btn-full"
                    disabled={busy}
                  >
                    {busy ? 'Entrando...' : 'Entrar na conta'}
                  </button>

                  <div className="auth-helper-row">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        clearFeedback();
                        setRecoverEmail(loginEmail);
                        setGuestTab('recover');
                      }}
                    >
                      Esqueci minha senha
                    </button>
                    <span className="me-helper">
                      Você também pode comprar sem cadastro na sacola.
                    </span>
                  </div>
                </form>
              )}

              {guestTab === 'register' && (
                <form className="checkout-form" onSubmit={handleRegister}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="reg-name">
                      Nome completo
                    </label>
                    <input
                      id="reg-name"
                      type="text"
                      className="field-input"
                      autoComplete="name"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Ex: Mariana Souza"
                      required
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-group">
                      <label className="field-label" htmlFor="reg-email">
                        E-mail
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        className="field-input"
                        autoComplete="email"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="voce@email.com"
                        required
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="reg-phone">
                        Telefone / WhatsApp
                      </label>
                      <input
                        id="reg-phone"
                        type="tel"
                        className="field-input"
                        autoComplete="tel"
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        placeholder="(11) 99999-0000"
                        required
                      />
                    </div>
                  </div>

                  <div className="field-row">
                    <div className="field-group">
                      <label className="field-label" htmlFor="reg-cpf">
                        CPF (opcional)
                      </label>
                      <input
                        id="reg-cpf"
                        type="text"
                        className="field-input"
                        value={regCpf}
                        onChange={(e) => setRegCpf(e.target.value)}
                        placeholder="000.000.000-00"
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="reg-password">
                        Senha (mín. 8 caracteres)
                      </label>
                      <input
                        id="reg-password"
                        type="password"
                        className="field-input"
                        autoComplete="new-password"
                        minLength={8}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Mínimo 8 caracteres"
                        required
                      />
                    </div>
                  </div>

                  <fieldset className="me-fieldset">
                    <legend className="me-legend">Endereço de entrega</legend>

                    <div className="field-row">
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-cep">
                          CEP
                        </label>
                        <input
                          id="reg-cep"
                          type="text"
                          className="field-input"
                          autoComplete="postal-code"
                          value={regAddr.cep}
                          onChange={(e) =>
                            setRegAddr((p) => ({ ...p, cep: e.target.value }))
                          }
                          placeholder="00000-000"
                          required
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-number">
                          Número
                        </label>
                        <input
                          id="reg-number"
                          type="text"
                          className="field-input"
                          value={regAddr.number}
                          onChange={(e) =>
                            setRegAddr((p) => ({ ...p, number: e.target.value }))
                          }
                          placeholder="Ex: 120"
                          required
                        />
                      </div>
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="reg-street">
                        Rua / Avenida
                      </label>
                      <input
                        id="reg-street"
                        type="text"
                        className="field-input"
                        autoComplete="street-address"
                        value={regAddr.street}
                        onChange={(e) =>
                          setRegAddr((p) => ({ ...p, street: e.target.value }))
                        }
                        placeholder="Nome da rua ou avenida"
                        required
                      />
                    </div>

                    <div className="field-row">
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-complement">
                          Complemento
                        </label>
                        <input
                          id="reg-complement"
                          type="text"
                          className="field-input"
                          value={regAddr.complement}
                          onChange={(e) =>
                            setRegAddr((p) => ({
                              ...p,
                              complement: e.target.value,
                            }))
                          }
                          placeholder="Apto, bloco (opcional)"
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-district">
                          Bairro
                        </label>
                        <input
                          id="reg-district"
                          type="text"
                          className="field-input"
                          value={regAddr.district}
                          onChange={(e) =>
                            setRegAddr((p) => ({
                              ...p,
                              district: e.target.value,
                            }))
                          }
                          placeholder="Bairro"
                          required
                        />
                      </div>
                    </div>

                    <div className="field-row">
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-city">
                          Cidade
                        </label>
                        <input
                          id="reg-city"
                          type="text"
                          className="field-input"
                          value={regAddr.city}
                          onChange={(e) =>
                            setRegAddr((p) => ({ ...p, city: e.target.value }))
                          }
                          placeholder="Ex: São Paulo"
                          required
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="reg-state">
                          Estado (UF)
                        </label>
                        <select
                          id="reg-state"
                          className="field-input"
                          value={regAddr.state}
                          onChange={(e) =>
                            setRegAddr((p) => ({ ...p, state: e.target.value }))
                          }
                          required
                        >
                          {BRAZIL_UFS.map((uf) => (
                            <option key={uf} value={uf}>
                              {uf}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </fieldset>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={regLgpd}
                      onChange={(e) => setRegLgpd(e.target.checked)}
                      required
                    />
                    <span>
                      Autorizo o armazenamento dos meus dados pela CABIDE BOM
                      exclusivamente para processar pedidos, entregas e emissão
                      fiscal, conforme a LGPD. Posso editar ou excluir minha
                      conta a qualquer momento.
                    </span>
                  </label>

                  <button
                    type="submit"
                    className="btn btn-primary btn-full"
                    disabled={busy}
                  >
                    {busy ? 'Criando conta...' : 'Criar minha conta'}
                  </button>
                </form>
              )}

              {guestTab === 'recover' && (
                <div className="checkout-form">
                  <form className="checkout-form" onSubmit={handleForgotPassword}>
                    <p className="settings-note">
                      Informe seu e-mail cadastrado para gerar um código de
                      redefinição válido por 30 minutos. Caso precise de suporte,
                      fale com a loja pelo WhatsApp.
                    </p>
                    <div className="field-group">
                      <label className="field-label" htmlFor="recover-email">
                        E-mail cadastrado
                      </label>
                      <input
                        id="recover-email"
                        type="email"
                        className="field-input"
                        value={recoverEmail}
                        onChange={(e) => setRecoverEmail(e.target.value)}
                        placeholder="seuemail@exemplo.com"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary btn-full"
                      disabled={busy}
                    >
                      {busy ? 'Solicitando...' : 'Solicitar código de recuperação'}
                    </button>
                  </form>

                  {previewResetCode && (
                    <div className="me-status-card">
                      <span className="me-helper">
                        Código de pré-visualização (ambiente de teste):
                      </span>
                      <code className="me-code">{previewResetCode}</code>
                    </div>
                  )}

                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setShowResetStep((v) => !v)}
                  >
                    {showResetStep
                      ? 'Ocultar formulário de redefinição'
                      : 'Já tenho um código de redefinição'}
                  </button>

                  {showResetStep && (
                    <form
                      className="checkout-form me-section"
                      onSubmit={handleResetPassword}
                    >
                      <div className="field-group">
                        <label className="field-label" htmlFor="reset-token">
                          Código de redefinição
                        </label>
                        <input
                          id="reset-token"
                          type="text"
                          className="field-input"
                          value={resetToken}
                          onChange={(e) => setResetToken(e.target.value)}
                          placeholder="Cole o código recebido"
                          required
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="reset-new-pass">
                          Nova senha (mín. 8 caracteres)
                        </label>
                        <input
                          id="reset-new-pass"
                          type="password"
                          className="field-input"
                          minLength={8}
                          value={resetNewPassword}
                          onChange={(e) => setResetNewPassword(e.target.value)}
                          placeholder="Nova senha"
                          required
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-primary btn-full"
                        disabled={busy}
                      >
                        {busy ? 'Atualizando...' : 'Definir nova senha'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="auth-tabs" role="tablist" aria-label="Seções da conta">
                <button
                  type="button"
                  role="tab"
                  aria-selected={accountTab === 'profile'}
                  className={`auth-tab${accountTab === 'profile' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setAccountTab('profile');
                  }}
                >
                  Meus dados
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={accountTab === 'addresses'}
                  className={`auth-tab${accountTab === 'addresses' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setAccountTab('addresses');
                  }}
                >
                  Endereços ({addresses.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={accountTab === 'orders'}
                  className={`auth-tab${accountTab === 'orders' ? ' is-active' : ''}`}
                  onClick={() => {
                    clearFeedback();
                    setAccountTab('orders');
                  }}
                >
                  Meus pedidos
                </button>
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

              {accountTab === 'profile' && (
                <div className="checkout-form">
                  <form className="checkout-form" onSubmit={handleUpdateProfile}>
                    <div className="field-group">
                      <label className="field-label" htmlFor="prof-name">
                        Nome completo
                      </label>
                      <input
                        id="prof-name"
                        type="text"
                        className="field-input"
                        value={profName}
                        onChange={(e) => setProfName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field-row">
                      <div className="field-group">
                        <label className="field-label" htmlFor="prof-email">
                          E-mail
                        </label>
                        <input
                          id="prof-email"
                          type="email"
                          className="field-input"
                          value={profEmail}
                          onChange={(e) => setProfEmail(e.target.value)}
                          required
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="prof-phone">
                          Telefone / WhatsApp
                        </label>
                        <input
                          id="prof-phone"
                          type="tel"
                          className="field-input"
                          value={profPhone}
                          onChange={(e) => setProfPhone(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="prof-cpf">
                        CPF (opcional)
                      </label>
                      <input
                        id="prof-cpf"
                        type="text"
                        className="field-input"
                        value={profCpf}
                        onChange={(e) => setProfCpf(e.target.value)}
                        placeholder="000.000.000-00"
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary btn-full"
                      disabled={busy}
                    >
                      {busy ? 'Salvando...' : 'Salvar alterações'}
                    </button>
                  </form>

                  <form
                    className="checkout-form me-section"
                    onSubmit={handleChangePassword}
                  >
                    <h3 className="me-section-title">Alterar senha</h3>
                    <div className="field-row">
                      <div className="field-group">
                        <label className="field-label" htmlFor="curr-pass">
                          Senha atual
                        </label>
                        <input
                          id="curr-pass"
                          type="password"
                          className="field-input"
                          value={currPass}
                          onChange={(e) => setCurrPass(e.target.value)}
                          required
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="new-pass">
                          Nova senha
                        </label>
                        <input
                          id="new-pass"
                          type="password"
                          className="field-input"
                          minLength={8}
                          value={newPass}
                          onChange={(e) => setNewPass(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="btn btn-ghost btn-full"
                      disabled={busy}
                    >
                      Atualizar senha
                    </button>
                  </form>

                  <div className="danger-zone">
                    <div className="danger-zone-head">
                      <div>
                        <strong>Privacidade (LGPD)</strong>
                        <p className="me-helper">
                          Consentimento registrado em{' '}
                          {formatDateBR(user?.lgpdConsentAt)}. Você pode excluir
                          sua conta e anonimizar seus dados pessoais.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost me-compact-btn"
                        onClick={() => setConfirmDeleteOpen((v) => !v)}
                      >
                        {confirmDeleteOpen ? 'Cancelar' : 'Excluir conta'}
                      </button>
                    </div>
                    {confirmDeleteOpen && (
                      <form
                        className="checkout-form"
                        onSubmit={handleDeleteAccount}
                      >
                        <div className="field-group">
                          <label className="field-label" htmlFor="del-pass">
                            Confirme sua senha atual
                          </label>
                          <input
                            id="del-pass"
                            type="password"
                            className="field-input"
                            value={deletePass}
                            onChange={(e) => setDeletePass(e.target.value)}
                            required
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-danger btn-full"
                          disabled={busy}
                        >
                          Confirmar exclusão definitiva
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              )}

              {accountTab === 'addresses' && (
                <div className="checkout-form">
                  {addresses.length === 0 && !editingAddress && (
                    <div className="orders-empty">
                      <p className="orders-empty-title">Nenhum endereço salvo</p>
                      <p className="orders-empty-sub">
                        Adicione seu endereço de entrega para agilizar suas
                        próximas compras.
                      </p>
                    </div>
                  )}

                  {addresses.map((addr) => (
                    <div key={addr.id} className="address-card">
                      <div className="address-card-head">
                        <div className="address-card-title">
                          <strong>{addr.label}</strong>
                          {addr.isDefault && (
                            <span className="status-tag is-ok">Padrão</span>
                          )}
                        </div>
                        <div className="address-card-actions">
                          {!addr.isDefault && (
                            <button
                              type="button"
                              className="link-btn"
                              disabled={busy}
                              onClick={() => handleSetDefaultAddress(addr)}
                            >
                              Tornar padrão
                            </button>
                          )}
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() =>
                              setEditingAddress({
                                id: addr.id,
                                label: addr.label,
                                cep: addr.cep,
                                street: addr.street,
                                number: addr.number,
                                complement: addr.complement || '',
                                district: addr.district,
                                city: addr.city,
                                state: addr.state,
                                isDefault: addr.isDefault,
                              })
                            }
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="link-btn is-danger"
                            disabled={busy}
                            onClick={() => handleDeleteAddress(addr.id)}
                          >
                            Excluir
                          </button>
                        </div>
                      </div>
                      <p className="address-card-line">
                        {addr.street}, {addr.number}
                        {addr.complement ? ` · ${addr.complement}` : ''}
                      </p>
                      <p className="address-card-line">
                        {addr.district} · {addr.city} - {addr.state} · CEP{' '}
                        {addr.cep}
                      </p>
                    </div>
                  ))}

                  {!editingAddress ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-full"
                      onClick={() =>
                        setEditingAddress({
                          ...EMPTY_ADDRESS_DRAFT,
                          isDefault: addresses.length === 0,
                        })
                      }
                    >
                      Adicionar novo endereço
                    </button>
                  ) : (
                    <form
                      className="checkout-form me-section"
                      onSubmit={handleSaveAddress}
                    >
                      <h3 className="me-section-title">
                        {editingAddress.id ? 'Editar endereço' : 'Novo endereço'}
                      </h3>
                      <div className="field-row">
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-label">
                            Identificação
                          </label>
                          <input
                            id="addr-label"
                            type="text"
                            className="field-input"
                            value={editingAddress.label}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, label: e.target.value } : p
                              )
                            }
                            placeholder="Casa, Trabalho..."
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-cep">
                            CEP
                          </label>
                          <input
                            id="addr-cep"
                            type="text"
                            className="field-input"
                            value={editingAddress.cep}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, cep: e.target.value } : p
                              )
                            }
                            placeholder="00000-000"
                            required
                          />
                        </div>
                      </div>
                      <div className="field-row">
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-street">
                            Rua / Avenida
                          </label>
                          <input
                            id="addr-street"
                            type="text"
                            className="field-input"
                            value={editingAddress.street}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, street: e.target.value } : p
                              )
                            }
                            required
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-number">
                            Número
                          </label>
                          <input
                            id="addr-number"
                            type="text"
                            className="field-input"
                            value={editingAddress.number}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, number: e.target.value } : p
                              )
                            }
                            required
                          />
                        </div>
                      </div>
                      <div className="field-row">
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-comp">
                            Complemento
                          </label>
                          <input
                            id="addr-comp"
                            type="text"
                            className="field-input"
                            value={editingAddress.complement}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, complement: e.target.value } : p
                              )
                            }
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-dist">
                            Bairro
                          </label>
                          <input
                            id="addr-dist"
                            type="text"
                            className="field-input"
                            value={editingAddress.district}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, district: e.target.value } : p
                              )
                            }
                            required
                          />
                        </div>
                      </div>
                      <div className="field-row">
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-city">
                            Cidade
                          </label>
                          <input
                            id="addr-city"
                            type="text"
                            className="field-input"
                            value={editingAddress.city}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, city: e.target.value } : p
                              )
                            }
                            required
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label" htmlFor="addr-state">
                            UF
                          </label>
                          <select
                            id="addr-state"
                            className="field-input"
                            value={editingAddress.state}
                            onChange={(e) =>
                              setEditingAddress((p) =>
                                p ? { ...p, state: e.target.value } : p
                              )
                            }
                          >
                            {BRAZIL_UFS.map((uf) => (
                              <option key={uf} value={uf}>
                                {uf}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={editingAddress.isDefault}
                          onChange={(e) =>
                            setEditingAddress((p) =>
                              p ? { ...p, isDefault: e.target.checked } : p
                            )
                          }
                        />
                        <span>Usar como endereço padrão nas compras</span>
                      </label>
                      <div className="review-form-actions">
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={busy}
                        >
                          {busy ? 'Salvando...' : 'Salvar endereço'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setEditingAddress(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {accountTab === 'orders' && (
                <div className="checkout-form">
                  {ordersLoading ? (
                    <p className="me-helper">Carregando seus pedidos...</p>
                  ) : orders.length === 0 ? (
                    <div className="orders-empty">
                      <p className="orders-empty-title">
                        Nenhum pedido vinculado ainda
                      </p>
                      <p className="orders-empty-sub">
                        Quando você finalizar uma compra estando logado, o
                        pedido e o histórico aparecem automaticamente aqui.
                      </p>
                    </div>
                  ) : (
                    <div className="orders-list">
                      {orders.map((ord) => (
                        <div key={ord.code} className="order-card">
                          <div className="order-card-head">
                            <div>
                              <div className="order-card-code">#{ord.code}</div>
                              <div className="order-card-date">
                                {formatDateBR(ord.createdAt)} · {ord.city}
                              </div>
                            </div>
                            <span
                              className={`order-status-label${
                                ord.deliveryStatus === 'received'
                                  ? ' is-received'
                                  : ''
                              }`}
                            >
                              {ord.deliveryStatus === 'received'
                                ? 'Entregue'
                                : formatOrderStatus(ord.status)}
                            </span>
                          </div>
                          <ul className="order-card-items">
                            {ord.items.map((it, idx) => (
                              <li key={`${ord.code}-${idx}`}>
                                {it.qty}x {it.productName} — {it.label} (
                                {formatBRL(it.price * it.qty)})
                              </li>
                            ))}
                          </ul>
                          <div className="drawer-summary-line">
                            <span>Total</span>
                            <strong className="tabular">
                              {formatBRL(ord.total)}
                            </strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost btn-full"
                    onClick={() => {
                      onClose();
                      onOpenOrdersDrawer(orders);
                    }}
                  >
                    Confirmar recebimento / Avaliar produtos
                  </button>
                </div>
              )}

              <div className="account-footer-bar">
                <button
                  type="button"
                  className="btn btn-ghost me-compact-btn"
                  onClick={handleLogoutClick}
                >
                  Sair da conta
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
