import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sparkles,
  X,
  Send,
  Mic,
  MicOff,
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

function renderFormattedLine(line: string, keyPrefix: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-bold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    const codeParts = part.split(/(`[^`]+`)/g);
    return codeParts.map((cp, cIdx) => {
      if (cp.startsWith('`') && cp.endsWith('`') && cp.length > 2) {
        return (
          <code
            key={`${keyPrefix}-${idx}-${cIdx}`}
            className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 font-mono text-[11px]"
          >
            {cp.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={`${keyPrefix}-${idx}-${cIdx}`}>{cp}</React.Fragment>;
    });
  });
}

function renderMarkdown(text: string): React.ReactNode {
  const lines = String(text || '').split('\n');
  return (
    <div className="space-y-1.5 leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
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
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^[-•*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getProviderBadgeLabel(provider?: string | null): string {
  if (!provider) return 'LGPD Shield';
  if (provider === 'groq') return 'Groq • LGPD';
  if (provider === 'openrouter') return 'OpenRouter • LGPD';
  if (provider === 'gemini') return 'Gemini • LGPD';
  return `${provider} • LGPD`;
}

export const CondorAssistantWidget: React.FC<CondorAssistantWidgetProps> = ({
  activeTab,
  onNavigateTab,
  onOpenMural,
}) => {
  const { user, profile, currentCondominium, currentRole, isDemoSession, isMorador, isPorteiro } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [voiceAutoSpeak, setVoiceAutoSpeak] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const latestTranscriptRef = useRef<string>('');

  const storageKey = useMemo(() => {
    if (!user?.id || !currentCondominium?.id) return null;
    return `condor_ai_chat_${user.id}_${currentCondominium.id}`;
  }, [user?.id, currentCondominium?.id]);

  const personaTitle = useMemo(() => {
    if (isMorador) return 'Assistente do Morador';
    if (isPorteiro) return 'Copiloto da Portaria';
    if (currentRole === 'subsindico') return 'Copiloto do Sub-Síndico';
    return 'Copiloto da Síndica';
  }, [isMorador, isPorteiro, currentRole]);

  const quickPrompts = useMemo(() => {
    if (isMorador) {
      return [
        'Tenho alguma encomenda na portaria?',
        'Como estão meus boletos em aberto?',
        'Quais espaços estão livres e as taxas?',
        'Quais os últimos comunicados do mural?',
      ];
    }
    if (isPorteiro) {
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
  }, [isMorador, isPorteiro]);

  const supportsSpeechRecognition =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const supportsSpeechSynthesis =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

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
      // ignore storage errors
    }
    setMessages([]);
  }, [storageKey]);

  // Persiste histórico em sessionStorage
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
  }, [messages, isThinking, isOpen]);

  // Fecha com ESC e interrompe fala/microfone ao desmontar
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (supportsSpeechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
  }, [supportsSpeechSynthesis]);

  const speakMessage = useCallback(
    (msgId: string, rawText: string) => {
      if (!supportsSpeechSynthesis) return;
      if (speakingMessageId === msgId) {
        stopSpeaking();
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(stripMarkdownForSpeech(rawText));
      utterance.lang = 'pt-BR';
      utterance.rate = 1.06;
      const voices = window.speechSynthesis.getVoices();
      const ptVoice = voices.find((v) => v.lang.toLowerCase().startsWith('pt-br')) || voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
      if (ptVoice) utterance.voice = ptVoice;
      utterance.onend = () => setSpeakingMessageId(null);
      utterance.onerror = () => setSpeakingMessageId(null);
      setSpeakingMessageId(msgId);
      window.speechSynthesis.speak(utterance);
    },
    [supportsSpeechSynthesis, speakingMessageId, stopSpeaking]
  );

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText !== undefined ? overrideText : inputValue).trim();
      if (!text || isThinking || !currentCondominium?.id) return;

      stopSpeaking();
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
        content: res.error ? res.error : res.reply,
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
    [inputValue, isThinking, currentCondominium?.id, messages, activeTab, voiceAutoSpeak, speakMessage, stopSpeaking]
  );

  const toggleVoiceInput = () => {
    if (!supportsSpeechRecognition) return;
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    stopSpeaking();
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const recognition = new SpeechRec();
    recognition.lang = 'pt-BR';
    recognition.interimResults = true;
    recognition.continuous = false;
    latestTranscriptRef.current = '';

    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event: any) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i += 1) {
        combined += event.results[i][0].transcript;
      }
      latestTranscriptRef.current = combined.trim();
      setInputValue(combined);
    };
    recognition.onerror = () => {
      setIsListening(false);
    };
    recognition.onend = () => {
      setIsListening(false);
      const spoken = latestTranscriptRef.current.trim();
      latestTranscriptRef.current = '';
      if (spoken.length >= 2) {
        handleSend(spoken);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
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
          className="fixed inset-x-3 bottom-24 xl:inset-x-auto xl:bottom-6 xl:right-6 xl:w-[420px] max-h-[82vh] h-[600px] z-40 flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200"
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

            <div className="flex items-center gap-1 shrink-0">
              {supportsSpeechSynthesis && (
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
                      : 'text-emerald-100/70 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {voiceAutoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={handleClearChat}
                title="Limpar conversa"
                aria-label="Limpar conversa"
                className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-100/70 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  setIsOpen(false);
                }}
                aria-label="Fechar Condor AI"
                className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-100/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Conversation Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50/70 dark:bg-slate-950/40">
            {messages.length === 0 && (
              <div className="space-y-4 py-2">
                <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-2">
                  <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    Olá, {(profile?.full_name || 'você').split(' ')[0]}! Como posso ajudar agora?
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {isMorador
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
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs ${
                      isUser
                        ? 'bg-[#0B382A] text-white rounded-br-md shadow-xs'
                        : msg.isConfigNotice
                        ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-bl-md'
                        : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 rounded-bl-md shadow-xs'
                    }`}
                  >
                    {isUser ? <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p> : renderMarkdown(msg.content)}

                    {!isUser && supportsSpeechSynthesis && !msg.isConfigNotice && (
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
            {supportsSpeechRecognition && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={isThinking}
                title={isListening ? 'Parar gravação' : 'Falar com o Condor AI'}
                aria-label={isListening ? 'Parar gravação de voz' : 'Falar com o Condor AI'}
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
                  isListening
                    ? 'bg-rose-600 text-white animate-pulse shadow-md'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-600'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}

            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={isThinking}
              placeholder={isListening ? 'Ouvindo você...' : 'Pergunte ou peça algo ao Condor AI...'}
              className="flex-1 min-w-0 h-10 px-4 rounded-full bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none transition"
            />

            <button
              type="submit"
              disabled={isThinking || !inputValue.trim()}
              aria-label="Enviar mensagem"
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
