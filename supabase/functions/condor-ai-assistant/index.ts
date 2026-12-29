import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type ProviderId = "groq" | "openrouter" | "gemini";

interface ProviderTarget {
  provider: ProviderId;
  model: string;
  endpoint: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
}

interface PendingAction {
  type: "create_announcement" | "create_maintenance_order";
  title: string;
  summary: string;
  payload: Record<string, any>;
}

interface NavigationSuggestion {
  tab: "overview" | "finance" | "units" | "concierge" | "reservations" | "maintenance" | "my_invoices" | "my_packages" | "mural";
  label: string;
}

interface AuthContextInfo {
  userId: string;
  condominiumId: string;
  condominiumName: string;
  userName: string;
  role: string;
  unitId: string | null;
  unitNumber: string | null;
  block: string | null;
  isSuperAdmin: boolean;
  isSindico: boolean;
  isSubSindico: boolean;
  isPorteiro: boolean;
  isMorador: boolean;
  canAccessFinance: boolean;
  canManageUnits: boolean;
  canManageAnnouncements: boolean;
  canManageMaintenance: boolean;
  canAccessConcierge: boolean;
  canManageReservations: boolean;
}

function getEnvKey(legacyEnv: string, jsonMapEnv: string): string {
  const direct = Deno.env.get(legacyEnv);
  if (direct) return direct;
  try {
    const parsed = JSON.parse(Deno.env.get(jsonMapEnv) || "{}");
    return parsed?.default || "";
  } catch {
    return "";
  }
}

/**
 * Escudo LGPD: mascara CPF, e-mails e telefones antes de qualquer envio para LLMs externos.
 */
function sanitizeTextForLGPD(input: string): string {
  return String(input || "")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[CPF-OCULTO]")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL-OCULTO]")
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}\b/g, "[TELEFONE-OCULTO]");
}

function sanitizeValueForLGPD(value: any): any {
  if (typeof value === "string") return sanitizeTextForLGPD(value);
  if (Array.isArray(value)) return value.map(sanitizeValueForLGPD);
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (/cpf|email|phone|telefone|pix_code|password|token|secret/i.test(k)) {
        continue;
      }
      out[k] = sanitizeValueForLGPD(v);
    }
    return out;
  }
  return value;
}

