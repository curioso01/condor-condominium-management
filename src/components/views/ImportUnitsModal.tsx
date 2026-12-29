import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  ClipboardList,
  Image as ImageIcon,
  Download,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Plus,
  ArrowLeft,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { unitService } from '../../services/unitService';
import { userService } from '../../services/userService';
import type { Unit } from '../../types/condominium';
import {
  parseSpreadsheetFile,
  parsePastedRosterText,
  downloadCondorImportTemplate,
  type ImportedUnitRow,
} from '../../utils/rosterImportParser';
import { PremiumSelect } from '../ui/PremiumSelect';

export interface ImportUnitsModalProps {
  isOpen: boolean;
  onClose: () => void;
  condominiumId: string;
  condominiumName: string;
  availableBlocks: string[];
  existingUnits: Unit[];
  onSuccess: (message: string) => void;
}

type SourceTab = 'spreadsheet' | 'paste' | 'vision';

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const ImportUnitsModal: React.FC<ImportUnitsModalProps> = ({
  isOpen,
  onClose,
  condominiumId,
  condominiumName,
  availableBlocks,
  existingUnits,
  onSuccess,
}) => {
  const { currentRole, canManageUsers } = useAuth();
  const defaultBlock = availableBlocks[0] || 'Bloco A';

  const [step, setStep] = useState<'source' | 'review'>('source');
  const [activeTab, setActiveTab] = useState<SourceTab>('spreadsheet');
  const [fallbackBlock, setFallbackBlock] = useState(defaultBlock);

  const [pasteText, setPasteText] = useState('');
  const [rows, setRows] = useState<ImportedUnitRow[]>([]);

  const [createLogins, setCreateLogins] = useState(true);
  const [provisionalPassword, setProvisionalPassword] = useState('Condor@2026');

  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState({ current: 0, total: 0 });
  const [statusMessage, setStatusMessage] = useState<{
    type: 'error' | 'info' | 'warning';
    text: string;
  } | null>(null);

  const sheetInputRef = useRef<HTMLInputElement>(null);
  const visionInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setStep('source');
      setActiveTab('spreadsheet');
      setFallbackBlock(availableBlocks[0] || 'Bloco A');
      setPasteText('');
      setRows([]);
      setCreateLogins(true);
      setProvisionalPassword('Condor@2026');
      setIsParsing(false);
      setIsSaving(false);
      setSaveProgress({ current: 0, total: 0 });
      setStatusMessage(null);
    }
  }, [isOpen, availableBlocks]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isSaving, onClose]);

  const existingKeys = useMemo(() => {
    return new Set(
      existingUnits.map(
        (u) => `${u.block.trim().toLowerCase()}::${u.number.trim().toLowerCase()}`
      )
    );
  }, [existingUnits]);

  const selectedRows = rows.filter((r) => r.selected && r.identifier.trim().length > 0);
  const occupiedSelected = selectedRows.filter((r) => r.occupancyStatus === 'occupied').length;
  const vacantSelected = selectedRows.filter((r) => r.occupancyStatus === 'vacant').length;
  const loginEligible = selectedRows.filter(
    (r) => r.occupancyStatus === 'occupied' && r.email.trim().includes('@')
  ).length;

  if (!isOpen) return null;

  const handleSpreadsheetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setIsParsing(true);
    setStatusMessage(null);
    try {
      const parsed = await parseSpreadsheetFile(file, fallbackBlock);
      if (parsed.length === 0) {
        setStatusMessage({
          type: 'warning',
          text: 'Nenhuma unidade foi encontrada nesse arquivo. Baixe o modelo oficial (.csv) para ver o formato recomendado.',
        });
      } else {
        setRows(parsed);
        setStep('review');
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Não foi possível ler a planilha. Verifique se está em formato .xlsx ou .csv.',
      });
    } finally {
      setIsParsing(false);
    }
  };

  const handleAnalyzeText = () => {
    setStatusMessage(null);
    const parsed = parsePastedRosterText(pasteText, fallbackBlock);
    if (parsed.length === 0) {
      setStatusMessage({
        type: 'warning',
        text: 'Não conseguimos identificar apartamentos no texto. Exemplo: "101 - Maria Silva - maria@email.com" ou "102 Vazio".',
      });
      return;
    }
    setRows(parsed);
    setStep('review');
  };

  const handleVisionUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []).slice(0, 6);
    if (fileList.length === 0) return;
    e.target.value = '';

    setIsParsing(true);
    setStatusMessage(null);
    try {
      const payloadFiles = await Promise.all(
        fileList.map(async (f) => ({
          name: f.name,
          mimeType: f.type || 'image/jpeg',
          base64: await fileToBase64(f),
        }))
      );

      const { data, error } = await supabase.functions.invoke('extract-condo-roster', {
        body: {
          condominium_id: condominiumId,
          default_block: fallbackBlock,
          files: payloadFiles,
        },
      });

      if (error) {
        setStatusMessage({
          type: 'error',
          text: error.message || 'Erro ao chamar o extrator de imagens.',
        });
        return;
      }

      if (data?.configured === false) {
        setStatusMessage({
          type: 'warning',
          text:
            data?.message ||
            'A leitura automática de prints por IA ainda não está ativada. Use as abas Planilha ou Colar Texto enquanto isso.',
        });
        return;
      }

      const extracted: ImportedUnitRow[] = Array.isArray(data?.rows)
        ? data.rows.map((r: any, idx: number) => ({
            tempId: `vision-${Date.now()}-${idx}`,
            block: String(r.block || fallbackBlock).trim() || fallbackBlock,
            identifier: String(r.identifier || '').trim(),
            occupancyStatus: r.occupancyStatus === 'vacant' ? 'vacant' : 'occupied',
            ownerName: String(r.ownerName || '').trim(),
            email: String(r.email || '').trim().toLowerCase(),
            phone: String(r.phone || '').trim(),
            cpf: String(r.cpf || '').trim(),
            residentType: r.residentType === 'Inquilino' ? 'Inquilino' : 'Proprietário',
            hasPet: Boolean(r.hasPet),
            parkingSpot: String(r.parkingSpot || '').trim(),
            vehicleModel: String(r.vehicleModel || '').trim(),
            vehiclePlate: String(r.vehiclePlate || '').trim().toUpperCase(),
            selected: true,
            sourceNote: 'Print / IA',
          }))
        : [];

      if (extracted.length === 0) {
        setStatusMessage({
          type: 'info',
          text: data?.message || 'Nenhum cadastro legível encontrado nas imagens enviadas.',
        });
        return;
      }

      setRows(extracted);
      setStep('review');
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Falha ao processar imagens.',
      });
    } finally {
      setIsParsing(false);
    }
  };

  const updateRow = (tempId: string, patch: Partial<ImportedUnitRow>) => {
    setRows((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, ...patch } : r))
    );
  };

  const removeRow = (tempId: string) => {
    setRows((prev) => prev.filter((r) => r.tempId !== tempId));
  };

  const addManualRow = () => {
    setRows((prev) => [
      ...prev,
      {
        tempId: `manual-${Date.now()}`,
        block: fallbackBlock || 'Bloco A',
        identifier: '',
        occupancyStatus: 'vacant',
        ownerName: '',
        email: '',
        phone: '',
        cpf: '',
        residentType: 'Proprietário',
        hasPet: false,
        parkingSpot: '',
        vehicleModel: '',
        vehiclePlate: '',
        selected: true,
        sourceNote: 'Manual',
      },
    ]);
  };

  const handleCommitImport = async () => {
    if (selectedRows.length === 0) {
      setStatusMessage({ type: 'warning', text: 'Selecione pelo menos uma unidade válida para importar.' });
      return;
    }

    const passwordUsed = provisionalPassword.trim() || 'Condor@2026';
    if (createLogins && loginEligible > 0 && passwordUsed.length < 8) {
      setStatusMessage({ type: 'error', text: 'A senha provisória precisa ter no mínimo 8 caracteres.' });
      return;
    }

    setIsSaving(true);
    setStatusMessage(null);
    setSaveProgress({ current: 0, total: selectedRows.length });

    await unitService.ensureBlocksExist(
      condominiumId,
      selectedRows.map((r) => r.block)
    );

    let savedOccupied = 0;
    let savedVacant = 0;
    let createdAccounts = 0;
    const warnings: string[] = [];

    for (let i = 0; i < selectedRows.length; i += 1) {
      const row = selectedRows[i];
      const cleanBlock = row.block.trim() || fallbackBlock;
      const cleanId = row.identifier.trim();

      if (row.occupancyStatus === 'vacant' || !row.ownerName.trim()) {
        const res = await unitService.createUnit({
          condominium_id: condominiumId,
          block: cleanBlock,
          identifier: cleanId,
          occupancyStatus: 'vacant',
          parkingSpot: row.parkingSpot.trim() || undefined,
          residentsCount: 0,
        });
        if (res.error && !res.error.isDuplicate) {
          warnings.push(`${cleanBlock} ${cleanId}: ${res.error.message}`);
        } else {
          savedVacant += 1;
        }
      } else {
        const resUnit = await unitService.registerOrUpdateResidentUnit({
          condominium_id: condominiumId,
          block: cleanBlock,
          identifier: cleanId,
          residentName: row.ownerName.trim(),
          residentType: row.residentType,
          hasPet: row.hasPet,
          email: row.email.trim() || undefined,
          phone: row.phone.trim() || undefined,
          cpf: row.cpf.trim() || undefined,
          parkingSpot: row.parkingSpot.trim() || undefined,
          vehicleModel: row.vehicleModel.trim() || undefined,
          vehiclePlate: row.vehiclePlate.trim() || undefined,
        });

        if (resUnit.error) {
          warnings.push(`${cleanBlock} ${cleanId}: ${resUnit.error.message}`);
        } else {
          savedOccupied += 1;
        }

        if (createLogins && canManageUsers && row.email.trim().includes('@')) {
          const userRes = await userService.createUser(
            {
              condominium_id: condominiumId,
              full_name: row.ownerName.trim(),
              email: row.email.trim().toLowerCase(),
              phone: row.phone.trim() || undefined,
              cpf: row.cpf.trim() || undefined,
              unit_number: `${cleanId} (${cleanBlock})`,
              block: cleanBlock,
              resident_type: row.residentType,
              has_pet: row.hasPet,
              role: 'morador',
              initial_password: passwordUsed,
            },
            currentRole
          );
          if (userRes.error) {
            warnings.push(`Acesso ${row.email}: ${userRes.error.message}`);
          } else {
            createdAccounts += 1;
          }
        }
      }

      setSaveProgress({ current: i + 1, total: selectedRows.length });
    }

    setIsSaving(false);
    window.dispatchEvent(new CustomEvent('condor:units-updated'));

    const summary = [
      `Importação concluída: ${savedOccupied} ocupada(s), ${savedVacant} vazia(s)`,
      createdAccounts > 0 ? `${createdAccounts} acesso(s) criado(s) (senha ${passwordUsed})` : null,
      warnings.length > 0 ? `${warnings.length} alerta(s)` : null,
    ]
      .filter(Boolean)
      .join(' • ');

    onSuccess(summary);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-units-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden">
        {/* Fixed Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200/70 dark:border-emerald-800 shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h2 id="import-units-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Importar Cadastros {step === 'review' ? '— Revisão Final' : ''}
              </h2>
              <p className="text-[11px] text-slate-400">
                {condominiumName} • Migre facilmente do app antigo via planilha, texto ou prints
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Fechar importador"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
          {statusMessage && (
            <div
              role="alert"
              className={`p-3.5 rounded-2xl border text-xs font-medium flex items-start gap-2.5 ${
                statusMessage.type === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  : statusMessage.type === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                  : 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{statusMessage.text}</span>
            </div>
          )}

          {step === 'source' && (
            <>
              {/* Bloco Padrão */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                <div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Bloco padrão (caso não conste no arquivo ou texto)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Se o arquivo já tiver coluna de bloco/torre, ela será respeitada automaticamente.
                  </p>
                </div>
                <div className="w-full sm:w-48 shrink-0">
                  <PremiumSelect
                    ariaLabel="Bloco padrão"
                    size="sm"
                    value={fallbackBlock}
                    onChange={setFallbackBlock}
                    options={Array.from(
                      new Set([...(availableBlocks.length ? availableBlocks : ['Bloco A']), fallbackBlock])
                    ).map((b) => ({ value: b, label: b }))}
                  />
                </div>
              </div>

              {/* Abas de Origem */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('spreadsheet');
                    setStatusMessage(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'spreadsheet'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>Planilha (CSV / Excel)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('paste');
                    setStatusMessage(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'paste'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <ClipboardList className="w-4 h-4 shrink-0" />
                  <span>Colar Texto / Lista</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('vision');
                    setStatusMessage(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'vision'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <ImageIcon className="w-4 h-4 shrink-0" />
                  <span>Prints / Fotos / PDF</span>
                </button>
              </div>

              {/* ABA 1: Planilha */}
              {activeTab === 'spreadsheet' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                        Não tem planilha pronta ainda?
                      </p>
                      <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                        Baixe nosso modelo compatível com Excel e inclua apartamentos ocupados e vazios.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadCondorImportTemplate(fallbackBlock)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Baixar Modelo (.csv)</span>
                    </button>
                  </div>

                  <input
                    ref={sheetInputRef}
                    type="file"
                    accept=".csv,.xlsx,.tsv,.txt"
                    onChange={handleSpreadsheetUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() => sheetInputRef.current?.click()}
                    className="w-full p-8 rounded-3xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 bg-slate-50/70 dark:bg-slate-800/40 transition flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
                  >
                    {isParsing ? (
                      <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="w-9 h-9 text-emerald-600" />
                    )}
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {isParsing ? 'Lendo planilha...' : 'Clique para selecionar arquivo .xlsx, .csv ou .txt'}
                    </p>
                    <p className="text-xs text-slate-400">
                      As colunas são identificadas automaticamente (Bloco, Apto, Nome, E-mail, Telefone, Situação...)
                    </p>
                  </button>
                </div>
              )}

              {/* ABA 2: Colar Texto / Lista */}
              {activeTab === 'paste' && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                    <p className="font-bold text-slate-800 dark:text-slate-100">
                      Funciona imediatamente — cole do WhatsApp, Excel ou PDF antigo:
                    </p>
                    <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      101 - Maria Silva - maria@email.com - (21) 99999-1111 - Proprietário<br />
                      102 - Vazio<br />
                      Bloco B; 201; João Souza; Inquilino; joao@gmail.com; Com Pet
                    </p>
                  </div>

                  <textarea
                    rows={7}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Cole aqui a lista de apartamentos e moradores (um por linha)..."
                    className="w-full p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleAnalyzeText}
                      disabled={!pasteText.trim()}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ClipboardList className="w-4 h-4" />
                      <span>Analisar Texto e Revisar</span>
                    </button>
                  </div>
                </div>
              )}

              {/* ABA 3: Prints / Fotos / PDF (IA Vision em Memória) */}
              {activeTab === 'vision' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-slate-800 dark:text-slate-100">
                        Extração inteligente por imagem (LGPD: sem armazenamento)
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Envie até 6 prints ou PDFs do aplicativo antigo. As imagens são processadas apenas em memória e descartadas logo após gerar a tabela de revisão.
                      </p>
                    </div>
                  </div>

                  <input
                    ref={visionInputRef}
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    onChange={handleVisionUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() => visionInputRef.current?.click()}
                    className="w-full p-8 rounded-3xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 bg-slate-50/70 dark:bg-slate-800/40 transition flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
                  >
                    {isParsing ? (
                      <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />
                    ) : (
                      <ImageIcon className="w-9 h-9 text-emerald-600" />
                    )}
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {isParsing ? 'Analisando prints com IA...' : 'Selecionar até 6 Prints, Fotos ou PDF'}
                    </p>
                    <p className="text-xs text-slate-400">
                      Formatos aceitos: PNG, JPG, WEBP ou PDF (máx. 6 MB por arquivo)
                    </p>
                  </button>
                </div>
              )}
            </>
          )}

          {step === 'review' && (
            <div className="space-y-4">
              {/* Resumo Rápido */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-200">
                    {selectedRows.length} selecionado(s)
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 font-bold text-emerald-700 dark:text-emerald-300">
                    {occupiedSelected} ocupado(s)
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 font-bold text-amber-700 dark:text-amber-300">
                    {vacantSelected} vazio(s)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addManualRow}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar linha</span>
                </button>
              </div>

              {/* Opção de Criar Acessos Automáticos */}
              {canManageUsers && loginEligible > 0 && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createLogins}
                      onChange={(e) => setCreateLogins(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-emerald-600 cursor-pointer shrink-0"
                    />
                    <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      Criar login de 1º acesso automaticamente para os {loginEligible} morador(es) com e-mail
                    </span>
                  </label>
                  {createLogins && (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                        Senha:
                      </span>
                      <input
                        type="text"
                        value={provisionalPassword}
                        onChange={(e) => setProvisionalPassword(e.target.value)}
                        className="w-32 h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-xs font-mono font-bold text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Tabela Editável */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[760px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="p-2.5 w-8">Ok</th>
                      <th className="p-2.5">Bloco</th>
                      <th className="p-2.5 w-20">Apto</th>
                      <th className="p-2.5 w-28">Situação</th>
                      <th className="p-2.5">Morador</th>
                      <th className="p-2.5 w-28">Vínculo</th>
                      <th className="p-2.5">E-mail</th>
                      <th className="p-2.5 w-28">Telefone</th>
                      <th className="p-2.5 w-10 text-center">Pet</th>
                      <th className="p-2.5 w-9" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.map((row) => {
                      const alreadyExists =
                        row.identifier.trim().length > 0 &&
                        existingKeys.has(
                          `${row.block.trim().toLowerCase()}::${row.identifier.trim().toLowerCase()}`
                        );
                      return (
                        <tr
                          key={row.tempId}
                          className={`${!row.selected ? 'opacity-50' : ''} hover:bg-slate-50/70 dark:hover:bg-slate-800/40`}
                        >
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) => updateRow(row.tempId, { selected: e.target.checked })}
                              className="w-4 h-4 accent-emerald-600 cursor-pointer"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={row.block}
                              onChange={(e) => updateRow(row.tempId, { block: e.target.value })}
                              className="w-24 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={row.identifier}
                              onChange={(e) => updateRow(row.tempId, { identifier: e.target.value })}
                              className="w-20 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                            />
                            {alreadyExists && (
                              <span className="block text-[9px] font-bold text-amber-600 mt-0.5">
                                Atualizará
                              </span>
                            )}
                          </td>
                          <td className="p-1.5">
                            <select
                              value={row.occupancyStatus}
                              onChange={(e) => {
                                const next = e.target.value as 'occupied' | 'vacant';
                                updateRow(row.tempId, {
                                  occupancyStatus: next,
                                  ownerName: next === 'vacant' ? '' : row.ownerName,
                                });
                              }}
                              className={`h-8 px-2 rounded-lg border text-[11px] font-bold ${
                                row.occupancyStatus === 'vacant'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              <option value="occupied">Ocupado</option>
                              <option value="vacant">Vazio</option>
                            </select>
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              disabled={row.occupancyStatus === 'vacant'}
                              value={row.ownerName}
                              placeholder={row.occupancyStatus === 'vacant' ? 'Sem morador' : 'Nome completo'}
                              onChange={(e) => updateRow(row.tempId, { ownerName: e.target.value })}
                              className="w-full min-w-[140px] h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs disabled:opacity-50"
                            />
                          </td>
                          <td className="p-1.5">
                            <select
                              disabled={row.occupancyStatus === 'vacant'}
                              value={row.residentType}
                              onChange={(e) =>
                                updateRow(row.tempId, {
                                  residentType: e.target.value as 'Proprietário' | 'Inquilino',
                                })
                              }
                              className="h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] disabled:opacity-50"
                            >
                              <option value="Proprietário">Proprietário</option>
                              <option value="Inquilino">Inquilino</option>
                            </select>
                          </td>
                          <td className="p-1.5">
                            <input
                              type="email"
                              disabled={row.occupancyStatus === 'vacant'}
                              value={row.email}
                              placeholder="Opcional"
                              onChange={(e) => updateRow(row.tempId, { email: e.target.value })}
                              className="w-full min-w-[140px] h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs disabled:opacity-50"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              disabled={row.occupancyStatus === 'vacant'}
                              value={row.phone}
                              onChange={(e) => updateRow(row.tempId, { phone: e.target.value })}
                              className="w-28 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs disabled:opacity-50"
                            />
                          </td>
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              disabled={row.occupancyStatus === 'vacant'}
                              checked={row.hasPet}
                              onChange={(e) => updateRow(row.tempId, { hasPet: e.target.checked })}
                              className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:opacity-40"
                            />
                          </td>
                          <td className="p-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => removeRow(row.tempId)}
                              aria-label="Remover linha"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {isSaving && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <span>Salvando unidades e acessos...</span>
                    <span>
                      {saveProgress.current} / {saveProgress.total}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all"
                      style={{
                        width: `${saveProgress.total > 0 ? Math.round((saveProgress.current / saveProgress.total) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 flex items-center justify-between gap-2.5 shrink-0">
          {step === 'review' ? (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                setStep('source');
                setStatusMessage(null);
              }}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">
              Você poderá revisar e editar tudo antes de salvar.
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              Cancelar
            </button>
            {step === 'review' && (
              <button
                type="button"
                disabled={isSaving || selectedRows.length === 0}
                onClick={handleCommitImport}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 shadow-pill inline-flex items-center gap-2 cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {isSaving
                    ? `Importando (${saveProgress.current}/${saveProgress.total})...`
                    : `Importar ${selectedRows.length} Unidade${selectedRows.length === 1 ? '' : 's'}`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
