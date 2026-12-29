-- Suporte a unidades ocupadas vs. vazias e metadados de contato na migração em lote
ALTER TABLE public.units
  ADD COLUMN IF NOT EXISTS occupancy_status text NOT NULL DEFAULT 'occupied'
    CHECK (occupancy_status IN ('occupied', 'vacant')),
  ADD COLUMN IF NOT EXISTS owner_email text,
  ADD COLUMN IF NOT EXISTS owner_phone text,
  ADD COLUMN IF NOT EXISTS owner_cpf text;

-- Backfill seguro: preserva unidades com morador como 'occupied' e marca apenas as sem morador como 'vacant'
UPDATE public.units
SET occupancy_status = 'vacant',
    residents_count = 0
WHERE (owner_name IS NULL OR btrim(owner_name) = '')
  AND (contact_name IS NULL OR btrim(contact_name) = '');

-- Índice auxiliar para filtros rápidos por ocupação no condomínio
CREATE INDEX IF NOT EXISTS idx_units_condo_occupancy
  ON public.units (condominium_id, occupancy_status);