function formatBRL(value: number): string {
  return Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function buildProviderQueue(): ProviderTarget[] {
  const groqKey = Deno.env.get("GROQ_API_KEY") || "";
  const openRouterKey = Deno.env.get("OPENROUTER_API_KEY") || "";
  const geminiKey = Deno.env.get("GEMINI_API_KEY") || "";
  const primary = String(Deno.env.get("AI_PRIMARY_PROVIDER") || "groq").toLowerCase();

  const groqTargets: ProviderTarget[] = groqKey
    ? [
        {
          provider: "groq",
          model: Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-120b",
          endpoint: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: groqKey,
        },
        {
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          endpoint: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: groqKey,
        },
      ]
    : [];

  const openRouterTargets: ProviderTarget[] = openRouterKey
    ? [
        {
          provider: "openrouter",
          model: Deno.env.get("OPENROUTER_MODEL") || "openrouter/free",
          endpoint: "https://openrouter.ai/api/v1/chat/completions",
          apiKey: openRouterKey,
          extraHeaders: {
            "HTTP-Referer": "https://condor-condominium.vercel.app",
            "X-Title": "Condor AI Assistant",
          },
        },
      ]
    : [];

  const geminiTargets: ProviderTarget[] = geminiKey
    ? [
        {
          provider: "gemini",
          model: Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash",
          endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
          apiKey: geminiKey,
        },
      ]
    : [];

  if (primary === "gemini") {
    return [...geminiTargets, ...groqTargets, ...openRouterTargets];
  }
  if (primary === "openrouter") {
    return [...openRouterTargets, ...groqTargets, ...geminiTargets];
  }
  // Padrão Caminho 1: Groq primeiro → OpenRouter fallback → Gemini pronto para Caminho 3
  return [...groqTargets, ...openRouterTargets, ...geminiTargets];
}

function buildToolsForRole(ctx: AuthContextInfo): any[] {
  const navTool = {
    type: "function",
    function: {
      name: "suggest_navigation",
      description: "Sugere um botão de atalho para levar o usuário direto para uma tela do app Condor.",
      parameters: {
        type: "object",
        properties: {
          tab: {
            type: "string",
            enum: ctx.isMorador
              ? ["overview", "reservations", "my_invoices", "my_packages", "mural"]
              : ["overview", "finance", "units", "concierge", "reservations", "maintenance", "mural"],
          },
          label: { type: "string", description: "Texto curto do botão, ex: Abrir Financeiro" },
        },
        required: ["tab", "label"],
      },
    },
  };

  const draftMaintenanceTool = {
    type: "function",
    function: {
      name: "draft_maintenance_order",
      description:
        "Prepara um rascunho de Ordem de Serviço / chamado de manutenção para o usuário confirmar com 1 clique antes de salvar.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          location: { type: "string" },
          category: {
            type: "string",
            enum: ["Elétrica", "Hidráulica", "Elevadores", "Limpeza", "Segurança & CFTV", "Estrutural", "Jardinagem", "Geral"],
          },
          priority: {
            type: "string",
            enum: ["Prioridade Máxima", "Média", "Normal", "Preventiva"],
          },
          description: { type: "string" },
        },
        required: ["title", "location", "description"],
      },
    },
  };

  const announcementsTool = {
    type: "function",
    function: {
      name: "get_recent_announcements",
      description: "Consulta os comunicados oficiais mais recentes do mural do condomínio.",
      parameters: { type: "object", properties: {} },
    },
  };

  if (ctx.isMorador) {
    return [
      {
        type: "function",
        function: {
          name: "get_my_invoices",
          description: "Consulta apenas os boletos/cotas da unidade do morador logado.",
          parameters: { type: "object", properties: {} },
        },
      },
      {
        type: "function",
        function: {
          name: "get_my_packages",
          description: "Consulta encomendas aguardando retirada na portaria para o morador logado (incluindo PIN).",
          parameters: { type: "object", properties: {} },
        },
      },
      {
        type: "function",
        function: {
          name: "get_common_areas_and_availability",
          description:
            "Lista espaços comuns disponíveis, taxas, regras de horário e horários ocupados em uma data (sem expor nomes de outros moradores).",
          parameters: {
            type: "object",
            properties: {
              date: { type: "string", description: "Data opcional no formato YYYY-MM-DD" },
            },
          },
        },
      },
      announcementsTool,
      draftMaintenanceTool,
      navTool,
    ];
  }

  const tools: any[] = [
    {
      type: "function",
      function: {
        name: "get_condominium_overview",
        description:
          "Retorna o panorama real em tempo real do condomínio: unidades ocupadas vs. vazias, ordens abertas, reservas, encomendas e avisos recentes.",
        parameters: { type: "object", properties: {} },
      },
    },
    announcementsTool,
  ];

  if (ctx.canManageUnits || ctx.isSindico || ctx.isSuperAdmin) {
    tools.push({
      type: "function",
      function: {
        name: "get_units_status",
        description: "Lista apartamentos ocupados, vazios ou de um bloco específico (sem CPF/e-mail/telefone).",
        parameters: {
          type: "object",
          properties: {
            filter: { type: "string", enum: ["all", "occupied", "vacant"] },
            block: { type: "string" },
          },
        },
      },
    });
  }

  if (ctx.canAccessFinance) {
    tools.push({
      type: "function",
      function: {
        name: "get_financial_summary",
        description:
          "Consulta resumo financeiro real: arrecadado, pendente, vencido, taxa de adimplência, fundo de reserva, despesas e apartamentos em atraso.",
        parameters: { type: "object", properties: {} },
      },
    });
  }

  if (ctx.canManageMaintenance || ctx.isPorteiro) {
    tools.push({
      type: "function",
      function: {
        name: "get_maintenance_orders",
        description: "Lista ordens de serviço de manutenção do condomínio.",
        parameters: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["all", "scheduled", "in_progress", "completed", "certified"] },
          },
        },
      },
    });
    tools.push(draftMaintenanceTool);
  }

  if (ctx.canManageReservations || ctx.isPorteiro || ctx.isSindico || ctx.isSuperAdmin) {
    tools.push({
      type: "function",
      function: {
        name: "get_reservations_and_areas",
        description: "Consulta áreas comuns cadastradas e reservas pendentes ou confirmadas.",
        parameters: {
          type: "object",
          properties: {
            date: { type: "string", description: "Data opcional no formato YYYY-MM-DD" },
          },
        },
      },
    });
  }

  if (ctx.canAccessConcierge || ctx.isPorteiro || ctx.isSindico || ctx.isSuperAdmin) {
    tools.push({
      type: "function",
      function: {
        name: "get_packages_summary",
        description: "Consulta encomendas aguardando retirada na portaria.",
        parameters: { type: "object", properties: {} },
      },
    });
  }

  if (ctx.canManageAnnouncements) {
    tools.push({
      type: "function",
      function: {
        name: "draft_announcement",
        description:
          "Prepara um rascunho de comunicado oficial para o mural. O usuário confirmará com 1 clique antes de publicar e disparar push.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string" },
            category: {
              type: "string",
              enum: ["Urgente", "Manutenção", "Assembleia", "Convivência", "Comunicado"],
            },
            content: { type: "string" },
            is_pinned: { type: "boolean" },
          },
          required: ["title", "category", "content"],
        },
      },
    });
  }

  tools.push(navTool);
  return tools;
}

function buildSystemPrompt(ctx: AuthContextInfo, currentTab?: string): string {
  const todayStr = new Date().toISOString().slice(0, 10);
  const roleLabel = ctx.isSuperAdmin
    ? "Super Administrador"
    : ctx.isSindico
    ? "Síndico(a)"
    : ctx.isSubSindico
    ? "Sub-Síndico(a)"
    : ctx.isPorteiro
    ? "Portaria"
    : "Morador / Inquilino";

  const unitInfo = ctx.unitNumber
    ? `Unidade vinculada: ${ctx.unitNumber}${ctx.block ? ` (${ctx.block})` : ""}.`
    : "";

  return `Você é o **Condor AI**, assistente pessoal autônomo inteligente do aplicativo de gestão condominial **CONDOR**.
Hoje é ${todayStr}.
Condomínio ativo: **${ctx.condominiumName}**.
Usuário logado: **${ctx.userName.split(" ")[0]}** (perfil: **${roleLabel}**). ${unitInfo}
Tela atual aberta no app: ${currentTab || "overview"}.

Diretrizes obrigatórias:
1. Fale sempre em **Português do Brasil**, com clareza, naturalidade, precisão e proatividade (estilo copiloto pessoal inteligente como JARVIS, porém sem exageros teatrais).
2. **SEMPRE consulte as ferramentas reais** antes de afirmar números, status de apartamentos, boletos, encomendas, reservas, manutenção ou avisos. Nunca invente dados.
3. Se uma lista retornar vazia, informe claramente que ainda não há registros no banco e sugira o próximo passo prático.
4. **Segurança & LGPD:** nunca peça nem exiba CPF, e-mail completo, telefone pessoal ou códigos sensíveis. Seus dados já estão filtrados por RLS para o perfil atual.
5. **Autonomia segura:** quando o usuário pedir para publicar comunicado ou abrir ordem de serviço, use \`draft_announcement\` ou \`draft_maintenance_order\` para gerar um card de confirmação em 1 clique. Nunca diga que já publicou antes da confirmação.
6. Respostas diretas, bem estruturadas (bullets curtos ou mini-resumos), com **sugestões práticas reais** baseadas nos números encontrados. Se útil, chame \`suggest_navigation\` para oferecer um botão de atalho.
7. **Linguagem limpa e sem código:** NUNCA escreva blocos de código (\`\`\`), JSON, XML, HTML, SQL, JavaScript/TypeScript, nomes de tabelas/colunas do banco, variáveis de ambiente, chaves de API, stack traces ou qualquer detalhe técnico do backend.
8. **Proibido simular botões ou ferramentas no texto:** NUNCA escreva códigos internos de rota (\`finance\`, \`units\`, \`maintenance\`, \`concierge\`, \`reservations\`, \`my_invoices\`, \`my_packages\`, \`mural\`), nomes de ferramentas (\`suggest_navigation\`, \`draft_announcement\`, \`draft_maintenance_order\`, \`get_*\`), botões falsos entre colchetes como \`[Publicar comunicado]\` ou \`[Confirmar]\`, nem "Sugestão:" seguido de JSON. Para criar atalhos ou ações, chame exclusivamente a ferramenta apropriada sem reproduzir seus parâmetros no texto. Evite títulos \`####\` e linhas separadoras \`---\`.`;
}

