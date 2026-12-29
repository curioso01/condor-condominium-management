import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sparkles,
  X,
  Send,
  Mic,
  Volume2,
  VolumeX,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Loader2,
  Wrench,
  Megaphone,
  Square,
  SlidersHorizontal,
  Play,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { NavigationTab } from '../../types/condominium';
import {
  aiAssistantService,
  type AssistantMessage,
  type PendingAssistantAction,
} from '../../services/aiAssistantService';

export interface CondorAssistantWidgetProps {
  activeTab: NavigationTab;
  onNavigateTab: (tab: NavigationTab) => void;
  onOpenMural: () => void;
}

interface VoicePrefs {
  presetId: 'natural' | 'jarvis' | 'suave' | 'rapida' | 'custom';
  voiceURI: string; // '' = auto melhor pt-BR
  rate: number;
  pitch: number;
}

const VOICE_PREFS_KEY = 'condor_ai_voice_prefs';

const VOICE_PRESETS: Array<{
  id: 'natural' | 'jarvis' | 'suave' | 'rapida';
  label: string;
  rate: number;
  pitch: number;
}> = [
  { id: 'natural', label: 'Natural', rate: 1.02, pitch: 1.0 },
  { id: 'jarvis', label: 'JARVIS (Grave)', rate: 0.98, pitch: 0.8 },
  { id: 'suave', label: 'Suave', rate: 1.02, pitch: 1.15 },
  { id: 'rapida', label: 'Rápida', rate: 1.22, pitch: 1.0 },
];

const DEFAULT_VOICE_PREFS: VoicePrefs = {
  presetId: 'natural',
  voiceURI: '',
  rate: 1.02,
  pitch: 1.0,
};

function loadVoicePrefs(): VoicePrefs {
  try {
    const raw = localStorage.getItem(VOICE_PREFS_KEY);
    if (!raw) return DEFAULT_VOICE_PREFS;
    const parsed = JSON.parse(raw);
    return {
      presetId: parsed?.presetId || 'natural',
      voiceURI: typeof parsed?.voiceURI === 'string' ? parsed.voiceURI : '',
      rate: Math.min(1.4, Math.max(0.8, Number(parsed?.rate) || 1.02)),
      pitch: Math.min(1.3, Math.max(0.7, Number(parsed?.pitch) || 1.0)),
    };
  } catch {
    return DEFAULT_VOICE_PREFS;
  }
}

