import { supabase } from '../lib/supabase';
import type { NavigationTab } from '../types/condominium';

export interface PendingAssistantAction {
  type: 'create_announcement' | 'create_maintenance_order';
  title: string;
  summary: string;
  payload: Record<string, any>;
}

export interface NavigationSuggestion {
  tab: NavigationTab | 'mural';
  label: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  provider?: string | null;
  model?: string | null;
  toolsUsed?: string[];
  pendingAction?: PendingAssistantAction;
  actionStatus?: 'idle' | 'executing' | 'done' | 'cancelled' | 'error';
  actionFeedback?: string;
  navigationSuggestion?: NavigationSuggestion;
  isConfigNotice?: boolean;
}

export interface AssistantResponse {
  configured: boolean;
  provider: string | null;
  model: string | null;
  reply: string;
  toolsUsed: string[];
  pendingAction?: PendingAssistantAction;
  navigationSuggestion?: NavigationSuggestion;
  error?: string;
}

function toFriendlyError(raw: unknown, fallback: string): string {
  const msg = String(raw || '').trim();
  if (!msg) return fallback;
  if (/non-2xx|FunctionsHttpError|FunctionsFetchError|FunctionsRelayError|Failed to send a request|Edge Function/i.test(msg)) {
    return fallback;
  }
  return msg;
}

export const aiAssistantService = {
  async sendMessage(params: {
    condominiumId: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    currentTab?: string;
  }): Promise<AssistantResponse> {
    const trimmed = params.messages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const { data, error } = await supabase.functions.invoke('condor-ai-assistant', {
      body: {
        mode: 'chat',
        condominium_id: params.condominiumId,
        current_tab: params.currentTab,
        messages: trimmed,
      },
    });

    if (error) {
      return {
        configured: true,
        provider: null,
        model: null,
        reply: '',
        toolsUsed: [],
        error: toFriendlyError(error.message, 'Não foi possível conectar ao Condor AI agora. Tente novamente em instantes.'),
      };
    }

    if (data?.error) {
      return {
        configured: Boolean(data?.configured ?? true),
        provider: data?.provider || null,
        model: data?.model || null,
        reply: '',
        toolsUsed: [],
        error: toFriendlyError(data.error, 'Não foi possível processar sua mensagem agora.'),
      };
    }

    return {
      configured: Boolean(data?.configured),
      provider: data?.provider || null,
      model: data?.model || null,
      reply: String(data?.reply || ''),
      toolsUsed: Array.isArray(data?.toolsUsed) ? data.toolsUsed : [],
      pendingAction: data?.pendingAction,
      navigationSuggestion: data?.navigationSuggestion,
    };
  },

  async confirmAction(params: {
    condominiumId: string;
    action: PendingAssistantAction;
  }): Promise<{ ok: boolean; message?: string; error?: string }> {
    const { data, error } = await supabase.functions.invoke('condor-ai-assistant', {
      body: {
        mode: 'confirm_action',
        condominium_id: params.condominiumId,
        action: params.action,
      },
    });

    if (error) {
      return { ok: false, error: toFriendlyError(error.message, 'Falha ao executar ação confirmada. Tente novamente.') };
    }
    if (data?.error || !data?.ok) {
      return { ok: false, error: toFriendlyError(data?.error, 'Não foi possível concluir a ação.') };
    }

    if (params.action.type === 'create_announcement') {
      window.dispatchEvent(new CustomEvent('condor:announcements-updated'));
    } else if (params.action.type === 'create_maintenance_order') {
      window.dispatchEvent(new CustomEvent('condor:maintenance-updated'));
    }

    return { ok: true, message: String(data?.message || 'Ação executada com sucesso!') };
  },

  async transcribeAudio(params: {
    condominiumId: string;
    audioBase64: string;
    mimeType: string;
  }): Promise<{ ok: boolean; text?: string; error?: string }> {
    const { data, error } = await supabase.functions.invoke('condor-ai-assistant', {
      body: {
        mode: 'transcribe',
        condominium_id: params.condominiumId,
        audio_base64: params.audioBase64,
        mime_type: params.mimeType,
      },
    });

    if (error) {
      return { ok: false, error: toFriendlyError(error.message, 'Falha ao enviar áudio para transcrição. Tente novamente ou digite.') };
    }
    if (!data?.ok) {
      return { ok: false, error: toFriendlyError(data?.error, 'Não foi possível transcrever o áudio.') };
    }

    return { ok: true, text: String(data?.text || '').trim() };
  },
};
