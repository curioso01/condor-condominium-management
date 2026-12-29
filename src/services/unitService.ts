import { supabase, isSupabaseConfigured, isDemoSessionActive } from '../lib/supabase';
import type { Unit as DbUnit } from '../types/database.types';
import type { Unit as UIUnit } from '../types/condominium';
import { mockUnits } from './mockData';
import { auditService } from './auditService';

export interface CreateUnitInput {
  condominium_id: string;
  identifier: string;
  block: string;
  floor?: number | null;
  occupancyStatus?: 'occupied' | 'vacant';
  ownerName?: string;
  ownerEmail?: string;
  ownerPhone?: string;
  ownerCpf?: string;
  contactName?: string;
  residentType?: 'Proprietário' | 'Inquilino';
  parkingSpot?: string;
  hasPet?: boolean;
  vehicleModel?: string;
  vehiclePlate?: string;
  squareMeters?: number;
  residentsCount?: number;
}

const DEMO_UNITS_KEY_PREFIX = 'condor_demo_units_';

function loadDemoUnits(condominiumId: string): UIUnit[] {
  try {
    const raw = localStorage.getItem(`${DEMO_UNITS_KEY_PREFIX}${condominiumId}`);
    if (!raw) {
      return condominiumId === 'condo-imperial-001' ? [...mockUnits] : [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDemoUnits(condominiumId: string, units: UIUnit[]): void {
  try {
    localStorage.setItem(`${DEMO_UNITS_KEY_PREFIX}${condominiumId}`, JSON.stringify(units));
  } catch {
    // ignore storage errors in demo mode
  }
}

export function mapDbUnitToUI(dbUnit: DbUnit, extra?: Partial<CreateUnitInput>): UIUnit {
  const rawOccupancy = extra?.occupancyStatus ?? dbUnit.occupancy_status;
  const rawOwnerName = (extra?.ownerName !== undefined ? extra.ownerName : dbUnit.owner_name) || '';
  const rawContactName = (extra?.contactName !== undefined ? extra.contactName : (dbUnit as any).contact_name) || '';
  const isVacant =
    rawOccupancy === 'vacant' ||
    (!rawOwnerName.trim() && !rawContactName.trim() && rawOccupancy !== 'occupied');

  if (isVacant) {
    return {
      id: dbUnit.id,
      number: dbUnit.identifier,
      block: dbUnit.block,
      tower: dbUnit.block,
      occupancyStatus: 'vacant',
      ownerName: '',
      ownerEmail: '',
      ownerPhone: '',
      ownerCpf: '',
      contactName: 'Apartamento Vazio',
      residentType: (dbUnit.resident_type as 'Proprietário' | 'Inquilino') || 'Proprietário',
      avatarUrl: '',
      bioSyncActive: false,
      bioSyncCount: '0/0',
      financialStatus: 'Unidade Vazia',
      parkingSpot:
        extra?.parkingSpot !== undefined
          ? extra.parkingSpot
          : dbUnit.parking_spot || 'Não informada',
      hasPet: false,
      status: 'Vago',
      squareMeters: extra?.squareMeters ?? Number(dbUnit.square_meters ?? 0),
      residentsCount: 0,
      vehicleModel:
        extra?.vehicleModel !== undefined
          ? extra.vehicleModel
          : dbUnit.vehicle_model || 'Não informado',
      vehiclePlate:
        extra?.vehiclePlate !== undefined
          ? extra.vehiclePlate
          : dbUnit.vehicle_plate || '—',
      members: [],
    };
  }

  const ownerName =
    rawOwnerName.trim() ||
    `Unidade ${dbUnit.identifier} (${dbUnit.block})`;

  const residentType: 'Proprietário' | 'Inquilino' =
    extra?.residentType ||
    (dbUnit.resident_type as 'Proprietário' | 'Inquilino') ||
    'Proprietário';

  const hasPet =
    extra?.hasPet !== undefined
      ? extra.hasPet
      : dbUnit.has_pet !== undefined
      ? Boolean(dbUnit.has_pet)
      : false;

  const parkingSpot =
    extra?.parkingSpot !== undefined
      ? extra.parkingSpot
      : dbUnit.parking_spot || 'Não informada';

  return {
    id: dbUnit.id,
    number: dbUnit.identifier,
    block: dbUnit.block,
    tower: dbUnit.block,
    occupancyStatus: 'occupied',
    ownerName,
    ownerEmail: extra?.ownerEmail ?? dbUnit.owner_email ?? '',
    ownerPhone: extra?.ownerPhone ?? dbUnit.owner_phone ?? '',
    ownerCpf: extra?.ownerCpf ?? dbUnit.owner_cpf ?? '',
    contactName:
      rawContactName.trim() ||
      `${ownerName.split(' ')[0]} • ${residentType}`,
    residentType,
    avatarUrl: '',
    bioSyncActive: true,
    bioSyncCount: '1/1',
    financialStatus: 'Condomínio em Dia',
    parkingSpot,
    hasPet,
    status: 'Ativo',
    squareMeters: extra?.squareMeters ?? Number(dbUnit.square_meters ?? 0),
    residentsCount: extra?.residentsCount ?? Math.max(1, Number(dbUnit.residents_count ?? 1)),
    vehicleModel:
      extra?.vehicleModel !== undefined
        ? extra.vehicleModel
        : dbUnit.vehicle_model || 'Não informado',
    vehiclePlate:
      extra?.vehiclePlate !== undefined
        ? extra.vehiclePlate
        : dbUnit.vehicle_plate || '—',
    members: [
      {
        id: `mem-${dbUnit.id}`,
        name: ownerName,
        role: residentType,
        initials: ownerName
          .split(' ')
          .map((w) => w[0])
          .slice(0, 2)
          .join('')
          .toUpperCase(),
        bioSyncActive: true,
        isMainContact: true,
      },
    ],
  };
}

export const unitService = {
  /**
   * Busca todas as unidades de um condomínio no Supabase.
   * Quando conectado ao Supabase, retorna [] se o condomínio estiver vazio (sem mockUnits).
   */
  async getUnitsByCondominium(condominiumId: string): Promise<{
    data: UIUnit[];
    error: { message: string; code?: string } | null;
  }> {
    if (!condominiumId) {
      return { data: [], error: null };
    }

    if (isDemoSessionActive()) {
      return { data: loadDemoUnits(condominiumId), error: null };
    }

    if (!isSupabaseConfigured) {
      return { data: [], error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { data, error } = await supabase
        .from('units')
        .select('*')
        .eq('condominium_id', condominiumId)
        .order('block', { ascending: true })
        .order('identifier', { ascending: true });

      if (error) {
        return { data: [], error: { message: error.message, code: error.code } };
      }

      const mapped = ((data as DbUnit[]) || []).map((u) => mapDbUnitToUI(u));
      return { data: mapped, error: null };
    } catch (err: any) {
      return {
        data: [],
        error: { message: err?.message || 'Erro ao buscar unidades no Supabase.' },
      };
    }
  },

  /**
   * Cadastra uma nova unidade com os dados completos de morador, vaga, pet e veículo no Supabase.
   * Não retorna sucesso se o banco falhar.
   */
  async createUnit(input: CreateUnitInput): Promise<{
    data: UIUnit | null;
    error: { message: string; code?: string; isDuplicate?: boolean } | null;
  }> {
    if (isDemoSessionActive()) {
      const current = loadDemoUnits(input.condominium_id);
      const duplicate = current.some(
        (u) =>
          u.block.toLowerCase() === input.block.trim().toLowerCase() &&
          u.number.toLowerCase() === input.identifier.trim().toLowerCase()
      );
      if (duplicate) {
        return {
          data: null,
          error: {
            message: `A unidade ${input.identifier} no ${input.block} já está cadastrada neste condomínio.`,
            isDuplicate: true,
          },
        };
      }
      const demoUnit = mapDbUnitToUI(
        {
          id: `demo-unit-${Date.now()}`,
          condominium_id: input.condominium_id,
          identifier: input.identifier.trim(),
          block: input.block.trim(),
          floor: input.floor ?? null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        input
      );
      saveDemoUnits(input.condominium_id, [demoUnit, ...current]);
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { data: demoUnit, error: null };
    }

    if (!isSupabaseConfigured) {
      return {
        data: null,
        error: { message: 'Cadastro bloqueado: banco de dados Supabase não configurado.' },
      };
    }

    try {
      const isVacant = input.occupancyStatus === 'vacant';
      const extendedPayload = {
        condominium_id: input.condominium_id,
        identifier: input.identifier.trim(),
        block: input.block.trim(),
        floor: input.floor ?? null,
        occupancy_status: isVacant ? 'vacant' : 'occupied',
        owner_name: isVacant ? null : input.ownerName?.trim() || null,
        contact_name: isVacant
          ? null
          : input.ownerName?.trim()
          ? `${input.ownerName.trim().split(' ')[0]} • ${input.residentType || 'Proprietário'}`
          : null,
        owner_email: isVacant ? null : input.ownerEmail?.trim().toLowerCase() || null,
        owner_phone: isVacant ? null : input.ownerPhone?.trim() || null,
        owner_cpf: isVacant ? null : input.ownerCpf?.trim() || null,
        resident_type: input.residentType || 'Proprietário',
        parking_spot: input.parkingSpot?.trim() || null,
        has_pet: isVacant ? false : Boolean(input.hasPet),
        vehicle_model: input.vehicleModel?.trim() || null,
        vehicle_plate: input.vehiclePlate?.trim() || null,
        square_meters: input.squareMeters ?? 92,
        residents_count: isVacant ? 0 : Math.max(1, input.residentsCount ?? 1),
      };

      let { data, error } = await (supabase.from('units') as any)
        .insert(extendedPayload)
        .select('*')
        .single();

      // Caso a migration 20261104000001 ainda não tenha sido rodada (erro 42703 column does not exist),
      // tenta inserir com as colunas básicas para não quebrar antes da migration, mas ainda exigindo persistência no Supabase
      if (error && (error.code === '42703' || error.message?.includes('column'))) {
        const fallbackRes = await (supabase.from('units') as any)
          .insert({
            condominium_id: input.condominium_id,
            identifier: input.identifier.trim(),
            block: input.block.trim(),
            floor: input.floor,
          })
          .select('*')
          .single();
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error || !data) {
        const isDuplicate =
          error?.code === '23505' || error?.message?.includes('unique_condominium_unit');
        return {
          data: null,
          error: {
            message: isDuplicate
              ? `A unidade ${input.identifier} no ${input.block} já está cadastrada neste condomínio.`
              : error?.message || 'Erro ao salvar unidade no Supabase.',
            code: error?.code,
            isDuplicate,
          },
        };
      }

      const createdUI = mapDbUnitToUI(data as DbUnit, input);

      await auditService.log({
        condominiumId: input.condominium_id,
        action: 'UNIT_CREATED',
        entityTable: 'units',
        entityId: createdUI.id,
        metadata: { identifier: createdUI.number, block: createdUI.block },
      });

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { data: createdUI, error: null };
    } catch (err: any) {
      return {
        data: null,
        error: { message: err?.message || 'Erro inesperado ao salvar unidade no Supabase.' },
      };
    }
  },

  /**
   * Remove uma unidade do condomínio no Supabase.
   */
  async deleteUnit(
    unitId: string,
    condominiumId: string
  ): Promise<{
    error: { message: string } | null;
  }> {
    if (isDemoSessionActive()) {
      const current = loadDemoUnits(condominiumId);
      saveDemoUnits(
        condominiumId,
        current.filter((u) => u.id !== unitId)
      );
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { error: null };
    }

    if (!isSupabaseConfigured) {
      return { error: { message: 'Exclusão bloqueada: Supabase não configurado.' } };
    }

    try {
      const { error } = await supabase
        .from('units')
        .delete()
        .eq('id', unitId)
        .eq('condominium_id', condominiumId);

      if (error) {
        return { error: { message: error.message } };
      }

      await auditService.log({
        condominiumId,
        action: 'UNIT_DELETED',
        entityTable: 'units',
        entityId: unitId,
      });

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { error: null };
    } catch (err: any) {
      return { error: { message: err?.message || 'Erro ao excluir unidade no Supabase.' } };
    }
  },

  /**
   * Atualiza ou cadastra os dados de morador/censo de uma unidade diretamente no Supabase.
   */
  async registerOrUpdateResidentUnit(input: {
    condominium_id: string;
    identifier: string;
    block: string;
    residentName: string;
    residentType: 'Proprietário' | 'Inquilino';
    hasPet: boolean;
    phone?: string;
    cpf?: string;
    email?: string;
    parkingSpot?: string;
    vehicleModel?: string;
    vehiclePlate?: string;
    squareMeters?: number;
  }): Promise<{ data: UIUnit | null; error: { message: string } | null }> {
    const cleanIdentifier = input.identifier.replace(/\s*\(.*?\)\s*/g, '').trim() || '101';
    const cleanBlock = input.block.trim() || 'Bloco A';
    const digits = cleanIdentifier.replace(/\D/g, '');
    const inferredFloor = digits.length >= 3 ? parseInt(digits.slice(0, -2), 10) : 1;

    if (isDemoSessionActive()) {
      const current = loadDemoUnits(input.condominium_id);
      const existingIndex = current.findIndex(
        (u) =>
          u.number.toLowerCase() === cleanIdentifier.toLowerCase() &&
          u.block.toLowerCase() === cleanBlock.toLowerCase()
      );
      if (existingIndex >= 0) {
        const updatedUnit: UIUnit = {
          ...current[existingIndex],
          occupancyStatus: 'occupied',
          ownerName: input.residentName.trim(),
          ownerEmail: input.email?.trim().toLowerCase() || '',
          ownerPhone: input.phone?.trim() || '',
          ownerCpf: input.cpf?.trim() || '',
          contactName: `${input.residentName.trim().split(' ')[0]} • ${input.residentType}`,
          residentType: input.residentType,
          hasPet: input.hasPet,
          residentsCount: Math.max(1, current[existingIndex].residentsCount || 1),
          bioSyncActive: true,
          bioSyncCount: '1/1',
          financialStatus:
            current[existingIndex].financialStatus === 'Unidade Vazia'
              ? 'Condomínio em Dia'
              : current[existingIndex].financialStatus,
          status: 'Ativo',
          parkingSpot: input.parkingSpot?.trim() || current[existingIndex].parkingSpot,
          vehicleModel: input.vehicleModel?.trim() || current[existingIndex].vehicleModel,
          vehiclePlate: input.vehiclePlate?.trim() || current[existingIndex].vehiclePlate,
          members: [
            {
              id: `mem-${current[existingIndex].id}`,
              name: input.residentName.trim(),
              role: input.residentType,
              initials: input.residentName
                .trim()
                .split(' ')
                .map((w) => w[0])
                .slice(0, 2)
                .join('')
                .toUpperCase(),
              bioSyncActive: true,
              isMainContact: true,
            },
          ],
        };
        const updatedList = [...current];
        updatedList[existingIndex] = updatedUnit;
        saveDemoUnits(input.condominium_id, updatedList);
        window.dispatchEvent(new CustomEvent('condor:units-updated'));
        return { data: updatedUnit, error: null };
      }
      return this.createUnit({
        condominium_id: input.condominium_id,
        identifier: cleanIdentifier,
        block: cleanBlock,
        floor: inferredFloor,
        occupancyStatus: 'occupied',
        ownerName: input.residentName.trim(),
        ownerEmail: input.email?.trim().toLowerCase(),
        ownerPhone: input.phone?.trim(),
        ownerCpf: input.cpf?.trim(),
        residentType: input.residentType,
        hasPet: input.hasPet,
        parkingSpot: input.parkingSpot?.trim(),
        vehicleModel: input.vehicleModel?.trim(),
        vehiclePlate: input.vehiclePlate?.trim(),
        squareMeters: input.squareMeters,
      });
    }

    if (!isSupabaseConfigured) {
      return { data: null, error: { message: 'Supabase não configurado.' } };
    }

    try {
      const payload: Record<string, any> = {
        condominium_id: input.condominium_id,
        identifier: cleanIdentifier,
        block: cleanBlock,
        floor: inferredFloor,
        occupancy_status: 'occupied',
        owner_name: input.residentName.trim(),
        contact_name: `${input.residentName.trim().split(' ')[0]} • ${input.residentType}`,
        owner_email: input.email?.trim().toLowerCase() || null,
        owner_phone: input.phone?.trim() || null,
        owner_cpf: input.cpf?.trim() || null,
        resident_type: input.residentType,
        has_pet: input.hasPet,
        residents_count: 1,
      };
      if (input.parkingSpot?.trim()) payload.parking_spot = input.parkingSpot.trim();
      if (input.vehicleModel?.trim()) payload.vehicle_model = input.vehicleModel.trim();
      if (input.vehiclePlate?.trim()) payload.vehicle_plate = input.vehiclePlate.trim();
      if (input.squareMeters !== undefined && input.squareMeters > 0) {
        payload.square_meters = input.squareMeters;
      }

      const { data, error } = await (supabase.from('units') as any)
        .upsert(payload, { onConflict: 'condominium_id,block,identifier' })
        .select('*')
        .single();

      if (error || !data) {
        return {
          data: null,
          error: { message: error?.message || 'Erro ao sincronizar unidade no Supabase.' },
        };
      }

      const mapped = mapDbUnitToUI(data as DbUnit, {
        occupancyStatus: 'occupied',
        ownerName: input.residentName.trim(),
        ownerEmail: input.email?.trim().toLowerCase(),
        ownerPhone: input.phone?.trim(),
        ownerCpf: input.cpf?.trim(),
        residentType: input.residentType,
        hasPet: input.hasPet,
      });
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { data: mapped, error: null };
    } catch (err: any) {
      return {
        data: null,
        error: { message: err?.message || 'Erro ao atualizar unidade no Supabase.' },
      };
    }
  },

  /**
   * Marca uma unidade existente como Vazia / Desocupada preservando o apartamento no mapa do prédio.
   */
  async markUnitVacant(
    unitId: string,
    condominiumId: string
  ): Promise<{ error: { message: string } | null }> {
    if (isDemoSessionActive()) {
      const current = loadDemoUnits(condominiumId);
      const next = current.map((u) =>
        u.id === unitId
          ? {
              ...u,
              occupancyStatus: 'vacant' as const,
              ownerName: '',
              ownerEmail: '',
              ownerPhone: '',
              ownerCpf: '',
              contactName: 'Apartamento Vazio',
              hasPet: false,
              residentsCount: 0,
              bioSyncActive: false,
              bioSyncCount: '0/0',
              financialStatus: 'Unidade Vazia' as const,
              status: 'Vago',
              members: [],
            }
          : u
      );
      saveDemoUnits(condominiumId, next);
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { error: null };
    }

    if (!isSupabaseConfigured) {
      return { error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { error } = await (supabase.from('units') as any)
        .update({
          occupancy_status: 'vacant',
          owner_name: null,
          contact_name: null,
          owner_email: null,
          owner_phone: null,
          owner_cpf: null,
          residents_count: 0,
          has_pet: false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', unitId)
        .eq('condominium_id', condominiumId);

      if (error) {
        return { error: { message: error.message } };
      }

      await auditService.log({
        condominiumId,
        action: 'UNIT_MARKED_VACANT',
        entityTable: 'units',
        entityId: unitId,
      });

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { error: null };
    } catch (err: any) {
      return { error: { message: err?.message || 'Erro ao marcar unidade como vazia.' } };
    }
  },

  /**
   * Garante que todos os blocos informados existam na lista oficial do condomínio.
   */
  async ensureBlocksExist(condominiumId: string, blockNames: string[]): Promise<void> {
    const cleanNames = Array.from(
      new Set(blockNames.map((b) => String(b || '').trim()).filter(Boolean))
    );
    if (!condominiumId || cleanNames.length === 0 || isDemoSessionActive() || !isSupabaseConfigured) {
      return;
    }
    try {
      const { data: condo } = await (supabase.from('condominiums') as any)
        .select('blocks')
        .eq('id', condominiumId)
        .maybeSingle();
      const existing: string[] = Array.isArray(condo?.blocks) ? condo.blocks : [];
      const existingLower = new Set(existing.map((b) => String(b).trim().toLowerCase()));
      const additions = cleanNames.filter((b) => !existingLower.has(b.toLowerCase()));
      if (additions.length === 0) return;

      const merged = [...existing, ...additions].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      await (supabase.from('condominiums') as any)
        .update({ blocks: merged, updated_at: new Date().toISOString() })
        .eq('id', condominiumId);
    } catch {
      // non-fatal helper
    }
  },

  /**
   * Gera apartamentos em lote como Vazios / Sem Morador, pulando automaticamente duplicatas existentes.
   */
  async batchCreateVacantUnits(
    condominiumId: string,
    unitsToCreate: Array<{ block: string; identifier: string; floor?: number | null }>
  ): Promise<{ createdCount: number; skippedCount: number; error: { message: string } | null }> {
    if (!condominiumId || unitsToCreate.length === 0) {
      return { createdCount: 0, skippedCount: 0, error: { message: 'Nenhuma unidade para gerar.' } };
    }

    const dedupedInput: Array<{ block: string; identifier: string; floor: number | null }> = [];
    const seenInput = new Set<string>();
    for (const u of unitsToCreate) {
      const block = String(u.block || '').trim();
      const identifier = String(u.identifier || '').trim();
      if (!block || !identifier) continue;
      const key = `${block.toLowerCase()}::${identifier.toLowerCase()}`;
      if (seenInput.has(key)) continue;
      seenInput.add(key);
      const digits = identifier.replace(/\D/g, '');
      const floor =
        u.floor !== undefined && u.floor !== null
          ? u.floor
          : digits.length >= 3
          ? parseInt(digits.slice(0, -2), 10)
          : 1;
      dedupedInput.push({ block, identifier, floor });
    }

    if (isDemoSessionActive()) {
      const current = loadDemoUnits(condominiumId);
      const existingKeys = new Set(
        current.map((u) => `${u.block.toLowerCase()}::${u.number.toLowerCase()}`)
      );
      const fresh: UIUnit[] = [];
      let skippedCount = 0;
      for (const item of dedupedInput) {
        const key = `${item.block.toLowerCase()}::${item.identifier.toLowerCase()}`;
        if (existingKeys.has(key)) {
          skippedCount += 1;
          continue;
        }
        fresh.push(
          mapDbUnitToUI({
            id: `demo-vacant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            condominium_id: condominiumId,
            identifier: item.identifier,
            block: item.block,
            floor: item.floor,
            occupancy_status: 'vacant',
            owner_name: null,
            contact_name: null,
            residents_count: 0,
            has_pet: false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
        );
      }
      saveDemoUnits(condominiumId, [...fresh, ...current]);
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { createdCount: fresh.length, skippedCount, error: null };
    }

    if (!isSupabaseConfigured) {
      return { createdCount: 0, skippedCount: 0, error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { data: existingRows, error: fetchErr } = await supabase
        .from('units')
        .select('block, identifier')
        .eq('condominium_id', condominiumId);

      if (fetchErr) {
        return { createdCount: 0, skippedCount: 0, error: { message: fetchErr.message } };
      }

      const existingKeys = new Set(
        ((existingRows as Array<{ block: string; identifier: string }>) || []).map(
          (r) => `${String(r.block).trim().toLowerCase()}::${String(r.identifier).trim().toLowerCase()}`
        )
      );

      const payloadToInsert = dedupedInput
        .filter((u) => !existingKeys.has(`${u.block.toLowerCase()}::${u.identifier.toLowerCase()}`))
        .map((u) => ({
          condominium_id: condominiumId,
          block: u.block,
          identifier: u.identifier,
          floor: u.floor,
          occupancy_status: 'vacant',
          owner_name: null,
          contact_name: null,
          owner_email: null,
          owner_phone: null,
          owner_cpf: null,
          resident_type: 'Proprietário',
          has_pet: false,
          residents_count: 0,
        }));

      const skippedCount = dedupedInput.length - payloadToInsert.length;

      if (payloadToInsert.length === 0) {
        return { createdCount: 0, skippedCount, error: null };
      }

      await this.ensureBlocksExist(
        condominiumId,
        payloadToInsert.map((u) => u.block)
      );

      const chunkSize = 100;
      for (let i = 0; i < payloadToInsert.length; i += chunkSize) {
        const chunk = payloadToInsert.slice(i, i + chunkSize);
        const { error: insertErr } = await (supabase.from('units') as any).insert(chunk);
        if (insertErr) {
          return {
            createdCount: i,
            skippedCount,
            error: { message: insertErr.message },
          };
        }
      }

      await auditService.log({
        condominiumId,
        action: 'UNITS_BATCH_GENERATED',
        entityTable: 'units',
        metadata: {
          created_count: payloadToInsert.length,
          skipped_count: skippedCount,
        },
      });

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { createdCount: payloadToInsert.length, skippedCount, error: null };
    } catch (err: any) {
      return {
        createdCount: 0,
        skippedCount: 0,
        error: { message: err?.message || 'Erro ao gerar unidades em lote.' },
      };
    }
  },

  /**
   * Retorna lista consolidada de blocos/torres do condomínio (salvos no condomínio + presentes nas unidades).
   */
  getConsolidatedBlocks(condoBlocks?: string[] | null, units: UIUnit[] = []): string[] {
    const set = new Set<string>();
    (condoBlocks || []).forEach((b) => {
      const clean = String(b || '').trim();
      if (clean) set.add(clean);
    });
    units.forEach((u) => {
      const clean = String(u.block || '').trim();
      if (clean) set.add(clean);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  },

  /**
   * Adiciona um novo bloco/torre à lista oficial de blocos do condomínio no Supabase.
   */
  async addBlock(
    condominiumId: string,
    blockName: string,
    existingBlocks: string[]
  ): Promise<{ blocks: string[]; error: { message: string } | null }> {
    const clean = blockName.trim();
    if (!clean) {
      return { blocks: existingBlocks, error: { message: 'Informe o nome do bloco ou torre.' } };
    }
    if (existingBlocks.some((b) => b.toLowerCase() === clean.toLowerCase())) {
      return { blocks: existingBlocks, error: { message: `O bloco "${clean}" já está cadastrado.` } };
    }
    const nextBlocks = [...existingBlocks, clean].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    if (isDemoSessionActive()) {
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { blocks: nextBlocks, error: null };
    }

    if (!isSupabaseConfigured) {
      return { blocks: existingBlocks, error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { error } = await (supabase.from('condominiums') as any)
        .update({ blocks: nextBlocks, updated_at: new Date().toISOString() })
        .eq('id', condominiumId);

      if (error) {
        return { blocks: existingBlocks, error: { message: error.message } };
      }

      await auditService.log({
        condominiumId,
        action: 'BLOCK_CREATED',
        entityTable: 'condominiums',
        entityId: condominiumId,
        metadata: { block_name: clean },
      });

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { blocks: nextBlocks, error: null };
    } catch (err: any) {
      return {
        blocks: existingBlocks,
        error: { message: err?.message || 'Erro ao adicionar bloco no Supabase.' },
      };
    }
  },

  /**
   * Renomeia um bloco do condomínio de forma atômica (atualiza condominiums.blocks, units e condominium_members).
   */
  async renameBlock(
    condominiumId: string,
    oldName: string,
    newName: string
  ): Promise<{ blocks: string[]; unitsUpdated: number; error: { message: string } | null }> {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim();
    if (!cleanOld || !cleanNew) {
      return { blocks: [], unitsUpdated: 0, error: { message: 'Informe o novo nome do bloco.' } };
    }

    if (isDemoSessionActive()) {
      const current = loadDemoUnits(condominiumId);
      let count = 0;
      const updated = current.map((u) => {
        if (u.block.toLowerCase() === cleanOld.toLowerCase()) {
          count += 1;
          return { ...u, block: cleanNew, tower: cleanNew };
        }
        return u;
      });
      saveDemoUnits(condominiumId, updated);
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return {
        blocks: this.getConsolidatedBlocks([cleanNew], updated),
        unitsUpdated: count,
        error: null,
      };
    }

    if (!isSupabaseConfigured) {
      return { blocks: [], unitsUpdated: 0, error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { data, error } = await (supabase.rpc as any)('rename_condominium_block', {
        target_condo_id: condominiumId,
        old_block: cleanOld,
        new_block: cleanNew,
      });

      if (error) {
        return { blocks: [], unitsUpdated: 0, error: { message: error.message } };
      }

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return {
        blocks: Array.isArray(data?.blocks) ? data.blocks : [],
        unitsUpdated: Number(data?.units_updated || 0),
        error: null,
      };
    } catch (err: any) {
      return {
        blocks: [],
        unitsUpdated: 0,
        error: { message: err?.message || 'Erro ao renomear bloco.' },
      };
    }
  },

  /**
   * Remove um bloco do condomínio (opcionalmente movendo unidades para outro bloco ou removendo-as).
   */
  async deleteBlock(
    condominiumId: string,
    blockName: string,
    options?: { reassignToBlock?: string | null; deleteUnits?: boolean }
  ): Promise<{ blocks: string[]; affectedUnits: number; error: { message: string } | null }> {
    const cleanTarget = blockName.trim();
    if (!cleanTarget) {
      return { blocks: [], affectedUnits: 0, error: { message: 'Bloco não informado.' } };
    }

    if (isDemoSessionActive()) {
      const current = loadDemoUnits(condominiumId);
      let nextUnits = current;
      const affected = current.filter((u) => u.block.toLowerCase() === cleanTarget.toLowerCase()).length;
      if (options?.reassignToBlock) {
        nextUnits = current.map((u) =>
          u.block.toLowerCase() === cleanTarget.toLowerCase()
            ? { ...u, block: options.reassignToBlock!, tower: options.reassignToBlock! }
            : u
        );
      } else if (options?.deleteUnits) {
        nextUnits = current.filter((u) => u.block.toLowerCase() !== cleanTarget.toLowerCase());
      } else if (affected > 0) {
        return {
          blocks: [],
          affectedUnits: affected,
          error: { message: `Este bloco possui ${affected} unidade(s). Escolha outro bloco para mover as unidades.` },
        };
      }
      saveDemoUnits(condominiumId, nextUnits);
      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return { blocks: this.getConsolidatedBlocks([], nextUnits), affectedUnits: affected, error: null };
    }

    if (!isSupabaseConfigured) {
      return { blocks: [], affectedUnits: 0, error: { message: 'Supabase não configurado.' } };
    }

    try {
      const { data, error } = await (supabase.rpc as any)('delete_condominium_block', {
        target_condo_id: condominiumId,
        target_block: cleanTarget,
        reassign_to_block: options?.reassignToBlock || null,
        delete_units: Boolean(options?.deleteUnits),
      });

      if (error) {
        return { blocks: [], affectedUnits: 0, error: { message: error.message } };
      }

      window.dispatchEvent(new CustomEvent('condor:units-updated'));
      return {
        blocks: Array.isArray(data?.blocks) ? data.blocks : [],
        affectedUnits: Number(data?.affected_units || 0),
        error: null,
      };
    } catch (err: any) {
      return {
        blocks: [],
        affectedUnits: 0,
        error: { message: err?.message || 'Erro ao excluir bloco.' },
      };
    }
  },
};