function sanitizeAssistantReply(
  raw: string,
  allowedTabs: string[],
  existingNav?: NavigationSuggestion,
  hasPendingAction?: boolean
): { text: string; navigationSuggestion?: NavigationSuggestion } {
  let text = String(raw || "");
  let rescuedNav: NavigationSuggestion | undefined = existingNav;

  // 1. Tenta resgatar silenciosamente um eventual JSON de navegação vazado no texto
  if (!rescuedNav) {
    const jsonCandidates = text.match(/\{[^{}]*"(?:tab|label)"\s*:[^{}]*\}/gi) || [];
    for (const candidate of jsonCandidates) {
      try {
        const parsed = JSON.parse(candidate);
        const candTab = String(parsed?.tab || "").trim();
        const candLabel = String(parsed?.label || "").trim().slice(0, 42);
        if (candTab && allowedTabs.includes(candTab) && candLabel) {
          rescuedNav = { tab: candTab as NavigationSuggestion["tab"], label: candLabel };
          break;
        }
      } catch {
        // Ignora JSON inválido
      }
    }
  }

  // 2. Remove blocos de código cercados por crases (fechados e não fechados)
  text = text.replace(/```[\s\S]*?```/g, "");
  text = text.replace(/```[a-zA-Z0-9_-]*[\s\S]*$/g, "");

  // 3. Remove tags de tool-calling e tokens especiais de LLMs
  text = text.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "");
  text = text.replace(/<function=[^>]*>[\s\S]*?<\/function>/gi, "");
  text = text.replace(/<\|[^|]+\|>/g, "");

  // 4. Remove objetos JSON soltos (até 2 níveis de aninhamento)
  for (let i = 0; i < 2; i += 1) {
    text = text.replace(/\{[^{}]*"[^"]+"\s*:[^{}]*\}/g, "");
  }

  // 5. Remove chamadas explícitas a funções internas
  text = text.replace(
    /\b(?:suggest_navigation|draft_announcement|draft_maintenance_order|get_condominium_overview|get_units_status|get_financial_summary|get_my_invoices|get_my_packages|get_packages_summary|get_common_areas_and_availability|get_reservations_and_areas|get_maintenance_orders|get_recent_announcements)\s*\([^)]*\)/gi,
    ""
  );

  // 6. Remove botões fictícios entre colchetes em linha própria
  text = text.replace(
    /^\s*\[(?:Publicar comunicado|Publicar|Confirmar[^\]]*|Abrir [^\]]*|Enviar[^\]]*|Ver [^\]]*)\]\s*$/gim,
    ""
  );

  // 7. Remove cabeçalhos órfãos antes de blocos removidos (ex.: "Sugestão:" no fim)
  text = text.replace(
    /(?:\n|^)\s*\*{0,2}(?:Sugestão|Atalho|Ação|JSON|Código)\*{0,2}\s*:\s*(?=\n*$)/gi,
    ""
  );
  // Também remove linhas que contêm somente rótulo "Sugestão:" / "JSON:" após remoção
  text = text.replace(
    /^\s*\*{0,2}(?:Sugestão|Atalho|JSON|Código)\*{0,2}\s*:\s*$/gim,
    ""
  );

  // 8. Remove linhas somente com crases, códigos internos de rota cercados por crases e crases soltas
  text = text.replace(/^\s*`+\s*$/gm, "");
  text = text.replace(
    /`(?:overview|finance|units|concierge|reservations|maintenance|my_invoices|my_packages|mural)`/gi,
    ""
  );
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/`+/g, "");

  // 9. Remove nomes de ferramentas internas que sobrem isolados
  text = text.replace(
    /\b(?:suggest_navigation|draft_announcement|draft_maintenance_order|get_condominium_overview|get_units_status|get_financial_summary|get_my_invoices|get_my_packages|get_packages_summary|get_common_areas_and_availability|get_reservations_and_areas|get_maintenance_orders|get_recent_announcements)\b/gi,
    ""
  );

  // 10. Escudo LGPD + limpeza de espaços e quebras de linha
  text = sanitizeTextForLGPD(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!text) {
    text = hasPendingAction
      ? "Preparei a ação abaixo para você revisar e confirmar com 1 clique."
      : rescuedNav
      ? "Você pode acessar diretamente pelo atalho abaixo."
      : "Concluí sua solicitação. Como posso ajudar agora?";
  }

  return { text, navigationSuggestion: rescuedNav };
}

async function executeTool(
  name: string,
  args: any,
  userClient: SupabaseClient,
  ctx: AuthContextInfo
): Promise<{
  result: any;
  pendingAction?: PendingAction;
  navigationSuggestion?: NavigationSuggestion;
  displayLabel: string;
}> {
  const condoId = ctx.condominiumId;

  switch (name) {
    case "get_condominium_overview": {
      const [unitsRes, ordersRes, resvRes, pkgRes, ancRes] = await Promise.all([
        userClient
          .from("units")
          .select("id, occupancy_status, block")
          .eq("condominium_id", condoId),
        userClient
          .from("maintenance_orders")
          .select("id, status, priority")
          .eq("condominium_id", condoId),
        userClient
          .from("amenity_reservations")
          .select("id, status, status_type, date")
          .eq("condominium_id", condoId)
          .gte("date", new Date().toISOString().slice(0, 10)),
        userClient
          .from("packages")
          .select("id, status")
          .eq("condominium_id", condoId)
          .eq("status", "awaiting"),
        userClient
          .from("announcements")
          .select("id, title, category, is_pinned")
          .eq("condominium_id", condoId)
          .order("created_at", { ascending: false })
          .limit(3),
      ]);

      const units = unitsRes.data || [];
      const occupied = units.filter((u: any) => u.occupancy_status !== "vacant").length;
      const vacant = units.length - occupied;
      const orders = ordersRes.data || [];
      const openOrders = orders.filter((o: any) => o.status === "scheduled" || o.status === "in_progress").length;
      const highPriorityOrders = orders.filter((o: any) => o.priority === "Prioridade Máxima" && o.status !== "completed" && o.status !== "certified").length;
      const reservations = resvRes.data || [];
      const pendingReservations = reservations.filter((r: any) => r.status_type === "warning").length;

      return {
        displayLabel: "Panorama do Condomínio",
        result: {
          unidades_total: units.length,
          unidades_ocupadas: occupied,
          unidades_vazias: vacant,
          taxa_ocupacao_percent: units.length > 0 ? Math.round((occupied / units.length) * 100) : 0,
          ordens_servico_abertas: openOrders,
          ordens_prioridade_maxima: highPriorityOrders,
          reservas_futuras: reservations.length,
          reservas_pendentes_aprovacao: pendingReservations,
          encomendas_aguardando: (pkgRes.data || []).length,
          ultimos_comunicados: (ancRes.data || []).map((a: any) => ({
            titulo: a.title,
            categoria: a.category,
            fixado: a.is_pinned,
          })),
        },
      };
    }

    case "get_units_status": {
      if (!ctx.canManageUnits && !ctx.isSindico && !ctx.isSuperAdmin) {
        return { displayLabel: "Unidades", result: { erro: "Sem permissão para listar todas as unidades." } };
      }
      let query = userClient
        .from("units")
        .select("identifier, block, occupancy_status, owner_name, resident_type, has_pet, parking_spot")
        .eq("condominium_id", condoId)
        .order("block", { ascending: true })
        .order("identifier", { ascending: true })
        .limit(60);

      if (args?.filter === "occupied" || args?.filter === "vacant") {
        query = query.eq("occupancy_status", args.filter);
      }
      if (args?.block) {
        query = query.ilike("block", `%${String(args.block).trim()}%`);
      }

      const { data, error } = await query;
      if (error) return { displayLabel: "Unidades", result: { erro: error.message } };

      const rows = data || [];
      return {
        displayLabel: "Mapa de Unidades",
        result: {
          quantidade_retornada: rows.length,
          unidades: rows.slice(0, 25).map((u: any) => ({
            bloco: u.block,
            apto: u.identifier,
            situacao: u.occupancy_status === "vacant" ? "Vazio" : "Ocupado",
            responsavel: u.occupancy_status === "vacant" ? null : String(u.owner_name || "").split(" ")[0] || "Morador",
            vinculo: u.occupancy_status === "vacant" ? null : u.resident_type,
            pet: Boolean(u.has_pet),
            vaga: u.parking_spot || null,
          })),
          observacao: rows.length > 25 ? `Mostrando 25 de ${rows.length} unidades.` : undefined,
        },
      };
    }

    case "get_financial_summary": {
      if (!ctx.canAccessFinance) {
        return { displayLabel: "Financeiro", result: { erro: "Acesso financeiro restrito ao seu perfil." } };
      }
      const today = new Date().toISOString().slice(0, 10);
      const [invRes, cfgRes, expRes] = await Promise.all([
        userClient
          .from("invoices")
          .select("amount, status, due_date, description, unit_id, resident_name")
          .eq("condominium_id", condoId)
          .order("due_date", { ascending: false })
          .limit(100),
        userClient
          .from("condominium_financial_config")
          .select("reserve_fund_balance, monthly_budget, reserve_fund_target_amount")
          .eq("condominium_id", condoId)
          .maybeSingle(),
        userClient
          .from("operational_expenses")
          .select("category, amount, status, due_date")
          .eq("condominium_id", condoId)
          .limit(40),
      ]);

      const invoices = invRes.data || [];
      const paid = invoices.filter((i: any) => i.status === "paid");
      const open = invoices.filter((i: any) => i.status === "pending");
      const overdue = open.filter((i: any) => String(i.due_date || "").slice(0, 10) < today);
      const sum = (arr: any[]) => arr.reduce((a, b) => a + Number(b.amount || 0), 0);

      const expenses = expRes.data || [];
      const byCategory: Record<string, number> = {};
      for (const e of expenses) {
        const cat = String(e.category || "Outros");
        byCategory[cat] = (byCategory[cat] || 0) + Number(e.amount || 0);
      }

      return {
        displayLabel: "Financeiro Real",
        result: {
          cobrancas_total: invoices.length,
          total_recebido: formatBRL(sum(paid)),
          total_em_aberto: formatBRL(sum(open)),
          total_vencido_atraso: formatBRL(sum(overdue)),
          qtd_vencidas: overdue.length,
          taxa_adimplencia_percent:
            invoices.length > 0 ? Number(((paid.length / invoices.length) * 100).toFixed(1)) : 0,
          fundo_de_reserva: formatBRL(Number(cfgRes.data?.reserve_fund_balance || 0)),
          orcamento_mensal: formatBRL(Number(cfgRes.data?.monthly_budget || 0)),
          despesas_por_categoria: Object.fromEntries(
            Object.entries(byCategory).map(([k, v]) => [k, formatBRL(v)])
          ),
          faturas_em_atraso_amostra: overdue.slice(0, 10).map((o: any) => ({
            responsavel: String(o.resident_name || "").split(" ")[0],
            descricao: o.description,
            vencimento: o.due_date,
            valor: formatBRL(Number(o.amount || 0)),
          })),
        },
      };
    }

    case "get_my_invoices": {
      const { data, error } = await userClient
        .from("invoices")
        .select("description, amount, due_date, status")
        .eq("condominium_id", condoId)
        .order("due_date", { ascending: false })
        .limit(15);

      if (error) return { displayLabel: "Meus Boletos", result: { erro: error.message } };
      const today = new Date().toISOString().slice(0, 10);
      const list = (data || []).map((i: any) => ({
        descricao: i.description,
        valor: formatBRL(Number(i.amount || 0)),
        vencimento: i.due_date,
        status:
          i.status === "paid"
            ? "Pago"
            : i.status === "cancelled"
            ? "Cancelado"
            : String(i.due_date || "").slice(0, 10) < today
            ? "Em Atraso"
            : "Em Aberto",
      }));

      return {
        displayLabel: "Meus Boletos",
        result: {
          quantidade: list.length,
          boletos: list,
        },
      };
    }

    case "get_my_packages": {
      const { data, error } = await userClient
        .from("packages")
        .select("recipient_name, courier, locker_compartment, size, pickup_pin, status, received_at")
        .eq("condominium_id", condoId)
        .eq("status", "awaiting")
        .order("received_at", { ascending: false })
        .limit(15);

      if (error) return { displayLabel: "Minhas Encomendas", result: { erro: error.message } };
      return {
        displayLabel: "Minhas Encomendas",
        result: {
          aguardando_retirada: (data || []).length,
          encomendas: (data || []).map((p: any) => ({
            transportadora: p.courier,
            escaninho: p.locker_compartment,
            tamanho: p.size,
            pin_retirada: p.pickup_pin,
            recebida_em: String(p.received_at || "").slice(0, 16).replace("T", " "),
          })),
        },
      };
    }

    case "get_packages_summary": {
      const { data, error } = await userClient
        .from("packages")
        .select("unit_number, courier, locker_compartment, status, received_at")
        .eq("condominium_id", condoId)
        .eq("status", "awaiting")
        .order("received_at", { ascending: false })
        .limit(20);

      if (error) return { displayLabel: "Encomendas", result: { erro: error.message } };
      return {
        displayLabel: "Encomendas na Portaria",
        result: {
          total_aguardando: (data || []).length,
          itens: (data || []).map((p: any) => ({
            unidade: p.unit_number,
            transportadora: p.courier,
            escaninho: p.locker_compartment,
            recebida_em: String(p.received_at || "").slice(0, 16).replace("T", " "),
          })),
        },
      };
    }

    case "get_common_areas_and_availability": {
      const targetDate = args?.date ? String(args.date).slice(0, 10) : new Date().toISOString().slice(0, 10);
      const [areasRes, resvRes] = await Promise.all([
        userClient
          .from("common_areas")
          .select("name, capacity, fee, rules, enforce_time_limit, available_start_time, available_end_time, max_duration_hours")
          .eq("condominium_id", condoId)
          .eq("active", true)
          .limit(20),
        userClient
          .from("amenity_reservations")
          .select("space_name, date, start_time, end_time, status")
          .eq("condominium_id", condoId)
          .gte("date", targetDate)
          .order("date", { ascending: true })
          .limit(20),
      ]);

      return {
        displayLabel: "Espaços & Disponibilidade",
        result: {
          espacos: (areasRes.data || []).map((a: any) => ({
            nome: a.name,
            capacidade: a.capacity,
            taxa: formatBRL(Number(a.fee || 0)),
            horario: a.enforce_time_limit
              ? `${a.available_start_time || "08:00"} às ${a.available_end_time || "22:00"}`
              : "Sem limite rígido de horário",
            duracao_max_h: a.max_duration_hours || null,
            regras: a.rules ? String(a.rules).slice(0, 140) : null,
          })),
          horarios_ocupados: (resvRes.data || []).map((r: any) => ({
            espaco: r.space_name,
            data: r.date,
            horario: `${r.start_time || "—"} às ${r.end_time || "—"}`,
            status: r.status,
          })),
        },
      };
    }

    case "get_reservations_and_areas": {
      const targetDate = args?.date ? String(args.date).slice(0, 10) : new Date().toISOString().slice(0, 10);
      const [areasRes, resvRes] = await Promise.all([
        userClient
          .from("common_areas")
          .select("name, capacity, fee, active")
          .eq("condominium_id", condoId)
          .limit(20),
        userClient
          .from("amenity_reservations")
          .select("space_name, date, start_time, end_time, unit_number, status, status_type, rental_fee")
          .eq("condominium_id", condoId)
          .gte("date", targetDate)
          .order("date", { ascending: true })
          .limit(25),
      ]);

      return {
        displayLabel: "Reservas & Espaços",
        result: {
          espacos_cadastrados: (areasRes.data || []).map((a: any) => ({
            nome: a.name,
            capacidade: a.capacity,
            taxa: formatBRL(Number(a.fee || 0)),
            ativo: a.active,
          })),
          reservas_futuras: (resvRes.data || []).map((r: any) => ({
            espaco: r.space_name,
            data: r.date,
            horario: `${r.start_time || "—"} às ${r.end_time || "—"}`,
            unidade: r.unit_number,
            status: r.status,
            pendente: r.status_type === "warning",
          })),
        },
      };
    }

    case "get_maintenance_orders": {
      let query = userClient
        .from("maintenance_orders")
        .select("code, title, location, category, priority, status, progress_percentage, scheduled_date")
        .eq("condominium_id", condoId)
        .order("created_at", { ascending: false })
        .limit(20);

      if (args?.status && args.status !== "all") {
        query = query.eq("status", args.status);
      }

      const { data, error } = await query;
      if (error) return { displayLabel: "Manutenção", result: { erro: error.message } };

      return {
        displayLabel: "Ordens de Serviço",
        result: {
          total: (data || []).length,
          ordens: (data || []).map((o: any) => ({
            codigo: o.code,
            titulo: o.title,
            local: o.location,
            categoria: o.category,
            prioridade: o.priority,
            status: o.status,
            progresso: `${o.progress_percentage || 0}%`,
            data_prevista: o.scheduled_date,
          })),
        },
      };
    }

    case "get_recent_announcements": {
      const { data, error } = await userClient
        .from("announcements")
        .select("title, category, content, is_pinned, created_at")
        .eq("condominium_id", condoId)
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(6);

      if (error) return { displayLabel: "Mural de Avisos", result: { erro: error.message } };
      return {
        displayLabel: "Mural de Avisos",
        result: {
          comunicados: (data || []).map((a: any) => ({
            titulo: a.title,
            categoria: a.category,
            fixado: a.is_pinned,
            data: String(a.created_at || "").slice(0, 10),
            resumo: String(a.content || "").slice(0, 220),
          })),
        },
      };
    }

    case "draft_announcement": {
      if (!ctx.canManageAnnouncements) {
        return { displayLabel: "Comunicado", result: { erro: "Sem permissão para publicar comunicados no mural." } };
      }
      const title = String(args?.title || "").trim();
      const category = String(args?.category || "Comunicado").trim();
      const content = String(args?.content || "").trim();
      const is_pinned = Boolean(args?.is_pinned);

      if (!title || !content) {
        return { displayLabel: "Rascunho de Comunicado", result: { erro: "Título e conteúdo são obrigatórios." } };
      }

      const pendingAction: PendingAction = {
        type: "create_announcement",
        title: "Publicar Comunicado no Mural",
        summary: `[${category}] ${title}`,
        payload: { title, category, content, is_pinned },
      };

      return {
        displayLabel: "Rascunho de Comunicado",
        pendingAction,
        result: {
          status: "rascunho_criado_aguardando_confirmacao_do_usuario",
          instrucao: "Avise o usuário que o rascunho está pronto no card abaixo para revisão e publicação em 1 clique (que notificará os moradores).",
        },
      };
    }

    case "draft_maintenance_order": {
      const title = String(args?.title || "").trim();
      const location = String(args?.location || "Área comum").trim();
      const category = String(args?.category || "Geral").trim();
      const priority = String(args?.priority || "Normal").trim();
      const description = String(args?.description || "").trim();

      if (!title || !description) {
        return { displayLabel: "Rascunho de OS", result: { erro: "Título e descrição são obrigatórios." } };
      }

      const pendingAction: PendingAction = {
        type: "create_maintenance_order",
        title: "Abrir Ordem de Serviço (OS)",
        summary: `[${priority}] ${title} • ${location}`,
        payload: { title, location, category, priority, description },
      };

      return {
        displayLabel: "Rascunho de OS",
        pendingAction,
        result: {
          status: "rascunho_criado_aguardando_confirmacao_do_usuario",
          instrucao: "Informe que o card de abertura da OS está pronto logo abaixo para confirmação em 1 clique.",
        },
      };
    }

    case "suggest_navigation": {
      const allowed = [
        "overview",
        "finance",
        "units",
        "concierge",
        "reservations",
        "maintenance",
        "my_invoices",
        "my_packages",
        "mural",
      ];
      const tab = allowed.includes(String(args?.tab)) ? args.tab : "overview";
      const label = String(args?.label || "Abrir módulo").trim().slice(0, 42);
      return {
        displayLabel: "Atalho de Navegação",
        navigationSuggestion: { tab, label },
        result: { ok: true, atalho: label },
      };
    }

    default:
      return { displayLabel: name, result: { erro: `Ferramenta desconhecida: ${name}` } };
  }
}

async function callLLMWithFailover(
  queue: ProviderTarget[],
  messages: any[],
  tools: any[]
): Promise<{
  ok: boolean;
  provider?: ProviderId;
  model?: string;
  message?: any;
  error?: string;
}> {
  let lastError = "Nenhum provedor respondeu.";

  for (const target of queue) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 22000);

      const res = await fetch(target.endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${target.apiKey}`,
          ...(target.extraHeaders || {}),
        },
        body: JSON.stringify({
          model: target.model,
          messages,
          tools,
          tool_choice: "auto",
          temperature: 0.35,
          max_tokens: 750,
        }),
      });
      clearTimeout(timeout);

      if (!res.ok) {
        const errBody = await res.text();
        lastError = `${target.provider}/${target.model} HTTP ${res.status}: ${errBody.slice(0, 140)}`;
        continue;
      }

      const json = await res.json();
      const msg = json?.choices?.[0]?.message;
      if (msg) {
        return {
          ok: true,
          provider: target.provider,
          model: target.model,
          message: msg,
        };
      }
      lastError = `${target.provider}/${target.model} retornou resposta vazia.`;
    } catch (err: any) {
      lastError = `${target.provider}/${target.model}: ${err?.message || "timeout"}`;
    }
  }

  return { ok: false, error: lastError };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Sessão não autenticada." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = getEnvKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    const serviceRoleKey = getEnvKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: "Configuração interna do servidor incompleta." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: callerAuth, error: callerErr } = await userClient.auth.getUser(token);
    if (callerErr || !callerAuth?.user?.id) {
      return new Response(
        JSON.stringify({ error: "Token de acesso inválido ou expirado." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json();
    const condominiumId = String(body?.condominium_id || "").trim();
    if (!condominiumId) {
      return new Response(
        JSON.stringify({ error: "Condomínio não informado." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const [membershipsRes, condoRes, profileRes] = await Promise.all([
      supabaseAdmin
        .from("condominium_members")
        .select("condominium_id, role, status, permissions, unit_id, unit_number, block")
        .eq("user_id", callerAuth.user.id)
        .eq("status", "active"),
      supabaseAdmin
        .from("condominiums")
        .select("id, name")
        .eq("id", condominiumId)
        .maybeSingle(),
      supabaseAdmin
        .from("user_profiles")
        .select("full_name")
        .eq("id", callerAuth.user.id)
        .maybeSingle(),
    ]);

    const memberships = membershipsRes.data || [];
    const isSuperAdmin = memberships.some((m: any) => m.role === "superadmin");
    const condoMembership = memberships.find((m: any) => m.condominium_id === condominiumId);

    if (!isSuperAdmin && !condoMembership) {
      return new Response(
        JSON.stringify({ error: "Acesso negado para este condomínio." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const effectiveRole = isSuperAdmin ? "superadmin" : String(condoMembership?.role || "morador");
    const perms = condoMembership?.permissions || {};
    const isSindico = effectiveRole === "sindico";
    const isSubSindico = effectiveRole === "subsindico";
    const isPorteiro = effectiveRole === "porteiro";
    const isMorador = effectiveRole === "morador";

    const ctx: AuthContextInfo = {
      userId: callerAuth.user.id,
      condominiumId,
      condominiumName: String(condoRes.data?.name || "Condomínio"),
      userName: String(profileRes.data?.full_name || "Usuário"),
      role: effectiveRole,
      unitId: condoMembership?.unit_id || null,
      unitNumber: condoMembership?.unit_number || null,
      block: condoMembership?.block || null,
      isSuperAdmin,
      isSindico,
      isSubSindico,
      isPorteiro,
      isMorador,
      canAccessFinance: isSuperAdmin || isSindico || (isSubSindico && Boolean(perms.view_finance)),
      canManageUnits: isSuperAdmin || isSindico || (isSubSindico && Boolean(perms.manage_units)),
      canManageAnnouncements: isSuperAdmin || isSindico || (isSubSindico && Boolean(perms.manage_announcements)),
      canManageMaintenance: isSuperAdmin || isSindico || (isSubSindico && Boolean(perms.manage_maintenance)),
      canAccessConcierge: isSuperAdmin || isSindico || isPorteiro || (isSubSindico && Boolean(perms.manage_concierge)),
      canManageReservations: isSuperAdmin || isSindico || (isSubSindico && Boolean(perms.manage_reservations)),
    };

    // MODO 0: Transcrição universal de áudio (Mobile/Web) em memória via Groq Whisper
    if (body?.mode === "transcribe") {
      const groqKey = Deno.env.get("GROQ_API_KEY") || "";
      if (!groqKey) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "A transcrição de áudio está temporariamente indisponível. Você pode digitar sua mensagem normalmente.",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const audioBase64 = String(body?.audio_base64 || "").trim();
      const rawMime = String(body?.mime_type || "audio/webm").toLowerCase().split(";")[0].trim();

      if (!audioBase64 || audioBase64.length > 7_000_000) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Áudio vazio ou acima do limite permitido (máx. ~5 MB / 45s).",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const extMap: Record<string, string> = {
        "audio/webm": "webm",
        "audio/mp4": "m4a",
        "audio/x-m4a": "m4a",
        "audio/m4a": "m4a",
        "audio/ogg": "ogg",
        "audio/wav": "wav",
        "audio/mpeg": "mp3",
      };
      const ext = extMap[rawMime] || "webm";
      const safeMime = extMap[rawMime] ? rawMime : "audio/webm";

      const binaryStr = atob(audioBase64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }

      const formData = new FormData();
      formData.append("file", new Blob([bytes], { type: safeMime }), `audio.${ext}`);
      formData.append("model", Deno.env.get("GROQ_WHISPER_MODEL") || "whisper-large-v3-turbo");
      formData.append("language", "pt");
      formData.append("response_format", "json");

      const whisperRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqKey}`,
        },
        body: formData,
      });

      if (!whisperRes.ok) {
        const errTxt = await whisperRes.text();
        console.error("[condor-ai] whisper error:", whisperRes.status, errTxt.slice(0, 200));
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Não foi possível transcrever o áudio agora. Tente falar mais perto do microfone ou digite sua mensagem.",
          }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const whisperJson = await whisperRes.json();
      const transcribed = sanitizeTextForLGPD(String(whisperJson?.text || "")).trim();

      return new Response(
        JSON.stringify({ ok: true, text: transcribed }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // MODO 2: Execução de ação confirmada pelo usuário em 1 clique
    if (body?.mode === "confirm_action") {
      const action = body?.action as PendingAction | undefined;
      if (!action || !action.type || !action.payload) {
        return new Response(
          JSON.stringify({ error: "Ação inválida." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (action.type === "create_announcement") {
        if (!ctx.canManageAnnouncements) {
          return new Response(
            JSON.stringify({ error: "Você não possui permissão para publicar comunicados no mural." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const { data: inserted, error: insErr } = await userClient
          .from("announcements")
          .insert({
            condominium_id: condominiumId,
            title: String(action.payload.title || "").trim(),
            category: String(action.payload.category || "Comunicado"),
            content: String(action.payload.content || "").trim(),
            is_pinned: Boolean(action.payload.is_pinned),
            author_name: ctx.userName,
            author_user_id: ctx.userId,
          })
          .select("id, title")
          .single();

        if (insErr) {
          console.error("[condor-ai] announcement insert error:", insErr.message);
          return new Response(
            JSON.stringify({ error: "Não foi possível publicar o comunicado agora. Verifique suas permissões ou tente novamente." }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        await supabaseAdmin.from("audit_logs").insert({
          condominium_id: condominiumId,
          actor_user_id: ctx.userId,
          action: "AI_ANNOUNCEMENT_PUBLISHED",
          entity_table: "announcements",
          entity_id: String(inserted?.id || ""),
          metadata: { title: inserted?.title, via: "condor-ai" },
        });

        return new Response(
          JSON.stringify({
            ok: true,
            createdId: inserted?.id,
            message: `Comunicado "${inserted?.title}" publicado no Mural Oficial e notificado aos moradores!`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (action.type === "create_maintenance_order") {
        const code = `OS-${Math.floor(1000 + Math.random() * 9000)}`;
        const todayIso = new Date().toISOString().slice(0, 10);
        const { data: inserted, error: insErr } = await userClient
          .from("maintenance_orders")
          .insert({
            condominium_id: condominiumId,
            code,
            title: String(action.payload.title || "").trim(),
            location: String(action.payload.location || "Área comum").trim(),
            category: String(action.payload.category || "Geral"),
            priority: String(action.payload.priority || "Normal"),
            description: String(action.payload.description || "").trim(),
            status: "scheduled",
            progress_percentage: 0,
            scheduled_date: todayIso,
            scheduled_time: "09:00",
          })
          .select("id, code, title")
          .single();

        if (insErr) {
          console.error("[condor-ai] maintenance insert error:", insErr.message);
          return new Response(
            JSON.stringify({ error: "Não foi possível abrir a Ordem de Serviço agora. Tente novamente em instantes." }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        await supabaseAdmin.from("audit_logs").insert({
          condominium_id: condominiumId,
          actor_user_id: ctx.userId,
          action: "AI_MAINTENANCE_CREATED",
          entity_table: "maintenance_orders",
          entity_id: String(inserted?.id || ""),
          metadata: { code: inserted?.code, title: inserted?.title, via: "condor-ai" },
        });

        return new Response(
          JSON.stringify({
            ok: true,
            createdId: inserted?.id,
            message: `Ordem de Serviço ${inserted?.code} ("${inserted?.title}") aberta com sucesso!`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ error: "Tipo de ação não suportado." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // MODO 1: Conversa autônoma com Tool Calling (ReAct)
    const providerQueue = buildProviderQueue();
    if (providerQueue.length === 0) {
      return new Response(
        JSON.stringify({
          configured: false,
          provider: null,
          model: null,
          toolsUsed: [],
          reply:
            "O Condor AI está aguardando ativação pelo administrador do sistema. Tente novamente em breve.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const incomingMessages = Array.isArray(body?.messages) ? body.messages : [];
    const safeHistory = incomingMessages
      .slice(-8)
      .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string")
      .map((m: any) => ({
        role: m.role,
        content: sanitizeTextForLGPD(m.content).slice(0, 1400),
      }));

    if (safeHistory.length === 0) {
      return new Response(
        JSON.stringify({ error: "Envie uma mensagem para conversar com o Condor AI." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const tools = buildToolsForRole(ctx);
    const llmMessages: any[] = [
      { role: "system", content: buildSystemPrompt(ctx, body?.current_tab) },
      ...safeHistory,
    ];

    const toolsUsed: string[] = [];
    let pendingAction: PendingAction | undefined;
    let navigationSuggestion: NavigationSuggestion | undefined;
    let usedProvider: ProviderId | undefined;
    let usedModel: string | undefined;
    let finalReply = "";

    for (let step = 0; step < 4; step += 1) {
      const llmRes = await callLLMWithFailover(providerQueue, llmMessages, tools);
      if (!llmRes.ok || !llmRes.message) {
        console.error("[condor-ai] failover exhausted:", llmRes.error);
        return new Response(
          JSON.stringify({
            configured: true,
            error: "Os provedores de IA atingiram o limite momentâneo ou estão indisponíveis. Tente novamente em alguns segundos.",
          }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      usedProvider = llmRes.provider;
      usedModel = llmRes.model;
      const msg = llmRes.message;

      if (!Array.isArray(msg.tool_calls) || msg.tool_calls.length === 0) {
        finalReply = String(msg.content || "").trim();
        break;
      }

      llmMessages.push({
        role: "assistant",
        content: msg.content || "",
        tool_calls: msg.tool_calls,
      });

      for (const tc of msg.tool_calls) {
        const fnName = String(tc?.function?.name || "");
        let parsedArgs: any = {};
        try {
          parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        const exec = await executeTool(fnName, parsedArgs, userClient, ctx);
        if (!toolsUsed.includes(exec.displayLabel)) {
          toolsUsed.push(exec.displayLabel);
        }
        if (exec.pendingAction) pendingAction = exec.pendingAction;
        if (exec.navigationSuggestion) navigationSuggestion = exec.navigationSuggestion;

        llmMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: fnName,
          content: JSON.stringify(sanitizeValueForLGPD(exec.result)).slice(0, 3200),
        });
      }
    }

    const allowedTabs = ctx.isMorador
      ? ["overview", "reservations", "my_invoices", "my_packages", "mural"]
      : ["overview", "finance", "units", "concierge", "reservations", "maintenance", "mural"];

    const sanitized = sanitizeAssistantReply(
      finalReply,
      allowedTabs,
      navigationSuggestion,
      Boolean(pendingAction)
    );
    finalReply = sanitized.text;
    if (!navigationSuggestion && sanitized.navigationSuggestion) {
      navigationSuggestion = sanitized.navigationSuggestion;
    }

    return new Response(
      JSON.stringify({
        configured: true,
        provider: usedProvider,
        model: usedModel,
        reply: finalReply,
        toolsUsed,
        pendingAction,
        navigationSuggestion,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[condor-ai] unhandled error:", err);
    return new Response(
      JSON.stringify({ error: "Ocorreu uma instabilidade momentânea no Condor AI. Tente novamente em instantes." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
