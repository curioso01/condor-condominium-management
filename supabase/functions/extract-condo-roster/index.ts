import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface UploadedRosterFile {
  name: string;
  mimeType: string;
  base64: string;
}

interface ExtractedRow {
  block: string;
  identifier: string;
  occupancyStatus: "occupied" | "vacant";
  ownerName: string;
  email: string;
  phone: string;
  cpf: string;
  residentType: "Proprietário" | "Inquilino";
  hasPet: boolean;
  parkingSpot: string;
  vehicleModel: string;
  vehiclePlate: string;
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

const EXTRACTION_PROMPT = `Você é um extrator de cadastros de condomínio.
Analise cuidadosamente as imagens/PDFs enviados (prints de aplicativos de condomínio, tabelas, listas ou fichas de moradores).
Extraia TODOS os apartamentos e moradores visíveis.
Retorne EXCLUSIVAMENTE um array JSON válido (sem texto extra fora do JSON), onde cada item tem este formato:
{
  "block": "Bloco A",
  "identifier": "101",
  "occupancyStatus": "occupied",
  "ownerName": "Nome completo ou vazio se apartamento desocupado",
  "email": "email@exemplo.com ou string vazia",
  "phone": "(21) 99999-0000 ou string vazia",
  "cpf": "000.000.000-00 ou string vazia",
  "residentType": "Proprietário",
  "hasPet": false,
  "parkingSpot": "string vazia se não constar",
  "vehicleModel": "string vazia se não constar",
  "vehiclePlate": "string vazia se não constar"
}

Regras obrigatórias:
- Se não houver bloco explícito na imagem, use o bloco padrão fornecido pelo usuário.
- Se a unidade estiver marcada como vazia, vaga, desocupada ou sem nome de morador, use "occupancyStatus": "vacant" e "ownerName": "".
- Em "residentType", use apenas "Proprietário" ou "Inquilino" (padrão "Proprietário").
- Se um campo não aparecer na imagem, use "" (ou false para hasPet).
- Não invente dados, não duplique linhas idênticas e retorne apenas o array JSON.`;

function extractJsonArray(rawText: string): any[] {
  const trimmed = String(rawText || "").trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
    if (parsed && Array.isArray(parsed.units)) return parsed.units;
  } catch {
    const start = candidate.indexOf("[");
    const end = candidate.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1));
        if (Array.isArray(sliced)) return sliced;
      } catch {
        return [];
      }
    }
  }
  return [];
}

