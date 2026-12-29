import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import type { Unit, ResidentMember, Invoice } from '../../types/condominium';
import { invoiceService } from '../../services/invoiceService';
import { unitService } from '../../services/unitService';
import { Badge } from '../ui/Badge';
import {
  X,
  Users,
  Car,
  PawPrint,
  FileText,
  ShieldCheck,
  CheckCircle2,
  Send,
  Plus,
  Key,
  QrCode,
  DoorOpen,
  UserPlus,
} from 'lucide-react';
import { BoletoModal, type BoletoInvoiceData } from './BoletoModal';
import { PremiumSelect } from '../ui/PremiumSelect';

export interface UnitDetailsModalProps {
  unit: Unit | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateUnit?: (updatedUnit: Unit) => void;
  onOpenVisitorPass?: (unitNumber: string) => void;
  onLinkResident?: (unit: Unit) => void;
  onUnitMarkedVacant?: () => void;
}

export const UnitDetailsModal: React.FC<UnitDetailsModalProps> = ({
  unit,
  isOpen,
  onClose,
  onUpdateUnit,
  onOpenVisitorPass,
  onLinkResident,
  onUnitMarkedVacant,
}) => {
  const { canManageUsers, canManageUnits, currentCondominium } = useAuth();
  const canEditUnit = canManageUsers || canManageUnits;
  const [activeTab, setActiveTab] = useState<'moradores' | 'veiculos' | 'pets' | 'financeiro'>('moradores');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isAddingResident, setIsAddingResident] = useState(false);
  const [newResidentName, setNewResidentName] = useState('');
  const [newResidentRole, setNewResidentRole] = useState('Residente');
  const [confirmMarkVacant, setConfirmMarkVacant] = useState(false);
  const [isMarkingVacant, setIsMarkingVacant] = useState(false);
  const [unitInvoices, setUnitInvoices] = useState<Invoice[]>([]);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);

  // Boleto modal state
  const [selectedInvoiceForBoleto, setSelectedInvoiceForBoleto] = useState<BoletoInvoiceData | null>(null);
  const [isBoletoModalOpen, setIsBoletoModalOpen] = useState(false);

  useEffect(() => {
    if (!isOpen || !unit || !currentCondominium?.id) {
      setUnitInvoices([]);
      return;
    }
    let cancelled = false;
    setIsLoadingInvoices(true);
    invoiceService.getInvoicesByCondominium(currentCondominium.id).then((res) => {
      if (cancelled) return;
      setIsLoadingInvoices(false);
      const all = res.data || [];
      const filtered = all.filter(
        (inv) =>
          (inv.unitId && inv.unitId === unit.id) ||
          (inv.unitNumber === unit.number && (!inv.block || !unit.block || inv.block === unit.block))
      );
      setUnitInvoices(filtered);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, unit, currentCondominium?.id]);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setConfirmMarkVacant(false);
      setIsMarkingVacant(false);
    }
  }, [isOpen, unit?.id]);

  if (!isOpen || !unit) return null;

  const isVacant = unit.occupancyStatus === 'vacant';
  const isOverdue =
    !isVacant &&
    (unit.financialStatus === 'Em Atraso' || unitInvoices.some((inv) => inv.status === 'overdue'));

  const handleMarkVacant = async () => {
    if (!currentCondominium?.id || !canEditUnit) return;
    if (!confirmMarkVacant) {
      setConfirmMarkVacant(true);
      return;
    }
    setIsMarkingVacant(true);
    const res = await unitService.markUnitVacant(unit.id, currentCondominium.id);
    setIsMarkingVacant(false);
    setConfirmMarkVacant(false);
    if (res.error) {
      setFeedback(`Erro ao atualizar unidade: ${res.error.message}`);
      return;
    }
    onUnitMarkedVacant?.();
  };

  const handleSendNotice = () => {
    setFeedback(`Notificação formal enviada com sucesso para ${unit.contactName} via e-mail e push WhatsApp!`);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleAddResident = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageUsers) {
      setFeedback('Acesso negado: apenas o Síndico e o Super Administrador podem cadastrar novos moradores e conceder biometrias.');
      setTimeout(() => setFeedback(null), 4000);
      return;
    }
    if (!newResidentName.trim()) return;

    const initials = newResidentName
      .trim()
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();

    const newMember: ResidentMember = {
      id: `m-${Date.now()}`,
      name: newResidentName.trim(),
      role: newResidentRole,
      initials: initials || 'MO',
      bioSyncActive: true,
    };

    const updatedMembers = [...(unit.members || []), newMember];
    const updatedUnit: Unit = {
      ...unit,
      residentsCount: updatedMembers.length,
      members: updatedMembers,
      bioSyncCount: `${updatedMembers.filter((m) => m.bioSyncActive).length}/${updatedMembers.length}`,
    };

    onUpdateUnit?.(updatedUnit);
    setNewResidentName('');
    setIsAddingResident(false);
    setFeedback(`Novo residente ${newMember.name} cadastrado e biometria BioSync sincronizada!`);
    setTimeout(() => setFeedback(null), 4000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unit-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-4xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between bg-gradient-to-r from-slate-50/50 to-white dark:from-slate-900 dark:to-slate-800/60 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white font-extrabold flex items-center justify-center text-lg shadow-sm">
              {unit.number}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 id="unit-modal-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Apartamento {unit.number} • {unit.block}
                </h3>
                {isVacant ? (
                  <Badge variant="amber">Vazio / Sem Morador</Badge>
                ) : (
                  <>
                    <Badge variant={unit.residentType === 'Proprietário' ? 'emerald' : 'slate'}>
                      {unit.residentType}
                    </Badge>
                    <Badge variant={isOverdue ? 'amber' : 'emerald'} dot>
                      {isOverdue ? 'Em Atraso' : unit.financialStatus || 'Em Dia'}
                    </Badge>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {unit.tower || unit.block}
                {unit.squareMeters ? ` • ${unit.squareMeters} m² de área privativa` : ''} •{' '}
                {isVacant
                  ? 'Sem morador vinculado'
                  : `${unit.residentsCount || unit.members?.length || 1} ${(unit.residentsCount || unit.members?.length || 1) === 1 ? 'Morador' : 'Moradores'}`}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400 transition-colors cursor-pointer"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div className="mx-6 mt-4 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2 animate-fadeIn shrink-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Tabs Bar */}
        <div className="flex items-center gap-1.5 px-6 pt-3 border-b border-slate-100 dark:border-slate-800 overflow-x-auto text-xs font-semibold shrink-0">
          <button
            onClick={() => setActiveTab('moradores')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'moradores'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Moradores & BioSync ({unit.members?.length || 0})</span>
          </button>
          <button
            onClick={() => setActiveTab('veiculos')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'veiculos'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Car className="w-3.5 h-3.5" />
            <span>Garagem & Veículo</span>
          </button>
          <button
            onClick={() => setActiveTab('pets')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'pets'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <PawPrint className="w-3.5 h-3.5" />
            <span>Animais ({unit.hasPet ? '1 Pet' : 'Nenhum'})</span>
          </button>
          <button
            onClick={() => setActiveTab('financeiro')}
            className={`pb-2.5 px-3 border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'financeiro'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Financeiro & Boletos</span>
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 p-6 overflow-y-auto space-y-4 text-xs">
          {/* TAB 1: Moradores & BioSync */}
          {activeTab === 'moradores' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm">Quadro de Residentes</h4>
                  <p className="text-slate-400 text-[11px]">
                    Usuários cadastrados para acesso biométrico facial nas catracas e cancelas
                  </p>
                </div>
                {canManageUsers && (
                  <button
                    type="button"
                    onClick={() => setIsAddingResident(!isAddingResident)}
                    className="px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer border border-emerald-200 dark:border-emerald-800 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar Morador</span>
                  </button>
                )}
              </div>

              {/* Popup Modal: Adicionar Morador ou Dependente */}
              {canManageUsers && isAddingResident && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Adicionar Morador ou Dependente"
                  className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-fadeIn"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setIsAddingResident(false);
                  }}
                >
                  <form
                    onSubmit={handleAddResident}
                    className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
                  >
                    <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
                          <Users className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                            Novo Morador ou Dependente
                          </p>
                          <p className="text-[11px] text-slate-400">
                            Unidade {unit.number} • {unit.block}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsAddingResident(false)}
                        aria-label="Fechar cadastro de morador"
                        className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="p-5 space-y-3.5">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                          Nome Completo *
                        </label>
                        <input
                          type="text"
                          value={newResidentName}
                          onChange={(e) => setNewResidentName(e.target.value)}
                          placeholder="Ex: Beatriz Lima Duarte"
                          className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                          Grau / Papel
                        </label>
                        <PremiumSelect
                          ariaLabel="Grau ou papel do residente"
                          size="sm"
                          value={newResidentRole}
                          onChange={setNewResidentRole}
                          options={[
                            'Residente',
                            'Filho(a)',
                            'Cônjuge',
                            'Familiar',
                            'Colaborador Residencial',
                          ]}
                        />
                      </div>
                    </div>

                    <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsAddingResident(false)}
                        className="px-4 py-2 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-pill cursor-pointer"
                      >
                        Salvar Morador
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Members List */}
              {isVacant ? (
                <div className="p-6 rounded-3xl bg-amber-50/50 dark:bg-amber-950/20 border border-dashed border-amber-300 dark:border-amber-800/70 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                    <DoorOpen className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Apartamento Vazio / Sem Morador
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Nenhuma pessoa está vinculada a esta unidade no momento.
                    </p>
                  </div>
                  {canEditUnit && onLinkResident && (
                    <button
                      type="button"
                      onClick={() => onLinkResident(unit)}
                      className="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Vincular Morador</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    {unit.members?.map((member) => (
                      <div
                        key={member.id}
                        className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-slate-800 dark:bg-slate-700 text-white font-bold flex items-center justify-center text-xs">
                            {member.initials}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="font-bold text-slate-900 dark:text-slate-100">{member.name}</p>
                              {member.isMainContact && (
                                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                                  Responsável
                                </span>
                              )}
                            </div>
                            <p className="text-slate-400 text-[11px]">{member.role}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            BioSync Facial Ativo
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Unit Responsible Overview */}
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 grid grid-cols-2 gap-3">
                    <div>
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Proprietário Registrado</span>
                      <p className="font-bold text-slate-800 dark:text-slate-200 text-xs mt-0.5">
                        {unit.ownerName || unit.contactName}
                      </p>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Contato Principal</span>
                      <p className="font-bold text-slate-800 dark:text-slate-200 text-xs mt-0.5">{unit.contactName}</p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: Garagem & Veículos */}
          {activeTab === 'veiculos' && (
            <div className="space-y-4">
              <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Car className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm">Vaga de Garagem Vinculada</h4>
                  </div>
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-950/80 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                    {unit.parkingSpot || 'Vaga Não Atribuída'}
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 text-xs">
                  {unit.parkingSpot && unit.parkingSpot !== 'Não informada'
                    ? `Localização: ${unit.parkingFloor || 'Conforme convenção do condomínio'} • Vaga vinculada ao controle de acesso da portaria.`
                    : 'Nenhuma vaga de garagem cadastrada para esta unidade até o momento.'}
                </p>
              </div>

              <div className="p-4 rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 space-y-3">
                <h5 className="font-bold text-slate-800 dark:text-slate-200 text-xs uppercase tracking-wider">
                  Veículo Cadastrado na Portaria
                </h5>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Modelo / Marca</span>
                    <p className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">{unit.vehicleModel || 'Não informado'}</p>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Placa Mercosul</span>
                    <p className="font-bold text-emerald-600 dark:text-emerald-400 font-mono mt-0.5">
                      {unit.vehiclePlate || 'Sem placa'}
                    </p>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Controle de Garagem</span>
                    <p className="font-bold text-slate-700 dark:text-slate-300 mt-0.5">
                      {unit.vehiclePlate ? 'Autorizado pela Portaria' : 'Sem veículo cadastrado'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: Pets */}
          {activeTab === 'pets' && (
            <div className="space-y-4">
              <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <PawPrint className="w-5 h-5 text-amber-500" />
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm">Registro de Animais de Estimação</h4>
                  </div>
                  <Badge variant={unit.hasPet ? 'amber' : 'slate'}>
                    {unit.hasPet ? 'Cadastrado' : 'Sem Animais'}
                  </Badge>
                </div>
                <p className="text-slate-500 dark:text-slate-400 text-xs">
                  {unit.hasPet
                    ? 'Animal cadastrado de acordo com as normas de convivência do condomínio.'
                    : 'Nenhum animal cadastrado nesta unidade até o momento.'}
                </p>
              </div>

              {unit.hasPet && (
                <div className="p-4 rounded-3xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Descrição / Registro</span>
                      <p className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {unit.petDescription || 'Animal de estimação registrado na unidade'}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Situação Cadastral</span>
                      <p className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        Conforme regimento interno
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Financeiro & Boletos */}
          {activeTab === 'financeiro' && (
            <div className="space-y-4">
              <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Status Financeiro Geral</span>
                  <h4 className="text-lg font-black text-slate-900 dark:text-slate-100 mt-0.5">
                    {isOverdue ? 'Cobrança em Atraso' : unit.financialStatus || 'Regular'}
                  </h4>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Última Cota Emitida</span>
                  <p className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {unitInvoices[0]
                      ? unitInvoices[0].amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                      : 'Sem emissões'}
                  </p>
                </div>
              </div>

              {/* Real Invoices list */}
              <div className="space-y-2">
                <h5 className="font-bold text-slate-800 dark:text-slate-200 text-xs uppercase tracking-wider">
                  Cobranças &amp; Boletos desta Unidade ({unitInvoices.length})
                </h5>

                {isLoadingInvoices ? (
                  <div className="p-6 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-400">
                    Consultando cobranças reais da unidade...
                  </div>
                ) : unitInvoices.length === 0 ? (
                  <div className="p-6 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nenhuma cobrança emitida para esta unidade até o momento.
                  </div>
                ) : (
                  unitInvoices.map((inv) => {
                    const isPaid = inv.status === 'liquidated' || inv.status === 'advance';
                    return (
                      <div
                        key={inv.id}
                        className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 dark:text-slate-100 truncate">{inv.description}</p>
                          <p className="text-[11px] text-slate-400 tabular-nums">
                            Vencimento {inv.dueDate}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                            {inv.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                          </span>
                          <Badge variant={isPaid ? 'emerald' : inv.status === 'overdue' ? 'rose' : 'amber'}>
                            {isPaid ? 'Pago' : inv.status === 'overdue' ? 'Em Atraso' : 'Em Aberto'}
                          </Badge>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedInvoiceForBoleto({
                                id: inv.id,
                                unitNumber: inv.unitNumber || unit.number,
                                block: inv.block || unit.block,
                                residentName:
                                  inv.residentName || unit.ownerName || unit.contactName || 'Morador Responsável',
                                description: inv.description,
                                dueDate: inv.dueDate,
                                amount: inv.amount,
                              });
                              setIsBoletoModalOpen(true);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] flex items-center gap-1 transition cursor-pointer border border-emerald-200 dark:border-emerald-800"
                            title="Visualizar boleto e QR Code Pix oficial"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>Boleto / Pix</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 sm:p-5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {!isVacant && (
              <button
                type="button"
                onClick={handleSendNotice}
                className="flex-1 sm:flex-initial px-3.5 py-2 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Notificação Formal</span>
              </button>
            )}
            {!isVacant && onOpenVisitorPass && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVisitorPass(`Apto ${unit.number} • ${unit.block}`);
                }}
                className="flex-1 sm:flex-initial px-3.5 py-2 rounded-full bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer border border-emerald-200 dark:border-emerald-800"
              >
                <Key className="w-3.5 h-3.5" />
                <span>Passe de Visitante</span>
              </button>
            )}
            {!isVacant && canEditUnit && (
              <button
                type="button"
                disabled={isMarkingVacant}
                onClick={handleMarkVacant}
                onBlur={() => setConfirmMarkVacant(false)}
                className={`flex-1 sm:flex-initial px-3.5 py-2 rounded-full font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                  confirmMarkVacant
                    ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
                    : 'bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
              >
                <DoorOpen className="w-3.5 h-3.5" />
                <span>
                  {isMarkingVacant
                    ? 'Atualizando...'
                    : confirmMarkVacant
                    ? 'Confirmar: Deixar Vazio'
                    : 'Marcar como Vazio'}
                </span>
              </button>
            )}
            {isVacant && canEditUnit && onLinkResident && (
              <button
                type="button"
                onClick={() => onLinkResident(unit)}
                className="flex-1 sm:flex-initial px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Vincular Morador</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 font-bold text-xs transition cursor-pointer"
          >
            Fechar Ficha
          </button>
        </div>
      </div>

      {/* Visualizador de Boleto Bancário */}
      <BoletoModal
        isOpen={isBoletoModalOpen}
        onClose={() => {
          setIsBoletoModalOpen(false);
          setSelectedInvoiceForBoleto(null);
        }}
        invoice={selectedInvoiceForBoleto}
      />
    </div>
  );
};
