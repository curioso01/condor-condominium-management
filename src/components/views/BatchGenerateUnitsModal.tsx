import React, { useState, useMemo, useEffect } from 'react';
import { X, Building2, Layers, AlertCircle, CheckCircle2, DoorOpen } from 'lucide-react';
import { unitService } from '../../services/unitService';
import type { Unit } from '../../types/condominium';
import { PremiumSelect } from '../ui/PremiumSelect';

export interface BatchGenerateUnitsModalProps {
  isOpen: boolean;
  onClose: () => void;
  condominiumId: string;
  condominiumName: string;
  availableBlocks: string[];
  existingUnits: Unit[];
  onSuccess: (message: string) => void;
}

type NumberingPattern = 'hundreds' | 'tens' | 'sequential';

export const BatchGenerateUnitsModal: React.FC<BatchGenerateUnitsModalProps> = ({
  isOpen,
  onClose,
  condominiumId,
  condominiumName,
  availableBlocks,
  existingUnits,
  onSuccess,
}) => {
  const defaultBlock = availableBlocks[0] || 'Bloco A';
  const [useCustomBlock, setUseCustomBlock] = useState(availableBlocks.length === 0);
  const [selectedBlock, setSelectedBlock] = useState(defaultBlock);
  const [customBlockName, setCustomBlockName] = useState('');

  const [mode, setMode] = useState<'floors' | 'custom'>('floors');
  const [floorStart, setFloorStart] = useState(1);
  const [floorEnd, setFloorEnd] = useState(5);
  const [unitsPerFloor, setUnitsPerFloor] = useState(4);
  const [pattern, setPattern] = useState<NumberingPattern>('hundreds');
  const [customListText, setCustomListText] = useState('101, 102, 103, 104\n201, 202, 203, 204');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedBlock(availableBlocks[0] || 'Bloco A');
      setUseCustomBlock(availableBlocks.length === 0);
      setCustomBlockName('');
      setErrorMsg(null);
      setIsSubmitting(false);
    }
  }, [isOpen, availableBlocks]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isSubmitting, onClose]);

  const targetBlock = (useCustomBlock ? customBlockName : selectedBlock).trim() || 'Bloco A';

  const existingKeys = useMemo(() => {
    return new Set(
      existingUnits.map(
        (u) => `${u.block.trim().toLowerCase()}::${u.number.trim().toLowerCase()}`
      )
    );
  }, [existingUnits]);

  const previewUnits = useMemo(() => {
    const generated: Array<{ identifier: string; floor: number; exists: boolean }> = [];
    const seen = new Set<string>();

    if (mode === 'floors') {
      const start = Math.max(0, Math.min(60, Number(floorStart) || 1));
      const end = Math.max(start, Math.min(60, Number(floorEnd) || start));
      const perFloor = Math.max(1, Math.min(30, Number(unitsPerFloor) || 1));

      let seq = 1;
      for (let f = start; f <= end; f += 1) {
        for (let u = 1; u <= perFloor; u += 1) {
          let identifier = '';
          if (pattern === 'hundreds') {
            identifier = f === 0 ? String(u).padStart(2, '0') : `${f}${String(u).padStart(2, '0')}`;
          } else if (pattern === 'tens') {
            identifier = f === 0 ? String(u) : `${f}${u}`;
          } else {
            identifier = String(seq).padStart(2, '0');
            seq += 1;
          }
          const key = identifier.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          generated.push({
            identifier,
            floor: f,
            exists: existingKeys.has(`${targetBlock.toLowerCase()}::${key}`),
          });
        }
      }
    } else {
      const tokens = customListText
        .split(/[\r\n,;]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      for (const token of tokens) {
        const key = token.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const digits = token.replace(/\D/g, '');
        const floor = digits.length >= 3 ? parseInt(digits.slice(0, -2), 10) : 1;
        generated.push({
          identifier: token,
          floor,
          exists: existingKeys.has(`${targetBlock.toLowerCase()}::${key}`),
        });
      }
    }

    return generated.slice(0, 400);
  }, [mode, floorStart, floorEnd, unitsPerFloor, pattern, customListText, existingKeys, targetBlock]);

  const toCreateCount = previewUnits.filter((p) => !p.exists).length;
  const skippedCount = previewUnits.filter((p) => p.exists).length;

  if (!isOpen) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBlock) {
      setErrorMsg('Informe o nome do bloco ou torre.');
      return;
    }
    if (toCreateCount === 0) {
      setErrorMsg('Todas as unidades dessa pré-visualização já estão cadastradas neste bloco.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    const res = await unitService.batchCreateVacantUnits(
      condominiumId,
      previewUnits.map((u) => ({
        block: targetBlock,
        identifier: u.identifier,
        floor: u.floor,
      }))
    );

    setIsSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error.message);
      return;
    }

    const msg =
      res.skippedCount > 0
        ? `${res.createdCount} apartamento(s) vazio(s) gerado(s) em ${targetBlock} (${res.skippedCount} já existente(s) foram preservado(s) sem alteração)!`
        : `${res.createdCount} apartamento(s) vazio(s) gerado(s) com sucesso em ${targetBlock}!`;
    onSuccess(msg);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-generate-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <form
        onSubmit={handleGenerate}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden"
      >
        {/* Fixed Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200/70 dark:border-emerald-800 shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 id="batch-generate-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Gerar Apartamentos em Lote
              </h2>
              <p className="text-[11px] text-slate-400">
                {condominiumName} • Cria a estrutura completa do prédio como unidades vazias
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Fechar gerador de apartamentos"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Bloco / Torre */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                Bloco / Torre de Destino *
              </label>
              {availableBlocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUseCustomBlock((v) => !v)}
                  className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {useCustomBlock ? 'Escolher bloco existente' : '+ Digitar novo bloco'}
                </button>
              )}
            </div>

            {useCustomBlock ? (
              <input
                type="text"
                value={customBlockName}
                onChange={(e) => setCustomBlockName(e.target.value)}
                placeholder="Ex: Bloco B, Torre Sul, Edifício Guanabara..."
                className="w-full h-11 px-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                required
              />
            ) : (
              <PremiumSelect
                ariaLabel="Selecionar Bloco de Destino"
                size="md"
                value={selectedBlock}
                onChange={setSelectedBlock}
                options={availableBlocks.map((b) => ({ value: b, label: b }))}
              />
            )}
          </div>

          {/* Modo de Geração */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setMode('floors')}
              className={`py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                mode === 'floors'
                  ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Por Andares (Automático)
            </button>
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                mode === 'custom'
                  ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Lista Personalizada
            </button>
          </div>

          {mode === 'floors' ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Andar Inicial
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={floorStart}
                  onChange={(e) => setFloorStart(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Andar Final
                </label>
                <input
                  type="number"
                  min={floorStart}
                  max={60}
                  value={floorEnd}
                  onChange={(e) => setFloorEnd(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Aptos / Andar
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={unitsPerFloor}
                  onChange={(e) => setUnitsPerFloor(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Numeração
                </label>
                <PremiumSelect
                  ariaLabel="Padrão de numeração"
                  size="sm"
                  value={pattern}
                  onChange={(v) => setPattern(v as NumberingPattern)}
                  options={[
                    { value: 'hundreds', label: '101, 102, 201...' },
                    { value: 'tens', label: '11, 12, 21...' },
                    { value: 'sequential', label: '01, 02, 03...' },
                  ]}
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1.5">
                Digite ou cole os números separados por vírgula ou quebra de linha
              </label>
              <textarea
                rows={4}
                value={customListText}
                onChange={(e) => setCustomListText(e.target.value)}
                placeholder="Ex: 101, 102, 201, 202, Cobertura 01"
                className="w-full p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          {/* Pré-visualização ao Vivo */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                <DoorOpen className="w-4 h-4 text-emerald-600" />
                Pré-visualização ({previewUnits.length} no total)
              </span>
              <div className="flex items-center gap-2 text-[11px] font-bold">
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                  {toCreateCount} novo(s) vazio(s)
                </span>
                {skippedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    {skippedCount} já cadastrado(s) (preservado)
                  </span>
                )}
              </div>
            </div>

            {previewUnits.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                Ajuste os parâmetros acima para visualizar os apartamentos que serão criados.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
                {previewUnits.map((u) => (
                  <span
                    key={u.identifier}
                    title={u.exists ? 'Já existe — será preservado' : 'Será criado como vazio'}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border ${
                      u.exists
                        ? 'bg-slate-200/70 dark:bg-slate-700/60 text-slate-400 border-slate-300 dark:border-slate-600 line-through'
                        : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                    }`}
                  >
                    {u.identifier}
                  </span>
                ))}
              </div>
            )}

            <p className="text-[10px] text-slate-400">
              Apartamentos já existentes (incluindo os ocupados) nunca são sobrescritos por este gerador.
            </p>
          </div>
        </div>

        {/* Fixed Footer */}
        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting || toCreateCount === 0}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 shadow-pill inline-flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {isSubmitting
                ? 'Gerando apartamentos...'
                : `Gerar ${toCreateCount} Apartamento${toCreateCount === 1 ? '' : 's'} Vazio${toCreateCount === 1 ? '' : 's'}`}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
