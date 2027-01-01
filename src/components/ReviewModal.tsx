import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import type { ReviewProductId } from '../types/reviews';

interface ReviewModalProps {
  open: boolean;
  authToken?: string;
  onClose: () => void;
}

const HANGER_CHOICES: Array<{
  id: ReviewProductId;
  label: string;
  image: string;
}> = [
  {
    id: 'veludo',
    label: 'Cabide de Veludo',
    image: '/assets/cabide/cabide-hero.png',
  },
  {
    id: 'madeira',
    label: 'Cabide de Madeira',
    image: '/assets/cabide/cabide-madeira.png',
  },
  {
    id: 'plastico',
    label: 'Cabide de Plástico Preto',
    image: '/assets/cabide/cabide-plastico.png',
  },
  {
    id: 'infantil',
    label: 'Cabides Infantis',
    image: '/assets/cabide/cabide-infantil-rosa.png',
  },
];

async function compressImageToDataUrl(file: File): Promise<string> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Envie uma foto em JPG, PNG ou WebP.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('A foto deve ter no máximo 10 MB.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Imagem inválida.'));
    el.src = rawDataUrl;
  });

  const maxDim = 960;
  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    if (width >= height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export default function ReviewModal({
  open,
  authToken = '',
  onClose,
}: ReviewModalProps) {
  const [selectedProduct, setSelectedProduct] = useState<ReviewProductId | null>(null);
  const [rating, setRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [websiteTrap, setWebsiteTrap] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const openedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    if (open) {
      openedAtRef.current = Date.now();
    } else {
      setSelectedProduct(null);
      setRating(0);
      setComment('');
      setPhotoDataUrl('');
      setPhotoError('');
      setWebsiteTrap('');
      setSubmitError('');
      setSubmitted(false);
    }
  }, [open]);

  if (!open) return null;

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError('');
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setPhotoDataUrl(dataUrl);
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Não foi possível carregar a foto.'
      );
    }
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (!selectedProduct) {
      setSubmitError('Selecione o cabide que você recebeu.');
      return;
    }
    if (rating < 1 || rating > 5) {
      setSubmitError('Escolha uma nota de 1 a 5 estrelas.');
      return;
    }

    setSubmitting(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/reviews', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          productId: selectedProduct,
          rating,
          comment: comment.trim(),
          photoDataUrl,
          website: websiteTrap,
          elapsedMs: Math.max(0, Date.now() - openedAtRef.current),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data?.error || 'Não foi possível enviar sua avaliação.');
        return;
      }
      setSubmitted(true);
    } catch {
      setSubmitError('Erro de conexão ao enviar sua avaliação.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        className="settings-modal review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-modal-title"
      >
        <div className="drawer-header">
          <h2 id="review-modal-title" className="drawer-title">
            {submitted ? 'Avaliação' : 'Avaliar produto'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar avaliação"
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

        <div className="settings-body">
          {submitted ? (
            <div className="review-thanks-only" role="status">
              <p className="review-thanks-text">Obrigado pela sua avaliação!</p>
            </div>
          ) : (
            <form className="review-simple-form" onSubmit={handleReviewSubmit}>
              {/* Invisible honeypot field to catch automated spam bots */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="rev-website">Website</label>
                <input
                  id="rev-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={websiteTrap}
                  onChange={(e) => setWebsiteTrap(e.target.value)}
                />
              </div>

              <div className="field-group">
                <span className="field-label">
                  Selecione o cabide que você recebeu
                </span>
                <div
                  className="review-hanger-grid"
                  role="radiogroup"
                  aria-label="Selecione o cabide que você recebeu"
                >
                  {HANGER_CHOICES.map((item) => {
                    const active = selectedProduct === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`review-hanger-card${
                          active ? ' is-selected' : ''
                        }`}
                        onClick={() => {
                          setSelectedProduct(item.id);
                          setSubmitError('');
                        }}
                      >
                        <img
                          src={item.image}
                          alt={item.label}
                          className="review-hanger-img"
                        />
                        <span className="review-hanger-name">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">Nota</span>
                <div
                  className="star-picker"
                  role="radiogroup"
                  aria-label="Nota de 1 a 5 estrelas"
                >
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={rating === value}
                      aria-label={`${value} ${value === 1 ? 'estrela' : 'estrelas'}`}
                      className={`star-picker-btn${
                        value <= rating ? ' is-filled' : ''
                      }`}
                      onClick={() => {
                        setRating(value);
                        setSubmitError('');
                      }}
                    >
                      <svg
                        width="28"
                        height="28"
                        viewBox="0 0 24 24"
                        fill={value <= rating ? 'currentColor' : 'none'}
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z" />
                      </svg>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="rev-simple-comment">
                  Mensagem (opcional)
                </label>
                <textarea
                  id="rev-simple-comment"
                  className="field-input review-textarea"
                  rows={3}
                  maxLength={600}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Escreva o que achou do produto..."
                />
              </div>

              <div className="field-group">
                <span className="field-label">Foto (opcional)</span>
                <label className="review-photo-picker">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="review-photo-input"
                    onChange={handlePhotoChange}
                  />
                  <span>{photoDataUrl ? 'Trocar foto' : 'Escolher foto'}</span>
                </label>
                {photoError && (
                  <p className="checkout-error" role="alert">
                    {photoError}
                  </p>
                )}
                {photoDataUrl && (
                  <div className="review-photo-preview-wrap">
                    <img
                      src={photoDataUrl}
                      alt="Pré-visualização da foto enviada"
                      className="review-photo-preview"
                    />
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setPhotoDataUrl('')}
                    >
                      Remover foto
                    </button>
                  </div>
                )}
              </div>

              {submitError && (
                <p className="checkout-error" role="alert">
                  {submitError}
                </p>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-full"
                disabled={submitting}
              >
                {submitting ? 'Enviando...' : 'Enviar avaliação'}
              </button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