function normalizeRows(rawRows: any[], defaultBlock: string): ExtractedRow[] {
  const seen = new Set<string>();
  const normalized: ExtractedRow[] = [];

  for (const r of rawRows) {
    if (!r || typeof r !== "object") continue;
    const identifier = String(r.identifier || r.unit || r.apartment || r.apto || "").trim();
    if (!identifier) continue;

    const block = String(r.block || r.torre || defaultBlock || "Bloco A").trim() || "Bloco A";
    const dedupeKey = `${block.toLowerCase()}::${identifier.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const ownerName = String(r.ownerName || r.owner_name || r.name || r.morador || "").trim();
    const rawStatus = String(r.occupancyStatus || r.occupancy_status || r.status || "").toLowerCase();
    const isVacant =
      rawStatus.includes("vacant") ||
      rawStatus.includes("vazi") ||
      rawStatus.includes("vago") ||
      rawStatus.includes("desocup") ||
      !ownerName;

    const rawType = String(r.residentType || r.resident_type || r.vinculo || "").toLowerCase();
    const residentType: "Proprietário" | "Inquilino" =
      rawType.includes("inquil") || rawType.includes("locat") ? "Inquilino" : "Proprietário";

    normalized.push({
      block,
      identifier,
      occupancyStatus: isVacant ? "vacant" : "occupied",
      ownerName: isVacant ? "" : ownerName,
      email: isVacant ? "" : String(r.email || r.owner_email || "").trim().toLowerCase(),
      phone: isVacant ? "" : String(r.phone || r.telefone || r.owner_phone || "").trim(),
      cpf: isVacant ? "" : String(r.cpf || r.owner_cpf || "").trim(),
      residentType,
      hasPet: isVacant ? false : Boolean(r.hasPet ?? r.has_pet ?? false),
      parkingSpot: String(r.parkingSpot || r.parking_spot || r.vaga || "").trim(),
      vehicleModel: String(r.vehicleModel || r.vehicle_model || "").trim(),
      vehiclePlate: String(r.vehiclePlate || r.vehicle_plate || "").trim(),
    });
  }

  return normalized;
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
    const defaultBlock = String(body?.default_block || "Bloco A").trim() || "Bloco A";
    const files: UploadedRosterFile[] = Array.isArray(body?.files) ? body.files : [];

    if (!condominiumId) {
      return new Response(
        JSON.stringify({ error: "Condomínio não informado." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerMemberships, error: memErr } = await supabaseAdmin
      .from("condominium_members")
      .select("condominium_id, role, status, permissions")
      .eq("user_id", callerAuth.user.id)
      .eq("status", "active");

    if (memErr || !callerMemberships || callerMemberships.length === 0) {
      return new Response(
        JSON.stringify({ error: "Acesso negado: nenhum vínculo administrativo ativo." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const isSuperAdmin = callerMemberships.some((m: any) => m.role === "superadmin");
    const condoMembership = callerMemberships.find((m: any) => m.condominium_id === condominiumId);
    const isSindicoInCondo = condoMembership?.role === "sindico";
    const isAuthorizedSubSindico =
      condoMembership?.role === "subsindico" && Boolean(condoMembership?.permissions?.manage_units);

    if (!isSuperAdmin && !isSindicoInCondo && !isAuthorizedSubSindico) {
      return new Response(
        JSON.stringify({
          error: "Acesso negado: apenas Síndico, Superadmin ou Sub-Síndico autorizado podem importar cadastros.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const geminiKey = Deno.env.get("GEMINI_API_KEY") || "";
    const openRouterKey = Deno.env.get("OPENROUTER_API_KEY") || "";

    if (!geminiKey && !openRouterKey) {
      return new Response(
        JSON.stringify({
          configured: false,
          rows: [],
          message:
            "A leitura automática de prints/imagens por IA ainda não foi ativada neste ambiente. Assim que você aprovar o provedor de IA e configurarmos a chave no Supabase Secrets, esta aba extrairá os cadastros automaticamente. Enquanto isso, utilize as abas Planilha (CSV/Excel) ou Colar Texto/Lista que já funcionam imediatamente!",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (files.length === 0 || files.length > 6) {
      return new Response(
        JSON.stringify({ error: "Envie entre 1 e 6 imagens ou PDFs por vez." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const allowedMimePrefixes = ["image/png", "image/jpeg", "image/jpg", "image/webp", "application/pdf"];
    for (const f of files) {
      const mime = String(f?.mimeType || "").toLowerCase();
      if (!allowedMimePrefixes.includes(mime)) {
        return new Response(
          JSON.stringify({ error: `Formato não suportado: ${f?.name || mime}. Use PNG, JPG, WEBP ou PDF.` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      // ~6MB em base64 corresponde a ~8M chars
      if (!f?.base64 || f.base64.length > 8_500_000) {
        return new Response(
          JSON.stringify({ error: `O arquivo ${f?.name || ""} excede o limite de 6 MB.` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const promptWithBlock = `${EXTRACTION_PROMPT}\n\nBloco padrão caso não esteja indicado na imagem: "${defaultBlock}".`;
    let modelText = "";
    let providerUsed = "";

    if (geminiKey) {
      providerUsed = "gemini";
      const model = Deno.env.get("GEMINI_VISION_MODEL") || "gemini-2.5-flash";
      const parts: any[] = [{ text: promptWithBlock }];
      for (const f of files) {
        parts.push({
          inline_data: {
            mime_type: f.mimeType,
            data: f.base64,
          },
        });
      }

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
            },
          }),
        }
      );

      if (!geminiRes.ok) {
        const errPayload = await geminiRes.text();
        return new Response(
          JSON.stringify({
            error: `Falha ao processar imagens com Gemini (${geminiRes.status}). Tente arquivos mais nítidos ou use Planilha/Texto.`,
            detail: errPayload.slice(0, 300),
          }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const geminiJson = await geminiRes.json();
      modelText =
        geminiJson?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p?.text || "")
          .join("\n") || "";
    } else {
      providerUsed = "openrouter";
      const model = Deno.env.get("OPENROUTER_VISION_MODEL") || "google/gemini-2.5-flash";
      const contentParts: any[] = [{ type: "text", text: promptWithBlock }];
      for (const f of files) {
        contentParts.push({
          type: "image_url",
          image_url: {
            url: `data:${f.mimeType};base64,${f.base64}`,
          },
        });
      }

      const orRes = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openRouterKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          messages: [{ role: "user", content: contentParts }],
        }),
      });

      if (!orRes.ok) {
        const errPayload = await orRes.text();
        return new Response(
          JSON.stringify({
            error: `Falha ao processar imagens via OpenRouter (${orRes.status}). Tente usar Planilha/Texto.`,
            detail: errPayload.slice(0, 300),
          }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const orJson = await orRes.json();
      modelText = orJson?.choices?.[0]?.message?.content || "";
    }

    const parsed = extractJsonArray(modelText);
    const rows = normalizeRows(parsed, defaultBlock);

    return new Response(
      JSON.stringify({
        configured: true,
        provider: providerUsed,
        rows,
        message:
          rows.length > 0
            ? `${rows.length} unidade(s) identificada(s). Revise antes de confirmar a importação.`
            : "Nenhum cadastro legível foi encontrado nas imagens enviadas. Tente enviar prints mais nítidos ou utilize Planilha/Texto.",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || "Erro inesperado ao processar arquivos." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
