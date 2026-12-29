import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { userService } from '../../services/userService';
import { unitService, type CreateUnitInput } from '../../services/unitService';
import {
  DEFAULT_SUBSINDICO_PERMISSIONS,
  SUBSINDICO_PERMISSION_OPTIONS,
  type CondominiumRole,
  type SubSindicoPermissionKey,
  type SubSindicoPermissions,
} from '../../types/database.types';
import { PremiumSelect } from '../ui/PremiumSelect';
import {
  X,
  ShieldCheck,
  UserPlus,
  AlertCircle,
  CheckCircle2,
  Lock,
  PawPrint,
  DoorOpen,
  Home,
} from 'lucide-react';

export interface CreateUnitModalProps {
  isOpen: boolean;
  onClose: () => void;
  condominiumId: string;
  condominiumName: string;
  availableBlocks?: string[];
  initialApartment?: string;
  initialBlock?: string;
  initialOccupancyMode?: 'occupied' | 'vacant';
  onUnitCreated?: (unitData: CreateUnitInput) => Promise<{ success: boolean; error?: string }>;
  onSuccess?: (message: string) => void;
}

export const CreateUnitModal: React.FC<CreateUnitModalProps> = ({
  isOpen,
  onClose,
  condominiumId,
  condominiumName,
  availableBlocks,
  initialApartment,
  initialBlock,
  initialOccupancyMode,
  onSuccess,
}) => {
  const { canManageUsers, canManageUnits, isSuperAdmin, currentRole, currentCondominium } = useAuth();
  const canCreate = canManageUsers || canManageUnits;

  const blockOptions = React.useMemo(() => {
    const base =
      availableBlocks && availableBlocks.length > 0
        ? availableBlocks
        : Array.isArray(currentCondominium?.blocks) && currentCondominium.blocks.length > 0
        ? currentCondominium.blocks
        : ['Bloco A', 'Bloco B', 'Bloco C'];
    return Array.from(new Set(base.map((b) => String(b).trim()).filter(Boolean)));
  }, [availableBlocks, currentCondominium?.blocks]);

  const [occupancyMode, setOccupancyMode] = useState<'occupied' | 'vacant'>('occupied');
  const [fullName, setFullName] = useState('');
  const [cpf, setCpf] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [initialPassword, setInitialPassword] = useState('Condor@2026');
  const [apartment, setApartment] = useState('');
  const [block, setBlock] = useState(blockOptions[0] || 'Bloco A');
  const [parkingSpot, setParkingSpot] = useState('');
  const [squareMeters, setSquareMeters] = useState('');
  const [residentType, setResidentType] = useState<'Proprietário' | 'Inquilino'>('Proprietário');
  const [hasPet, setHasPet] = useState(false);
  const [role, setRole] = useState<CondominiumRole>('morador');
  const [subPermissions, setSubPermissions] = useState<SubSindicoPermissions>({
    ...DEFAULT_SUBSINDICO_PERMISSIONS,
  });

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const modalRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    setTimeout(() => {
      initialFocusRef.current?.focus();
    }, 50);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setOccupancyMode(initialOccupancyMode || 'occupied');
      setFullName('');
      setCpf('');
      setEmail('');
      setPhone('');
      setInitialPassword('Condor@2026');
      setApartment(initialApartment || '');
      setBlock(
        initialBlock && blockOptions.includes(initialBlock)
          ? initialBlock
          : initialBlock || blockOptions[0] || 'Bloco A'
      );
      setParkingSpot('');
      setSquareMeters('');
      setResidentType('Proprietário');
      setHasPet(false);
      setRole('morador');
      setSubPermissions({ ...DEFAULT_SUBSINDICO_PERMISSIONS });
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, blockOptions, initialApartment, initialBlock, initialOccupancyMode]);

  if (!isOpen) return null;

  if (!canCreate) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
      >
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 max-w-md w-full text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto border border-amber-200 dark:border-amber-800">
            <Lock className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Acesso Restrito
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Apenas o <strong>Síndico Geral</strong>, o <strong>Super Administrador</strong> ou um <strong>Sub-Síndico autorizado</strong> possuem permissão para cadastrar novos moradores ou unidades.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-bold transition cursor-pointer"
          >
            Entendido, fechar
          </button>
        </div>
      </div>
    );
  }

  const toggleSubPermission = (key: SubSindicoPermissionKey) => {
    setSubPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) {
      setFormError('Acesso negado para cadastrar novos usuários e unidades.');
      return;
    }

    if (!apartment.trim()) {
      setFormError('Por favor, informe o número do Apartamento / Unidade.');
      return;
    }

    const condoId = condominiumId;
    const cleanBlock = block.trim() || 'Bloco A';
    const parsedSqm = squareMeters.trim() ? Number(squareMeters.replace(',', '.')) : undefined;

    // FLUXO 1: Apartamento Vazio / Desocupado (sem morador ou e-mail obrigatório)
    if (occupancyMode === 'vacant') {
      setIsSubmitting(true);
      setFormError(null);

      await unitService.ensureBlocksExist(condoId, [cleanBlock]);
      const digits = apartment.trim().replace(/\D/g, '');
      const inferredFloor = digits.length >= 3 ? parseInt(digits.slice(0, -2), 10) : 1;

      const resVacant = await unitService.createUnit({
        condominium_id: condoId,
        identifier: apartment.trim(),
        block: cleanBlock,
        floor: inferredFloor,
        occupancyStatus: 'vacant',
        parkingSpot: parkingSpot.trim() || undefined,
        squareMeters: parsedSqm && !Number.isNaN(parsedSqm) ? parsedSqm : undefined,
        residentsCount: 0,
      });

      setIsSubmitting(false);
      if (resVacant.error) {
        setFormError(resVacant.error.message);
        return;
      }

      if (onSuccess) {
        onSuccess(
          `Apartamento ${apartment.trim()} (${cleanBlock}) cadastrado como Vazio / Sem Morador!`
        );
      }
      onClose();
      return;
    }

    // FLUXO 2: Apartamento Ocupado / Com Morador
    if (!fullName.trim()) {
      setFormError('Por favor, informe o Nome Completo do morador.');
      return;
    }

    const hasEmail = Boolean(email.trim());
    if (role !== 'morador' && !hasEmail) {
      setFormError('Para perfis de Portaria, Sub-Síndico ou Síndico, informe um E-mail de acesso.');
      return;
    }

    if (hasEmail && initialPassword.trim().length > 0 && initialPassword.trim().length < 8) {
      setFormError('A senha provisória de 1º acesso deve ter no mínimo 8 caracteres.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    const formattedUnit = `${apartment.trim()} (${cleanBlock})`;
    const passwordUsed = initialPassword.trim() || 'Condor@2026';

    // 1. Provisionar acesso ao app somente se o e-mail foi informado
    let loginProvisioned = false;
    if (hasEmail && (canManageUsers || (canManageUnits && role === 'morador'))) {
      const resUser = await userService.createUser(
        {
          condominium_id: condoId,
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          cpf: cpf.trim() || undefined,
          unit_number: formattedUnit,
          block: cleanBlock,
          resident_type: residentType,
          has_pet: hasPet,
          role: role,
          permissions: role === 'subsindico' ? subPermissions : undefined,
          initial_password: passwordUsed,
        },
        currentRole
      );

      if (resUser.error) {
        setIsSubmitting(false);
        setFormError(resUser.error.message);
        return;
      }
      loginProvisioned = true;
    }

    // 2. Registrar ou atualizar a unidade (UPSERT atômico evita duplicidade/erro 23505)
    await unitService.ensureBlocksExist(condoId, [cleanBlock]);
    const resUnit = await unitService.registerOrUpdateResidentUnit({
      condominium_id: condoId,
      identifier: apartment.trim(),
      block: cleanBlock,
      residentName: fullName.trim(),
      residentType: residentType,
      hasPet: hasPet,
      phone: phone.trim() || undefined,
      cpf: cpf.trim() || undefined,
      email: email.trim() || undefined,
      parkingSpot: parkingSpot.trim() || undefined,
      squareMeters: parsedSqm && !Number.isNaN(parsedSqm) ? parsedSqm : undefined,
    });

    setIsSubmitting(false);

    if (resUnit.error) {
      setFormError(
        loginProvisioned
          ? `Usuário cadastrado, mas ocorreu um alerta ao atualizar a unidade: ${resUnit.error.message}`
          : resUnit.error.message
      );
      return;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
    }

    const successMsg = loginProvisioned
      ? `Morador ${fullName.trim()} cadastrado na unidade ${apartment.trim()} (${cleanBlock}) com acesso ao app (senha provisória: ${passwordUsed})!`
      : `Morador ${fullName.trim()} vinculado à unidade ${apartment.trim()} (${cleanBlock}) no Censo! (Sem e-mail — você poderá gerar acesso depois.)`;
    if (onSuccess) {
      onSuccess(successMsg);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-resident-modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      {/* Golden Modal Card: flex-col + max-h + overflow-hidden so scrollbar stays strictly inside body */}
      <div
        ref={modalRef}
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 z-10 overflow-hidden"
      >
        {/* Fixed Header */}
        <div className="flex items-center justify-between px-6 py-4 sm:px-7 sm:py-5 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold border border-emerald-200 dark:border-emerald-800 shrink-0">
              <UserPlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="create-resident-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  Cadastrar Novo Morador ou Unidade
                </h2>
                <span className="text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 uppercase flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  RBAC
                </span>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                {condominiumName} • Cadastro unificado de usuários, unidades e permissões
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form with scrollable body and fixed footer */}
        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 sm:px-7 space-y-4">
            {formError && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs font-medium flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {/* Seletor de Ocupação da Unidade */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setOccupancyMode('occupied');
                  setFormError(null);
                }}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  occupancyMode === 'occupied'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Home className="w-3.5 h-3.5 shrink-0" />
                <span>Ocupado (Com Morador)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOccupancyMode('vacant');
                  setFormError(null);
                }}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  occupancyMode === 'vacant'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <DoorOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Vazio / Sem Morador</span>
              </button>
            </div>

            {occupancyMode === 'vacant' ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  Cadastra o apartamento no mapa do condomínio sem morador vinculado. Você poderá clicar em <strong>&ldquo;Vincular Morador&rdquo;</strong> a qualquer momento quando for ocupado ou vendido.
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                      Apartamento / Unidade *
                    </label>
                    <input
                      ref={initialFocusRef}
                      type="text"
                      value={apartment}
                      onChange={(e) => setApartment(e.target.value)}
                      placeholder="Ex: 402 ou Cobertura 01"
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                      Bloco / Torre *
                    </label>
                    <PremiumSelect
                      ariaLabel="Selecionar Bloco ou Torre"
                      size="md"
                      value={block}
                      onChange={setBlock}
                      options={Array.from(new Set([...blockOptions, block].filter(Boolean))).map((b) => ({
                        value: b,
                        label: b,
                      }))}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                      Vaga de Garagem (opcional)
                    </label>
                    <input
                      type="text"
                      value={parkingSpot}
                      onChange={(e) => setParkingSpot(e.target.value)}
                      placeholder="Ex: G-12"
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                      Área Privativa m² (opcional)
                    </label>
                    <input
                      type="text"
                      value={squareMeters}
                      onChange={(e) => setSquareMeters(e.target.value)}
                      placeholder="Ex: 78"
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              </div>
            ) : (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Nome Completo */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Nome Completo *
                </label>
                <input
                  ref={initialFocusRef}
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ex: Beatriz Lima Duarte"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              {/* CPF */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  CPF
                </label>
                <input
                  type="text"
                  value={cpf}
                  onChange={(e) => setCpf(e.target.value)}
                  placeholder="000.000.000-00"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* E-mail */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  {role === 'morador' ? 'E-mail de Acesso (opcional)' : 'E-mail de Acesso *'}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Ex: beatriz@condor.com.br"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required={role !== 'morador'}
                />
              </div>

              {/* Telefone */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Telefone / WhatsApp
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(21) 99999-0000"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Senha Provisória de 1º Acesso */}
              {email.trim().length > 0 && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                    Senha Provisória de 1º Acesso (mín. 8 caracteres) *
                  </label>
                  <input
                    type="text"
                    minLength={8}
                    value={initialPassword}
                    onChange={(e) => setInitialPassword(e.target.value)}
                    placeholder="Ex: Condor@2026"
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Envie o e-mail e esta senha provisória ao morador/equipe para o 1º login (poderá ser alterada em Configurações → Perfil &amp; Foto).
                  </p>
                </div>
              )}

              {/* Apartamento / Unidade */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Apartamento / Unidade *
                </label>
                <input
                  type="text"
                  value={apartment}
                  onChange={(e) => setApartment(e.target.value)}
                  placeholder="Ex: 402 ou 104"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              {/* Bloco / Torre Dinâmico */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Bloco / Torre *
                </label>
                <PremiumSelect
                  ariaLabel="Selecionar Bloco ou Torre"
                  size="md"
                  value={block}
                  onChange={setBlock}
                  options={Array.from(new Set([...blockOptions, block].filter(Boolean))).map((b) => ({
                    value: b,
                    label: b,
                  }))}
                />
              </div>

              {/* Vínculo do Morador */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Vínculo do Morador *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setResidentType('Proprietário')}
                    className={`py-2 px-3 rounded-2xl text-xs font-semibold border transition text-center cursor-pointer ${
                      residentType === 'Proprietário'
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Proprietário
                  </button>
                  <button
                    type="button"
                    onClick={() => setResidentType('Inquilino')}
                    className={`py-2 px-3 rounded-2xl text-xs font-semibold border transition text-center cursor-pointer ${
                      residentType === 'Inquilino'
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Inquilino
                  </button>
                </div>
              </div>

              {/* Possui Pet (Ícone Premium PawPrint — sem emoji) */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Possui Pet / Animal de Estimação? *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHasPet(true)}
                    className={`py-2 px-3 rounded-2xl text-xs font-semibold border transition inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      hasPet
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <PawPrint className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Sim (Tem Pet)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHasPet(false)}
                    className={`py-2 px-3 rounded-2xl text-xs font-semibold border transition text-center cursor-pointer ${
                      !hasPet
                        ? 'border-slate-800 dark:border-slate-300 bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-slate-100 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Não possui
                  </button>
                </div>
              </div>
            </div>

            {/* Privilégio / Papel Concedido (RBAC) */}
            {canManageUsers && (
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-3 mt-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase">
                    Privilégio / Papel Concedido *
                  </label>
                  <span className="text-[10px] text-slate-400 font-medium">
                    Avaliação de permissões pelo Síndico
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    className={`p-2.5 rounded-xl border flex flex-col cursor-pointer transition ${
                      role === 'morador'
                        ? 'border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="create-unit-user-role"
                        value="morador"
                        checked={role === 'morador'}
                        onChange={() => setRole('morador')}
                        className="accent-emerald-600 cursor-pointer"
                      />
                      <span className="text-xs">Morador</span>
                    </div>
                    <span className="text-[10px] text-slate-400 mt-1 pl-5">Reservas, avisos, encomendas e boletos</span>
                  </label>

                  <label
                    className={`p-2.5 rounded-xl border flex flex-col cursor-pointer transition ${
                      role === 'porteiro'
                        ? 'border-sky-600 bg-sky-50/60 dark:bg-sky-950/40 text-sky-950 dark:text-sky-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="create-unit-user-role"
                        value="porteiro"
                        checked={role === 'porteiro'}
                        onChange={() => setRole('porteiro')}
                        className="accent-sky-600 cursor-pointer"
                      />
                      <span className="text-xs">Portaria &amp; Acessos</span>
                    </div>
                    <span className="text-[10px] text-slate-400 mt-1 pl-5">Guarita, encomendas, lockers e OS</span>
                  </label>

                  <label
                    className={`p-2.5 rounded-xl border flex flex-col cursor-pointer transition ${
                      role === 'subsindico'
                        ? 'border-teal-600 bg-teal-50/60 dark:bg-teal-950/40 text-teal-950 dark:text-teal-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="create-unit-user-role"
                        value="subsindico"
                        checked={role === 'subsindico'}
                        onChange={() => setRole('subsindico')}
                        className="accent-teal-600 cursor-pointer"
                      />
                      <span className="text-xs">Sub-Síndico</span>
                    </div>
                    <span className="text-[10px] text-slate-400 mt-1 pl-5">Privilégios personalizados pela síndica</span>
                  </label>

                  <label
                    className={`p-2.5 rounded-xl border flex flex-col cursor-pointer transition ${
                      role === 'sindico'
                        ? 'border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="create-unit-user-role"
                        value="sindico"
                        checked={role === 'sindico'}
                        onChange={() => setRole('sindico')}
                        className="accent-emerald-600 cursor-pointer"
                      />
                      <span className="text-xs">Síndico Geral</span>
                    </div>
                    <span className="text-[10px] text-slate-400 mt-1 pl-5">Gestão total e novos cadastros</span>
                  </label>

                  {isSuperAdmin && (
                    <label
                      className={`p-2.5 rounded-xl border flex flex-col cursor-pointer transition sm:col-span-2 ${
                        role === 'superadmin'
                          ? 'border-purple-600 bg-purple-50/60 dark:bg-purple-950/40 text-purple-950 dark:text-purple-200 font-bold'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="create-unit-user-role"
                          value="superadmin"
                          checked={role === 'superadmin'}
                          onChange={() => setRole('superadmin')}
                          className="accent-purple-600 cursor-pointer"
                        />
                        <span className="text-xs font-bold text-purple-700 dark:text-purple-300">
                          Super Administrador (Acesso Geral Multi-Condomínios)
                        </span>
                      </div>
                    </label>
                  )}
                </div>

                {/* Checklist de Privilégios do Sub-Síndico */}
                {role === 'subsindico' && (
                  <div className="pt-3 border-t border-slate-200/80 dark:border-slate-700 space-y-2">
                    <p className="text-[11px] font-bold text-teal-700 dark:text-teal-300 uppercase tracking-wider">
                      Selecione os privilégios concedidos ao Sub-Síndico:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {SUBSINDICO_PERMISSION_OPTIONS.map((opt) => (
                        <label
                          key={opt.key}
                          className={`p-2.5 rounded-xl border flex items-start gap-2 cursor-pointer transition ${
                            subPermissions[opt.key]
                              ? 'border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(subPermissions[opt.key])}
                            onChange={() => toggleSubPermission(opt.key)}
                            className="mt-0.5 w-3.5 h-3.5 rounded accent-emerald-600 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 block leading-tight">
                              {opt.label}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 leading-snug">
                              {opt.description}
                            </span>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            </>
            )}
          </div>

          {/* Fixed Footer */}
          <div className="px-6 py-4 sm:px-7 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 rounded-xl shadow-pill transition-all flex items-center gap-2 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Cadastrando no sistema...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {occupancyMode === 'vacant'
                      ? 'Cadastrar Apartamento Vazio'
                      : 'Confirmar e Cadastrar'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
