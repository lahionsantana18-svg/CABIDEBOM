import { useCallback, useEffect, useRef, useState } from 'react';

type VoicePhase =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'searching'
  | 'speaking'
  | 'error';

interface VoiceSource {
  url: string;
  title?: string;
}

interface VoiceHeroButtonProps {
  onClick: () => void;
}

interface VoiceAssistantModalProps {
  open: boolean;
  onClose: () => void;
}

const SUGGESTED_QUESTIONS = [
  'Qual a diferença entre veludo, madeira e plástico?',
  'Como organizar o guarda-roupa pequeno?',
  'Como tirar cheiro de mofo de casaco?',
  'Como funciona o frete para cada modelo?',
];

function float32ToBase64Pcm16(input: Float32Array): string {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(Math.floor(len / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
}

export function VoiceHeroButton({ onClick }: VoiceHeroButtonProps) {
  return (
    <button
      type="button"
      className="hero-voice-btn"
      onClick={onClick}
      aria-label="Abrir atendimento por voz e falar sua dúvida"
    >
      <span className="hero-voice-icon" aria-hidden="true">
        <span className="hero-voice-pulse" />
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M19 11v1a7 7 0 0 1-14 0v-1M12 19v3M8 22h8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="hero-voice-text">
        <strong>Tem dúvida? Pergunte por voz</strong>
        <small>Sobre a loja ou qualquer assunto — pesquisa ao vivo</small>
      </span>
      <span className="hero-voice-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}

export function VoiceAssistantModal({ open, onClose }: VoiceAssistantModalProps) {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [muted, setMuted] = useState(false);
  const [userTranscript, setUserTranscript] = useState('');
  const [aiTranscript, setAiTranscript] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sources, setSources] = useState<VoiceSource[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const mutedRef = useRef<boolean>(false);
  const speakingTimerRef = useRef<number | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const micLevelRef = useRef<number>(0);
  const aiLevelRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const sessionActiveRef = useRef<boolean>(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    aiLevelRef.current = 0;
  }, []);

  const teardown = useCallback(() => {
    sessionActiveRef.current = false;
    if (speakingTimerRef.current !== null) {
      window.clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    stopPlayback();

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    micLevelRef.current = 0;
    aiLevelRef.current = 0;
  }, [stopPlayback]);

  const scheduleAudioChunk = useCallback((base64Data: string) => {
    const outCtx = outputCtxRef.current;
    if (!outCtx) return;
    if (outCtx.state === 'suspended') {
      void outCtx.resume().catch(() => {});
    }

    const samples = base64Pcm16ToFloat32(base64Data);
    if (samples.length === 0) return;

    // Estimate RMS energy to drive living orb animation
    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 4) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length / 4));
    aiLevelRef.current = Math.min(1, rms * 3.8);

    const buffer = outCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = outCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(outCtx.destination);

    const startAt = Math.max(outCtx.currentTime, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        aiLevelRef.current = 0;
        if (sessionActiveRef.current) {
          setPhase('listening');
        }
      }
    };

    source.start(startAt);
    setPhase('speaking');
    if (speakingTimerRef.current !== null) {
      window.clearTimeout(speakingTimerRef.current);
    }
    const remainingMs = Math.max(
      250,
      (nextStartTimeRef.current - outCtx.currentTime) * 1000 + 180
    );
    speakingTimerRef.current = window.setTimeout(() => {
      if (sessionActiveRef.current && activeSourcesRef.current.size === 0) {
        setPhase('listening');
        aiLevelRef.current = 0;
      }
    }, remainingMs);
  }, []);

  const startSession = useCallback(async () => {
    teardown();
    setPhase('connecting');
    setMuted(false);
    mutedRef.current = false;
    setErrorMsg('');
    setUserTranscript('');
    setAiTranscript('');
    setSearchQuery('');
    setSources([]);
    sessionActiveRef.current = true;

    // 1. Open audio contexts synchronously inside user-initiated flow
    let outCtx: AudioContext;
    let inCtx: AudioContext;
    try {
      outCtx = new AudioContext({ sampleRate: 24000 });
      inCtx = new AudioContext({ sampleRate: 16000 });
      outputCtxRef.current = outCtx;
      inputCtxRef.current = inCtx;
      void outCtx.resume().catch(() => {});
      void inCtx.resume().catch(() => {});
    } catch {
      setPhase('error');
      setErrorMsg('Seu navegador não oferece suporte ao áudio em tempo real.');
      teardown();
      return;
    }

    // 2. Request microphone permission
    if (!navigator.mediaDevices?.getUserMedia) {
      setPhase('error');
      setErrorMsg(
        'Acesso ao microfone indisponível neste navegador. Use HTTPS ou clique em uma pergunta abaixo.'
      );
      teardown();
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      setPhase('error');
      setErrorMsg(
        'Permita o uso do microfone no navegador para conversar por voz com a loja.'
      );
      teardown();
      return;
    }

    if (!sessionActiveRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    micStreamRef.current = stream;

    // 3. Connect WebSocket bridge to server (/live)
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/live`);
    wsRef.current = ws;

    let gotServerError = false;

    ws.onmessage = (event) => {
      let msg: {
        type?: string;
        data?: string;
        text?: string;
        query?: string;
        sources?: VoiceSource[];
        message?: string;
      };
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      switch (msg.type) {
        case 'ready':
          setPhase('listening');
          break;
        case 'searching':
          setSearchQuery(msg.query || '');
          setPhase('searching');
          break;
        case 'sources':
          if (Array.isArray(msg.sources)) {
            setSources(
              msg.sources.filter(
                (s) =>
                  typeof s?.url === 'string' &&
                  (s.url.startsWith('https://') || s.url.startsWith('http://'))
              )
            );
          }
          break;
        case 'audio':
          if (msg.data) scheduleAudioChunk(msg.data);
          break;
        case 'inputTranscript':
          if (msg.text) {
            setUserTranscript((prev) => `${prev}${msg.text}`.slice(-220));
          }
          break;
        case 'outputTranscript':
          if (msg.text) {
            setAiTranscript((prev) => `${prev}${msg.text}`.slice(-320));
          }
          break;
        case 'interrupted':
          stopPlayback();
          setPhase('listening');
          break;
        case 'turnComplete':
          break;
        case 'error':
          gotServerError = true;
          setErrorMsg(
            msg.message || 'Não foi possível manter a conversa por voz.'
          );
          setPhase('error');
          teardown();
          break;
      }
    };

    ws.onerror = () => {
      if (!gotServerError && sessionActiveRef.current) {
        setErrorMsg(
          'Erro de conexão com o servidor de voz. Tente novamente em instantes.'
        );
        setPhase('error');
        teardown();
      }
    };

    ws.onclose = () => {
      if (!gotServerError && sessionActiveRef.current) {
        setErrorMsg('A conversa foi encerrada. Toque em Tentar novamente para continuar.');
        setPhase('error');
        teardown();
      }
    };

    // 4. Wire microphone capture -> 16kHz PCM -> WebSocket
    const source = inCtx.createMediaStreamSource(stream);
    const processor = inCtx.createScriptProcessor(4096, 1, 1);
    sourceRef.current = source;
    processorRef.current = processor;

    processor.onaudioprocess = (ev) => {
      if (!sessionActiveRef.current || mutedRef.current) {
        micLevelRef.current = 0;
        return;
      }
      const data = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 4) {
        sumSq += data[i] * data[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, data.length / 4));
      micLevelRef.current = Math.min(1, rms * 4.5);

      if (ws.readyState === WebSocket.OPEN) {
        const b64 = float32ToBase64Pcm16(data);
        ws.send(JSON.stringify({ audio: b64 }));
      }
    };

    source.connect(processor);
    processor.connect(inCtx.destination);

    // 5. Smooth orb reactivity animation loop
    const animateOrb = () => {
      if (!sessionActiveRef.current) return;
      const orb = orbRef.current;
      if (orb) {
        const level = Math.max(micLevelRef.current, aiLevelRef.current);
        const scale = 1 + level * 0.24;
        const glow = 0.28 + level * 0.52;
        orb.style.setProperty('--orb-scale', scale.toFixed(3));
        orb.style.setProperty('--orb-glow', glow.toFixed(3));
      }
      rafRef.current = requestAnimationFrame(animateOrb);
    };
    rafRef.current = requestAnimationFrame(animateOrb);
  }, [scheduleAudioChunk, stopPlayback, teardown]);

  useEffect(() => {
    if (open) {
      void startSession();
    } else {
      teardown();
      setPhase('idle');
    }
    return () => {
      teardown();
    };
  }, [open, startSession, teardown]);

  const sendQuickQuestion = (question: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setUserTranscript(question);
    setAiTranscript('');
    setSearchQuery('');
    setSources([]);
    ws.send(JSON.stringify({ text: question }));
  };

  if (!open) return null;

  const statusText =
    phase === 'connecting'
      ? 'Conectando atendimento por voz…'
      : phase === 'searching'
      ? searchQuery
        ? `Pesquisando: "${searchQuery}"`
        : 'Pesquisando na web…'
      : phase === 'speaking'
      ? 'Respondendo…'
      : phase === 'error'
      ? 'Atendimento indisponível'
      : muted
      ? 'Microfone silenciado'
      : 'Pode falar qualquer dúvida — estou ouvindo';

  return (
    <div
      className="voice-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-modal-title"
    >
      <div className="voice-sheet">
        <div className="voice-topbar">
          <div className="voice-brand-tag">
            <span
              className={`voice-live-dot${
                phase === 'listening' || phase === 'speaking' ? ' is-live' : ''
              }`}
              aria-hidden="true"
            />
            <span id="voice-modal-title">CABIDE BOM · Voz</span>
          </div>
          <button
            type="button"
            className="voice-close-top"
            onClick={onClose}
            aria-label="Fechar atendimento por voz"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6l12 12"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="voice-stage">
          <div
            ref={orbRef}
            className={`voice-orb is-${phase}${muted ? ' is-muted' : ''}`}
            aria-hidden="true"
          >
            <span className="voice-orb-ring ring-a" />
            <span className="voice-orb-ring ring-b" />
            <span className="voice-orb-core" />
          </div>

          <p className="voice-status" aria-live="polite">
            {statusText}
          </p>

          {phase === 'error' ? (
            <div className="voice-error-box" role="alert">
              <p>{errorMsg}</p>
              <button
                type="button"
                className="voice-retry-btn"
                onClick={() => void startSession()}
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <div className="voice-transcripts">
              {userTranscript && (
                <p className="voice-line is-user">
                  <span>Você:</span> {userTranscript}
                </p>
              )}
              {aiTranscript && (
                <p className="voice-line is-ai">{aiTranscript}</p>
              )}
              {sources.length > 0 && (
                <div className="voice-sources" aria-label="Fontes consultadas na web">
                  {sources.map((src) => {
                    let label = src.title;
                    if (!label) {
                      try {
                        label = new URL(src.url).hostname.replace(/^www\./, '');
                      } catch {
                        label = 'Fonte';
                      }
                    }
                    return (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="voice-source-link"
                      >
                        {label}
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {phase !== 'error' && (
            <div className="voice-prompts" aria-label="Sugestões de perguntas">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="voice-prompt-btn"
                  onClick={() => sendQuickQuestion(q)}
                  disabled={phase === 'connecting'}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="voice-controls">
          <button
            type="button"
            className={`voice-ctrl-btn${muted ? ' is-muted' : ''}`}
            onClick={() => setMuted((m) => !m)}
            disabled={phase === 'connecting' || phase === 'error'}
            aria-label={muted ? 'Ativar microfone' : 'Silenciar microfone'}
          >
            {muted ? (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="m3 3 18 18M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V6a3 3 0 0 0-5.94-.6M17 16.95A7 7 0 0 1 5 12v-1M19 11v1a7 7 0 0 1-.11 1.23M12 19v3M8 22h8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M19 11v1a7 7 0 0 1-14 0v-1M12 19v3M8 22h8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            <span>{muted ? 'Ativar' : 'Mudo'}</span>
          </button>

          <button
            type="button"
            className="voice-ctrl-btn is-end"
            onClick={onClose}
            aria-label="Encerrar conversa por voz"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6l12 12"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
            <span>Encerrar</span>
          </button>
        </div>
      </div>
    </div>
  );
}