function sanitizeVisibleAssistantText(raw: string): string {
  let text = String(raw || '');

  // Remove blocos de código cercados por crases (fechados e não fechados)
  text = text.replace(/```[\s\S]*?```/g, '');
  text = text.replace(/```[a-zA-Z0-9_-]*[\s\S]*$/g, '');

  // Remove tags de tool-calling e tokens especiais
  text = text.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '');
  text = text.replace(/<function=[^>]*>[\s\S]*?<\/function>/gi, '');
  text = text.replace(/<\|[^|]+\|>/g, '');

  // Remove objetos JSON soltos (até 2 níveis de aninhamento)
  for (let i = 0; i < 2; i += 1) {
    text = text.replace(/\{[^{}]*"[^"]+"\s*:[^{}]*\}/g, '');
  }

  // Remove chamadas explícitas e nomes de ferramentas internas
  text = text.replace(
    /\b(?:suggest_navigation|draft_announcement|draft_maintenance_order|get_condominium_overview|get_units_status|get_financial_summary|get_my_invoices|get_my_packages|get_packages_summary|get_common_areas_and_availability|get_reservations_and_areas|get_maintenance_orders|get_recent_announcements)\s*\([^)]*\)/gi,
    ''
  );
  text = text.replace(
    /\b(?:suggest_navigation|draft_announcement|draft_maintenance_order|get_condominium_overview|get_units_status|get_financial_summary|get_my_invoices|get_my_packages|get_packages_summary|get_common_areas_and_availability|get_reservations_and_areas|get_maintenance_orders|get_recent_announcements)\b/gi,
    ''
  );

  // Remove botões fictícios entre colchetes em linha própria
  text = text.replace(
    /^\s*\[(?:Publicar comunicado|Publicar|Confirmar[^\]]*|Abrir [^\]]*|Enviar[^\]]*|Ver [^\]]*)\]\s*$/gim,
    ''
  );

  // Remove cabeçalhos órfãos antes de código/JSON removido
  text = text.replace(
    /(?:\n|^)\s*\*{0,2}(?:Sugestão|Atalho|Ação|JSON|Código)\*{0,2}\s*:\s*(?=\n*$)/gi,
    ''
  );
  text = text.replace(
    /^\s*\*{0,2}(?:Sugestão|Atalho|JSON|Código)\*{0,2}\s*:\s*$/gim,
    ''
  );

  // Remove crases soltas e códigos de rota cercados por crases
  text = text.replace(/^\s*`+\s*$/gm, '');
  text = text.replace(
    /`(?:overview|finance|units|concierge|reservations|maintenance|my_invoices|my_packages|mural)`/gi,
    ''
  );
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/`+/g, '');

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderFormattedLine(line: string, keyPrefix: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-bold text-slate-900 dark:text-white">
          {part.slice(2, -2).replace(/`/g, '')}
        </strong>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part.replace(/`/g, '')}</React.Fragment>;
  });
}

function renderMarkdown(text: string): React.ReactNode {
  const cleaned = sanitizeVisibleAssistantText(text);
  const lines = cleaned.split('\n');
  return (
    <div className="space-y-1.5 leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (/^[-_*]{3,}$/.test(trimmed)) {
          return <hr key={i} className="my-2 border-slate-200/80 dark:border-slate-700/70" />;
        }
        const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
          return (
            <h4
              key={i}
              className="text-xs font-extrabold text-slate-900 dark:text-white pt-1.5 pb-0.5 tracking-tight"
            >
              {renderFormattedLine(headingMatch[1], `h-${i}`)}
            </h4>
          );
        }
        const numberedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
        if (numberedMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-0.5">
              <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0 min-w-[16px]">
                {numberedMatch[1]}.
              </span>
              <div className="min-w-0 flex-1">
                {renderFormattedLine(numberedMatch[2], `n-${i}`)}
              </div>
            </div>
          );
        }
        if (/^[-•*]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <div className="min-w-0 flex-1">
                {renderFormattedLine(trimmed.replace(/^[-•*]\s+/, ''), `b-${i}`)}
              </div>
            </div>
          );
        }
        return <p key={i}>{renderFormattedLine(trimmed, `p-${i}`)}</p>;
      })}
    </div>
  );
}

function stripMarkdownForSpeech(text: string): string {
  return sanitizeVisibleAssistantText(text)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-_*]{3,}$/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^[-•*]\s+/gm, '')
    .replace(/[→•]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Quebra textos longos em blocos de até ~200 caracteres por pontuação para evitar
 * o bug do Chrome/Android que corta a leitura em voz alta após ~15 segundos.
 */
function splitSpeechChunks(cleanText: string, maxLen = 200): string[] {
  if (!cleanText) return [];
  const sentences = cleanText.match(/[^.!?;\n]+[.!?;]?/g) || [cleanText];
  const chunks: string[] = [];
  let buffer = '';

  for (const raw of sentences) {
    const part = raw.trim();
    if (!part) continue;
    if ((buffer + ' ' + part).trim().length <= maxLen) {
      buffer = (buffer + ' ' + part).trim();
    } else {
      if (buffer) chunks.push(buffer);
      if (part.length > maxLen) {
        const words = part.split(' ');
        let sub = '';
        for (const w of words) {
          if ((sub + ' ' + w).trim().length <= maxLen) {
            sub = (sub + ' ' + w).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        buffer = sub;
      } else {
        buffer = part;
      }
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}

function getProviderBadgeLabel(provider?: string | null): string {
  if (!provider) return 'LGPD Shield';
  if (provider === 'groq') return 'Groq • LGPD';
  if (provider === 'openrouter') return 'OpenRouter • LGPD';
  if (provider === 'gemini') return 'Gemini • LGPD';
  return `${provider} • LGPD`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c)) {
      return c;
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler áudio gravado.'));
    reader.readAsDataURL(blob);
  });
}

function formatSeconds(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const CondorAssistantWidget: React.FC<CondorAssistantWidgetProps> = ({
  activeTab,
  onNavigateTab,
  onOpenMural,
}) => {
  const { user, profile, currentCondominium, currentRole, isDemoSession } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioErrorNeedsReload, setAudioErrorNeedsReload] = useState(false);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);

  // Estado de gravação de áudio
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Estado de TTS e seletor de vozes
  const [voiceAutoSpeak, setVoiceAutoSpeak] = useState(false);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [voicePrefs, setVoicePrefs] = useState<VoicePrefs>(() => loadVoicePrefs());
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<any>(null);
  const latestTranscriptRef = useRef<string>('');
  const speechSessionRef = useRef<number>(0);

  const isMoradorRole = currentRole === 'morador';
  const isPorteiroRole = currentRole === 'porteiro';

  const storageKey = useMemo(() => {
    if (!user?.id || !currentCondominium?.id) return null;
    return `condor_ai_chat_v2_${user.id}_${currentCondominium.id}`;
  }, [user?.id, currentCondominium?.id]);

  // Limpa automaticamente históricos antigos (ex.: conversas anteriores com JSON vazado)
  useEffect(() => {
    try {
      for (const store of [window.sessionStorage, window.localStorage]) {
        const toRemove: string[] = [];
        for (let i = 0; i < store.length; i += 1) {
          const k = store.key(i);
          if (k && k.startsWith('condor_ai_chat_') && !k.startsWith('condor_ai_chat_v2_')) {
            toRemove.push(k);
          }
        }
        toRemove.forEach((k) => store.removeItem(k));
      }
    } catch {
      // ignore
    }
  }, []);

  // Persona explícita por currentRole (evita que isPorteiro=true para Admin/Síndico mostre "Portaria")
  const personaTitle = useMemo(() => {
    switch (currentRole) {
      case 'superadmin':
        return 'Copiloto do Administrador';
      case 'sindico':
        return 'Copiloto da Síndica';
      case 'subsindico':
        return 'Copiloto do Sub-Síndico';
      case 'porteiro':
        return 'Copiloto da Portaria';
      default:
        return 'Assistente do Morador';
    }
  }, [currentRole]);

  const quickPrompts = useMemo(() => {
    if (isMoradorRole) {
      return [
        'Tenho alguma encomenda na portaria?',
        'Como estão meus boletos em aberto?',
        'Quais espaços estão livres e as taxas?',
        'Quais os últimos comunicados do mural?',
      ];
    }
    if (isPorteiroRole) {
      return [
        'Quantas encomendas aguardam retirada?',
        'Quais reservas estão agendadas hoje?',
        'Há ordens de serviço abertas?',
        'Quais os últimos avisos do mural?',
      ];
    }
    return [
      'Me dê um resumo completo do condomínio agora',
      'Quais apartamentos estão vazios?',
      'Como está o financeiro e a inadimplência?',
      'Rascunhe um comunicado sobre economia de água',
    ];
  }, [isMoradorRole, isPorteiroRole]);

  const supportsMediaRecorder =
    typeof window !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const supportsSpeechRecognition =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const supportsSpeechSynthesis =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  // Carrega vozes PT-BR/PT disponíveis no dispositivo (com listeners + retries para Android/Chrome)
  useEffect(() => {
    if (!supportsSpeechSynthesis) return;

    const loadVoices = () => {
      const all = window.speechSynthesis.getVoices() || [];
      if (all.length === 0) return;
      const ptBR = all.filter((v) => v.lang.toLowerCase().startsWith('pt-br'));
      const ptOther = all.filter(
        (v) => v.lang.toLowerCase().startsWith('pt') && !v.lang.toLowerCase().startsWith('pt-br')
      );
      const merged = [...ptBR, ...ptOther];
      setAvailableVoices(merged.length > 0 ? merged : all.slice(0, 10));
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    const t1 = window.setTimeout(loadVoices, 300);
    const t2 = window.setTimeout(loadVoices, 1000);

    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [supportsSpeechSynthesis]);

  // Salva preferências de voz localmente
  useEffect(() => {
    try {
      localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(voicePrefs));
    } catch {
      // ignore
    }
  }, [voicePrefs]);

  // Carrega histórico da sessão ao trocar de condomínio/usuário
  useEffect(() => {
    if (!storageKey) {
      setMessages([]);
      return;
    }
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setMessages(parsed);
          return;
        }
      }
    } catch {
      // ignore
    }
    setMessages([]);
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-24)));
    } catch {
      // ignore
    }
  }, [storageKey, messages]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  }, [messages, isThinking, isTranscribing, isOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const stopRecordingCleanup = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setRecordingSeconds(0);
    setIsRecording(false);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
        stopRecordingCleanup();
        recognitionRef.current?.stop();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    };
  }, [stopRecordingCleanup]);

  const resolveSelectedVoice = useCallback((): SpeechSynthesisVoice | null => {
    if (!supportsSpeechSynthesis) return null;
    const all = window.speechSynthesis.getVoices() || [];
    if (all.length === 0) return null;

    if (voicePrefs.voiceURI) {
      const exact = all.find((v) => v.voiceURI === voicePrefs.voiceURI);
      if (exact) return exact;
    }

    const ptBR = all.filter((v) => v.lang.toLowerCase().startsWith('pt-br'));
    const preferredOrder = ['google', 'microsoft antonio', 'microsoft francisca', 'luciana', 'daniel', 'maria'];
    for (const kw of preferredOrder) {
      const hit = ptBR.find((v) => v.name.toLowerCase().includes(kw));
      if (hit) return hit;
    }
    if (ptBR.length > 0) return ptBR[0];
    return all.find((v) => v.lang.toLowerCase().startsWith('pt')) || null;
  }, [supportsSpeechSynthesis, voicePrefs.voiceURI]);

  const stopSpeaking = useCallback(() => {
    speechSessionRef.current += 1;
    if (supportsSpeechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setSpeakingMessageId(null);
  }, [supportsSpeechSynthesis]);

  const speakMessage = useCallback(
    (msgId: string, rawText: string) => {
      if (!supportsSpeechSynthesis) {
        setAudioError('Seu navegador não suporta leitura em voz alta.');
        return;
      }

      if (speakingMessageId === msgId) {
        stopSpeaking();
        return;
      }

      setAudioError(null);
      const mySession = speechSessionRef.current + 1;
      speechSessionRef.current = mySession;

      const cleanText = stripMarkdownForSpeech(rawText);
      const chunks = splitSpeechChunks(cleanText, 200);
      if (chunks.length === 0) return;

      const startPlayback = () => {
        if (speechSessionRef.current !== mySession) return;
        const selectedVoice = resolveSelectedVoice();
        setSpeakingMessageId(msgId);

        const playChunk = (index: number) => {
          if (speechSessionRef.current !== mySession) return;
          if (index >= chunks.length) {
            setSpeakingMessageId(null);
            return;
          }

          const utterance = new SpeechSynthesisUtterance(chunks[index]);
          utterance.lang = selectedVoice?.lang || 'pt-BR';
          utterance.rate = voicePrefs.rate;
          utterance.pitch = voicePrefs.pitch;
          if (selectedVoice) utterance.voice = selectedVoice;

          utterance.onend = () => {
            if (speechSessionRef.current !== mySession) return;
            playChunk(index + 1);
          };
          utterance.onerror = (ev) => {
            if (speechSessionRef.current !== mySession) return;
            if (ev.error !== 'interrupted' && ev.error !== 'canceled') {
              setAudioError('Não foi possível reproduzir o áudio neste navegador. Tente trocar a voz em Ajustes de Voz.');
            }
            setSpeakingMessageId(null);
          };

          try {
            window.speechSynthesis.resume();
            window.speechSynthesis.speak(utterance);
          } catch {
            setAudioError('Falha ao iniciar síntese de voz.');
            setSpeakingMessageId(null);
          }
        };

        playChunk(0);
      };

      // Corrige bug clássico do Chrome/Android onde cancel() mata a fala imediatamente seguinte
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
          window.setTimeout(startPlayback, 80);
        } else {
          window.speechSynthesis.resume();
          startPlayback();
        }
      } catch {
        startPlayback();
      }
    },
    [supportsSpeechSynthesis, speakingMessageId, stopSpeaking, resolveSelectedVoice, voicePrefs.rate, voicePrefs.pitch]
  );

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText !== undefined ? overrideText : inputValue).trim();
      if (!text || isThinking || !currentCondominium?.id) return;

      setAudioError(null);
      stopSpeaking();
      if (voiceAutoSpeak && supportsSpeechSynthesis) {
        try {
          window.speechSynthesis.resume();
        } catch {
          // ignore
        }
      }

      setInputValue('');

      const userMsg: AssistantMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setIsThinking(true);

      const res = await aiAssistantService.sendMessage({
        condominiumId: currentCondominium.id,
        currentTab: activeTab,
        messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
      });

      setIsThinking(false);
      if (res.provider) setActiveProvider(res.provider);

      const assistantMsg: AssistantMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.error
          ? res.error
          : sanitizeVisibleAssistantText(res.reply) ||
            (res.pendingAction
              ? 'Preparei a ação abaixo para você revisar e confirmar com 1 clique.'
              : res.navigationSuggestion
              ? 'Você pode acessar diretamente pelo atalho abaixo.'
              : 'Concluí sua solicitação. Como posso ajudar agora?'),
        createdAt: new Date().toISOString(),
        provider: res.provider,
        model: res.model,
        toolsUsed: res.toolsUsed,
        pendingAction: res.pendingAction,
        actionStatus: res.pendingAction ? 'idle' : undefined,
        navigationSuggestion: res.navigationSuggestion,
        isConfigNotice: !res.configured && !res.error,
      };

      setMessages((prev) => [...prev, assistantMsg]);

      if (voiceAutoSpeak && !res.error && res.configured && res.reply) {
        speakMessage(assistantMsg.id, res.reply);
      }
    },
    [inputValue, isThinking, currentCondominium?.id, messages, activeTab, voiceAutoSpeak, supportsSpeechSynthesis, speakMessage, stopSpeaking]
  );

  const handleTranscribeBlob = useCallback(
    async (blob: Blob, mimeType: string) => {
      if (!currentCondominium?.id) return;
      if (blob.size < 350) {
        setAudioErrorNeedsReload(false);
        setAudioError('Áudio muito curto. Segure um instante a mais e fale perto do microfone.');
        return;
      }

      setIsTranscribing(true);
      setAudioError(null);
      setAudioErrorNeedsReload(false);

      try {
        const base64 = await blobToBase64(blob);
        const res = await aiAssistantService.transcribeAudio({
          condominiumId: currentCondominium.id,
          audioBase64: base64,
          mimeType: mimeType || blob.type || 'audio/webm',
        });

        setIsTranscribing(false);
        if (!res.ok || !res.text) {
          setAudioError(res.error || 'Não consegui entender o áudio. Tente falar novamente ou digite.');
          return;
        }

        await handleSend(res.text);
      } catch (err: any) {
        setIsTranscribing(false);
        setAudioError(err?.message || 'Erro ao processar o áudio gravado.');
      }
    },
    [currentCondominium?.id, handleSend]
  );

  const stopVoiceRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopRecordingCleanup();
      }
      return;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    stopRecordingCleanup();
  }, [stopRecordingCleanup]);

  const startSpeechRecognitionFallback = useCallback(() => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setAudioErrorNeedsReload(false);
      setAudioError('Seu navegador não suporta gravação de áudio. Utilize o campo de texto.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'pt-BR';
    recognition.interimResults = true;
    recognition.continuous = false;
    latestTranscriptRef.current = '';

    recognition.onstart = () => setIsRecording(true);
    recognition.onresult = (event: any) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i += 1) {
        combined += event.results[i][0].transcript;
      }
      latestTranscriptRef.current = combined.trim();
      setInputValue(combined);
    };
    recognition.onerror = () => {
      setIsRecording(false);
      setAudioErrorNeedsReload(false);
      setAudioError('Reconhecimento de voz indisponível neste navegador. Digite sua mensagem.');
    };
    recognition.onend = () => {
      setIsRecording(false);
      const spoken = latestTranscriptRef.current.trim();
      latestTranscriptRef.current = '';
      if (spoken.length >= 2) {
        void handleSend(spoken);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setIsRecording(false);
      setAudioErrorNeedsReload(false);
      setAudioError('Não foi possível iniciar o microfone.');
    }
  }, [handleSend]);

  const toggleVoiceInput = async () => {
    if (isRecording) {
      stopVoiceRecording();
      return;
    }

    setAudioError(null);
    setAudioErrorNeedsReload(false);
    stopSpeaking();

    // Verifica se a aba atual ainda está com uma Permissions-Policy antiga em cache bloqueando microfone
    const docPolicy = (document as any).permissionsPolicy || (document as any).featurePolicy;
    if (docPolicy && typeof docPolicy.allowsFeature === 'function' && !docPolicy.allowsFeature('microphone')) {
      setAudioErrorNeedsReload(true);
      setAudioError(
        'Esta aba ainda está com uma versão antiga de segurança em cache. Clique em "Atualizar página" para liberar o microfone.'
      );
      return;
    }

    // 1. Método principal universal (Android, iOS Safari, Chrome, Edge, Firefox): MediaRecorder + Whisper
    if (supportsMediaRecorder) {
      let stream: MediaStream;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
        } catch (constraintErr: any) {
          if (constraintErr?.name === 'OverconstrainedError') {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          } else {
            throw constraintErr;
          }
        }
        mediaStreamRef.current = stream;
      } catch (err: any) {
        stopRecordingCleanup();
        const errName = String(err?.name || '');
        const errMsg = String(err?.message || '').toLowerCase();

        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          if (errMsg.includes('policy')) {
            setAudioErrorNeedsReload(true);
            setAudioError(
              'Esta aba ainda está com uma versão antiga de segurança em cache. Clique em "Atualizar página" para liberar o microfone.'
            );
            return;
          }

          let permState: string | null = null;
          try {
            const status = await navigator.permissions?.query?.({ name: 'microphone' as PermissionName });
            permState = status?.state || null;
          } catch {
            permState = null;
          }

          if (permState === 'granted') {
            setAudioErrorNeedsReload(true);
            setAudioError(
              'O microfone já está liberado no navegador, mas a sessão atual bloqueou a captura. Clique em "Atualizar página" ou verifique se o microfone está liberado nas configurações de privacidade do Windows/celular.'
            );
          } else {
            setAudioErrorNeedsReload(false);
            setAudioError(
              'Permissão do microfone bloqueada. Clique no ícone ao lado do endereço do site, ative o Microfone e recarregue a página.'
            );
          }
          return;
        }

        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setAudioErrorNeedsReload(false);
          setAudioError('Nenhum microfone foi encontrado neste dispositivo.');
          return;
        }

        if (errName === 'NotReadableError' || errName === 'TrackStartError') {
          setAudioErrorNeedsReload(false);
          setAudioError('O microfone está ocupado por outro aplicativo. Feche o outro app e tente novamente.');
          return;
        }

        if (errName === 'SecurityError') {
          setAudioErrorNeedsReload(false);
          setAudioError('O uso do microfone requer conexão segura (HTTPS).');
          return;
        }

        setAudioErrorNeedsReload(false);
        setAudioError('Não foi possível acessar o microfone neste dispositivo.');
        return;
      }

      try {
        const mimeType = pickSupportedAudioMime();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        audioChunksRef.current = [];
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: finalMime });
          audioChunksRef.current = [];
          stopRecordingCleanup();
          void handleTranscribeBlob(blob, finalMime);
        };

        recorder.onerror = () => {
          stopRecordingCleanup();
          setAudioErrorNeedsReload(false);
          setAudioError('Erro durante a gravação do microfone. Verifique as permissões do navegador.');
        };

        recorder.start(250);
        setIsRecording(true);
        setRecordingSeconds(0);

        let secs = 0;
        recordingTimerRef.current = window.setInterval(() => {
          secs += 1;
          setRecordingSeconds(secs);
          if (secs >= 45) {
            stopVoiceRecording();
          }
        }, 1000);
        return;
      } catch (recErr: any) {
        stopRecordingCleanup();
        if (recErr?.name === 'NotSupportedError' && supportsSpeechRecognition) {
          startSpeechRecognitionFallback();
          return;
        }
        setAudioErrorNeedsReload(false);
        setAudioError('Não foi possível iniciar a gravação neste navegador. Digite sua mensagem.');
        return;
      }
    }

    // 2. Fallback caso o navegador não possua MediaRecorder
    if (supportsSpeechRecognition) {
      startSpeechRecognitionFallback();
      return;
    }

    setAudioErrorNeedsReload(false);
    setAudioError('Seu navegador não suporta gravação de áudio. Utilize o campo de texto.');
  };

  const handleConfirmPendingAction = async (msgId: string, action: PendingAssistantAction) => {
    if (!currentCondominium?.id) return;
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, actionStatus: 'executing', actionFeedback: undefined } : m))
    );

    const res = await aiAssistantService.confirmAction({
      condominiumId: currentCondominium.id,
      action,
    });

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actionStatus: res.ok ? 'done' : 'error',
              actionFeedback: res.ok ? res.message : res.error,
            }
          : m
      )
    );
  };

  const handleCancelPendingAction = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, actionStatus: 'cancelled', actionFeedback: 'Ação cancelada pelo usuário.' }
          : m
      )
    );
  };

  const handleClearChat = () => {
    stopSpeaking();
    setAudioError(null);
    setAudioErrorNeedsReload(false);
    setMessages([]);
    if (storageKey) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
    }
  };

  const handleNavClick = (tab: NavigationTab | 'mural') => {
    if (tab === 'mural') {
      onOpenMural();
    } else {
      onNavigateTab(tab);
    }
  };

  if (isDemoSession || !currentCondominium?.id || !user?.id) {
    return null;
  }

  return (
    <>
      {/* Botão Flutuante Condor AI Orb */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Abrir assistente Condor AI"
          className="fixed bottom-24 xl:bottom-6 right-4 xl:right-6 z-40 group flex items-center gap-2.5 pl-3 pr-4 py-2.5 rounded-full bg-[#0B382A] hover:bg-[#0e4a38] text-white shadow-xl border border-[#00D285]/40 transition-all hover:scale-[1.03] active:scale-[0.98] cursor-pointer"
        >
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#00D285]/20 text-[#00D285]">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00D285] opacity-20" />
            <Sparkles className="w-4 h-4 relative" />
          </span>
          <span className="text-left leading-tight hidden sm:block">
            <span className="block text-xs font-extrabold tracking-tight text-white">Condor AI</span>
            <span className="block text-[10px] font-medium text-[#00D285]">Assistente ativo</span>
          </span>
        </button>
      )}

      {/* Painel Conversacional Condor AI */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Condor AI — Assistente Pessoal"
          className="fixed inset-x-3 bottom-24 xl:inset-x-auto xl:bottom-6 xl:right-6 xl:w-[420px] max-h-[82vh] h-[610px] z-40 flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200"
        >
          {/* Fixed Header */}
          <div className="px-4 py-3.5 bg-[#0B382A] text-white flex items-center justify-between gap-2 shrink-0 border-b border-emerald-900/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-[#00D285]/20 border border-[#00D285]/40 flex items-center justify-center text-[#00D285] shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-extrabold tracking-tight truncate">Condor AI</h2>
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-[#00D285]/15 text-[#00D285] border border-[#00D285]/30 inline-flex items-center gap-1 shrink-0">
                    <ShieldCheck className="w-2.5 h-2.5" />
                    {getProviderBadgeLabel(activeProvider)}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-100/80 truncate">
                  {personaTitle} • {currentCondominium.name}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {supportsSpeechSynthesis && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowVoiceSettings((v) => !v)}
                    title="Escolher voz do assistente"
                    aria-label="Escolher voz do assistente"
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                      showVoiceSettings
                        ? 'bg-[#00D285]/25 text-[#00D285]'
                        : 'text-emerald-100/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (voiceAutoSpeak) stopSpeaking();
                      setVoiceAutoSpeak((v) => !v);
                    }}
                    title={voiceAutoSpeak ? 'Desativar resposta por voz' : 'Ativar resposta por voz automática'}
                    aria-label={voiceAutoSpeak ? 'Desativar resposta por voz' : 'Ativar resposta por voz'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                      voiceAutoSpeak
                        ? 'bg-[#00D285]/25 text-[#00D285]'
                        : 'text-emerald-100/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {voiceAutoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleClearChat}
                title="Limpar conversa"
                aria-label="Limpar conversa"
                className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-100/75 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  stopVoiceRecording();
                  setIsOpen(false);
                }}
                aria-label="Fechar Condor AI"
                className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-100/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Painel Seletor de Vozes do Assistente */}
          {showVoiceSettings && supportsSpeechSynthesis && (
            <div className="px-4 py-3 bg-emerald-50/80 dark:bg-slate-800 border-b border-emerald-200/70 dark:border-slate-700 space-y-2.5 text-xs shrink-0 animate-fadeIn">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  Voz &amp; Tom do Condor AI
                </span>
                <button
                  type="button"
                  onClick={() =>
                    speakMessage(
                      'voice-test',
                      `Olá! Eu sou o Condor AI, seu assistente de gestão em ${currentCondominium.name}.`
                    )
                  }
                  className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  <span>Testar Voz</span>
                </button>
              </div>

              {/* Presets rápidos */}
              <div className="grid grid-cols-4 gap-1">
                {VOICE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setVoicePrefs((prev) => ({
                        ...prev,
                        presetId: p.id,
                        rate: p.rate,
                        pitch: p.pitch,
                      }))
                    }
                    className={`py-1.5 px-1.5 rounded-xl text-[10px] font-bold border transition cursor-pointer ${
                      voicePrefs.presetId === p.id
                        ? 'bg-[#0B382A] text-[#00D285] border-[#0B382A]'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Dropdown de vozes do dispositivo */}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                  Voz do Dispositivo ({availableVoices.length} encontrada{availableVoices.length === 1 ? '' : 's'})
                </label>
                <select
                  value={voicePrefs.voiceURI}
                  onChange={(e) => setVoicePrefs((prev) => ({ ...prev, voiceURI: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Automática (Melhor voz PT-BR)</option>
                  {availableVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>

              {/* Sliders finos */}
              <div className="grid grid-cols-2 gap-3 pt-0.5">
                <label className="block">
                  <span className="flex justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Velocidade</span>
                    <span className="tabular-nums font-bold">{voicePrefs.rate.toFixed(2)}x</span>
                  </span>
                  <input
                    type="range"
                    min="0.8"
                    max="1.4"
                    step="0.02"
                    value={voicePrefs.rate}
                    onChange={(e) =>
                      setVoicePrefs((prev) => ({
                        ...prev,
                        presetId: 'custom',
                        rate: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-600 cursor-pointer"
                  />
                </label>
                <label className="block">
                  <span className="flex justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Tom</span>
                    <span className="tabular-nums font-bold">{voicePrefs.pitch.toFixed(2)}</span>
                  </span>
                  <input
                    type="range"
                    min="0.7"
                    max="1.3"
                    step="0.02"
                    value={voicePrefs.pitch}
                    onChange={(e) =>
                      setVoicePrefs((prev) => ({
                        ...prev,
                        presetId: 'custom',
                        pitch: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-600 cursor-pointer"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Banner de erro de áudio/permissão */}
          {audioError && (
            <div
              role="alert"
              className="px-3.5 py-2 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-[11px] font-semibold flex items-center justify-between gap-2 shrink-0"
            >
              <span className="flex items-start gap-1.5 min-w-0 flex-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="leading-snug">{audioError}</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {audioErrorNeedsReload && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    Atualizar página
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAudioError(null);
                    setAudioErrorNeedsReload(false);
                  }}
                  className="text-rose-500 hover:text-rose-800 shrink-0 cursor-pointer"
                  aria-label="Fechar aviso de áudio"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Conversation Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50/70 dark:bg-slate-950/40">
            {messages.length === 0 && (
              <div className="space-y-4 py-2">
                <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-2">
                  <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    Olá, {(profile?.full_name || 'você').split(' ')[0]}! Como posso ajudar agora?
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {isMoradorRole
                      ? 'Consulto seus boletos, encomendas com PIN, horários livres dos espaços e comunicados em tempo real — com total isolamento da sua unidade.'
                      : 'Consulto dados vivos do condomínio (unidades ocupadas/vazias, financeiro, reservas, manutenção e portaria) e preparo comunicados ou OS para você confirmar com 1 clique.'}
                  </p>
                  <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-full">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    <span>Escudo LGPD ativo: CPF, e-mail e telefone são mascarados</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1">
                    Sugestões rápidas
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {quickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSend(prompt)}
                        className="text-left px-3.5 py-2.5 rounded-2xl bg-white dark:bg-slate-900 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 border border-slate-200/80 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span>{prompt}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1.5`}>
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs ${
                      isUser
                        ? 'bg-[#0B382A] text-white rounded-br-md shadow-xs'
                        : msg.isConfigNotice
                        ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-bl-md'
                        : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 rounded-bl-md shadow-xs'
                    }`}
                  >
                    {isUser ? <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p> : renderMarkdown(msg.content)}

                    {!isUser && !msg.isConfigNotice && (
                      <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1">
                          {(msg.toolsUsed || []).map((t) => (
                            <span
                              key={t}
                              className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                        {supportsSpeechSynthesis && (
                          <button
                            type="button"
                            onClick={() => speakMessage(msg.id, msg.content)}
                            className="text-[10px] font-semibold text-slate-400 hover:text-emerald-600 inline-flex items-center gap-1 cursor-pointer shrink-0"
                            title={speakingMessageId === msg.id ? 'Parar leitura' : 'Ouvir resposta'}
                          >
                            {speakingMessageId === msg.id ? (
                              <>
                                <Square className="w-3 h-3 fill-current text-emerald-600" />
                                <span className="text-emerald-600">Parar</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3 h-3" />
                                <span>Ouvir</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card de Ação Pendente (Confirmação em 1 clique) */}
                  {!isUser && msg.pendingAction && (
                    <div className="w-full max-w-[92%] p-3.5 rounded-2xl bg-white dark:bg-slate-900 border-2 border-emerald-500/40 dark:border-emerald-700/60 shadow-sm space-y-2.5 text-xs">
                      <div className="flex items-start gap-2">
                        <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center shrink-0">
                          {msg.pendingAction.type === 'create_announcement' ? (
                            <Megaphone className="w-4 h-4" />
                          ) : (
                            <Wrench className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 dark:text-slate-100">{msg.pendingAction.title}</p>
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {msg.pendingAction.summary}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-3">
                            {msg.pendingAction.payload.content || msg.pendingAction.payload.description}
                          </p>
                        </div>
                      </div>

                      {msg.actionStatus === 'done' && (
                        <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{msg.actionFeedback}</span>
                        </div>
                      )}
                      {msg.actionStatus === 'error' && (
                        <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{msg.actionFeedback}</span>
                        </div>
                      )}
                      {msg.actionStatus === 'cancelled' && (
                        <p className="text-[11px] text-slate-400 italic">{msg.actionFeedback}</p>
                      )}

                      {(msg.actionStatus === 'idle' || msg.actionStatus === 'executing') && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={msg.actionStatus === 'executing'}
                            onClick={() => handleCancelPendingAction(msg.id)}
                            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={msg.actionStatus === 'executing'}
                            onClick={() => handleConfirmPendingAction(msg.id, msg.pendingAction!)}
                            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {msg.actionStatus === 'executing' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>{msg.actionStatus === 'executing' ? 'Executando...' : 'Confirmar e Executar'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Atalho de Navegação */}
                  {!isUser && msg.navigationSuggestion && (
                    <button
                      type="button"
                      onClick={() => handleNavClick(msg.navigationSuggestion!.tab)}
                      className="px-3 py-1.5 rounded-full bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <span>{msg.navigationSuggestion.label}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {isTranscribing && (
              <div className="flex items-start gap-2">
                <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-2 shadow-xs">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Transcrevendo seu áudio (Whisper)...</span>
                </div>
              </div>
            )}

            {isThinking && (
              <div className="flex items-start gap-2">
                <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 inline-flex items-center gap-2 shadow-xs">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                  <span>Consultando dados reais do condomínio...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Fixed Footer Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 shrink-0"
          >
            <button
              type="button"
              onClick={toggleVoiceInput}
              disabled={isThinking || isTranscribing}
              title={isRecording ? 'Parar e enviar áudio' : 'Gravar áudio para o Condor AI'}
              aria-label={isRecording ? 'Parar e enviar áudio' : 'Gravar áudio para o Condor AI'}
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer disabled:opacity-50 ${
                isRecording
                  ? 'bg-rose-600 text-white animate-pulse shadow-md'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-600'
              }`}
            >
              {isRecording ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className="w-4 h-4" />}
            </button>

            {isRecording ? (
              <div className="flex-1 min-w-0 h-10 px-4 rounded-full bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-between text-xs font-bold text-rose-700 dark:text-rose-300">
                <span className="truncate flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping shrink-0" />
                  Gravando • toque para enviar
                </span>
                <span className="tabular-nums shrink-0 ml-2">{formatSeconds(recordingSeconds)}</span>
              </div>
            ) : (
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                disabled={isThinking || isTranscribing}
                placeholder={isTranscribing ? 'Transcrevendo áudio...' : 'Pergunte ou peça algo ao Condor AI...'}
                className="flex-1 min-w-0 h-10 px-4 rounded-full bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none transition"
              />
            )}

            <button
              type={isRecording ? 'button' : 'submit'}
              onClick={isRecording ? stopVoiceRecording : undefined}
              disabled={!isRecording && (isThinking || isTranscribing || !inputValue.trim())}
              aria-label={isRecording ? 'Enviar áudio gravado' : 'Enviar mensagem'}
              className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white flex items-center justify-center shrink-0 transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
