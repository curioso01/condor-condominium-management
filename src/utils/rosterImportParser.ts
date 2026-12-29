import { readSheet } from 'read-excel-file/browser';

export interface ImportedUnitRow {
  tempId: string;
  block: string;
  identifier: string;
  occupancyStatus: 'occupied' | 'vacant';
  ownerName: string;
  email: string;
  phone: string;
  cpf: string;
  residentType: 'Proprietário' | 'Inquilino';
  hasPet: boolean;
  parkingSpot: string;
  vehicleModel: string;
  vehiclePlate: string;
  selected: boolean;
  sourceNote?: string;
}

type ColumnKey =
  | 'block'
  | 'identifier'
  | 'occupancyStatus'
  | 'ownerName'
  | 'email'
  | 'phone'
  | 'cpf'
  | 'residentType'
  | 'hasPet'
  | 'parkingSpot'
  | 'vehicleModel'
  | 'vehiclePlate';

function normalizeHeader(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapHeaderToKey(header: string): ColumnKey | null {
  const h = normalizeHeader(header);
  if (!h) return null;

  if (/\b(bloco|torre|ala|edificio|predio)\b/.test(h)) return 'block';
  if (/\b(apto|apt|apartamento|unidade|numero|num|nro|casa|sala)\b/.test(h) && !/telefone|celular|whatsapp|cpf/.test(h)) {
    return 'identifier';
  }
  if (/\b(situacao|status|ocupacao|estado)\b/.test(h)) return 'occupancyStatus';
  if (/\b(e mail|email|correio)\b/.test(h)) return 'email';
  if (/\b(telefone|celular|whatsapp|fone|tel|contato)\b/.test(h)) return 'phone';
  if (/\b(cpf|documento|doc)\b/.test(h)) return 'cpf';
  if (/\b(vinculo|tipo morador|tipo|relacao|categoria|posse)\b/.test(h)) return 'residentType';
  if (/\b(pet|animal|cachorro|gato)\b/.test(h)) return 'hasPet';
  if (/\b(vaga|garagem|box|estacionamento)\b/.test(h)) return 'parkingSpot';
  if (/\b(placa)\b/.test(h)) return 'vehiclePlate';
  if (/\b(veiculo|carro|moto|modelo)\b/.test(h)) return 'vehicleModel';
  if (/\b(morador|nome|proprietario|responsavel|inquilino|titular|condomino)\b/.test(h)) {
    return 'ownerName';
  }
  return null;
}

function makeTempId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseBoolPet(raw: string): boolean {
  const v = normalizeHeader(raw);
  if (!v) return false;
  return /^(sim|s|yes|y|true|1|possui|tem|cachorro|gato|pet)/.test(v);
}

function parseResidentType(raw: string): 'Proprietário' | 'Inquilino' {
  const v = normalizeHeader(raw);
  if (/inquil|locat|alug/.test(v)) return 'Inquilino';
  return 'Proprietário';
}

function isVacantText(raw: string): boolean {
  const v = normalizeHeader(raw);
  return /vazi|vago|desocup|sem morador|vacant|disponivel|livre/.test(v);
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 5).join('\n');
  const semicolons = (sample.match(/;/g) || []).length;
  const tabs = (sample.match(/\t/g) || []).length;
  const pipes = (sample.match(/\|/g) || []).length;
  const commas = (sample.match(/,/g) || []).length;

  if (tabs >= semicolons && tabs >= pipes && tabs >= commas && tabs > 0) return '\t';
  if (semicolons >= pipes && semicolons >= commas && semicolons > 0) return ';';
  if (pipes >= commas && pipes > 0) return '|';
  return ',';
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function buildRowsFromMatrix(
  matrix: string[][],
  defaultBlock: string,
  sourceNote: string
): ImportedUnitRow[] {
  const nonEmpty = matrix
    .map((row) => row.map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some((c) => c.length > 0));

  if (nonEmpty.length === 0) return [];

  // Detecta se a primeira linha é cabeçalho
  const firstRow = nonEmpty[0];
  const mappedHeaders = firstRow.map((cell) => mapHeaderToKey(cell));
  const recognizedCount = mappedHeaders.filter(Boolean).length;
  const hasHeader = recognizedCount >= 2;

  const dataRows = hasHeader ? nonEmpty.slice(1) : nonEmpty;
  const results: ImportedUnitRow[] = [];
  const seen = new Set<string>();

  dataRows.forEach((cols, idx) => {
    const record: Partial<Record<ColumnKey, string>> = {};

    if (hasHeader) {
      mappedHeaders.forEach((key, colIdx) => {
        if (key && cols[colIdx] !== undefined && !record[key]) {
          record[key] = cols[colIdx];
        }
      });
    } else {
      // Sem cabeçalho: assume ordem padrão [Apto, Morador, E-mail, Telefone] ou [Bloco, Apto, Morador, ...]
      if (cols.length >= 2 && /^(bloco|torre|ala)\b/i.test(cols[0])) {
        record.block = cols[0];
        record.identifier = cols[1];
        record.ownerName = cols[2] || '';
        record.email = cols[3] || '';
        record.phone = cols[4] || '';
      } else {
        record.identifier = cols[0] || '';
        record.ownerName = cols[1] || '';
        record.email = cols[2] || '';
        record.phone = cols[3] || '';
      }
    }

    const rawIdentifier = String(record.identifier || '').trim();
    if (!rawIdentifier) return;

    // Se vier "Apto 101 - Bloco B" na mesma célula, separa automaticamente
    let block = String(record.block || '').trim() || defaultBlock || 'Bloco A';
    let identifier = rawIdentifier.replace(/^(apto|apt|apartamento|unidade|unid)\.?\s*/i, '').trim();

    const inlineBlockMatch = identifier.match(/\b(bloco|torre|ala)\s+([a-z0-9]+)/i);
    if (inlineBlockMatch && !record.block) {
      block = `${inlineBlockMatch[1].charAt(0).toUpperCase()}${inlineBlockMatch[1].slice(1).toLowerCase()} ${inlineBlockMatch[2].toUpperCase()}`;
      identifier = identifier.replace(inlineBlockMatch[0], '').replace(/^[-–•,\s]+|[-–•,\s]+$/g, '').trim();
    }

    if (!identifier) return;

    const dedupeKey = `${block.toLowerCase()}::${identifier.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    let ownerName = String(record.ownerName || '').trim();
    const rawStatus = String(record.occupancyStatus || '').trim();
    const isVacant = isVacantText(rawStatus) || isVacantText(ownerName) || !ownerName;
    if (isVacant) ownerName = '';

    results.push({
      tempId: makeTempId('sheet', idx),
      block,
      identifier,
      occupancyStatus: isVacant ? 'vacant' : 'occupied',
      ownerName,
      email: isVacant ? '' : String(record.email || '').trim().toLowerCase(),
      phone: isVacant ? '' : String(record.phone || '').trim(),
      cpf: isVacant ? '' : String(record.cpf || '').trim(),
      residentType: parseResidentType(record.residentType || ''),
      hasPet: isVacant ? false : parseBoolPet(record.hasPet || ''),
      parkingSpot: String(record.parkingSpot || '').trim(),
      vehicleModel: String(record.vehicleModel || '').trim(),
      vehiclePlate: String(record.vehiclePlate || '').trim().toUpperCase(),
      selected: true,
      sourceNote,
    });
  });

  return results;
}

async function readTextWithFallback(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('windows-1252').decode(buffer);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

export async function parseSpreadsheetFile(
  file: File,
  defaultBlock = 'Bloco A'
): Promise<ImportedUnitRow[]> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.xlsx')) {
    const rawRows = await readSheet(file);
    const matrix: string[][] = rawRows.map((row) =>
      row.map((cell) => {
        if (cell === null || cell === undefined) return '';
        if (cell instanceof Date) return cell.toLocaleDateString('pt-BR');
        return String(cell).trim();
      })
    );
    return buildRowsFromMatrix(matrix, defaultBlock, `Excel: ${file.name}`);
  }

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
    const text = (await readTextWithFallback(file)).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];
    const delimiter = detectDelimiter(lines);
    const matrix = lines.map((line) => splitDelimitedLine(line, delimiter));
    return buildRowsFromMatrix(matrix, defaultBlock, `Arquivo: ${file.name}`);
  }

  throw new Error('Formato não suportado. Envie um arquivo .xlsx, .csv, .tsv ou .txt.');
}

export function parsePastedRosterText(
  rawText: string,
  defaultBlock = 'Bloco A'
): ImportedUnitRow[] {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  // Se parece CSV/TSV estruturado (mesmo delimitador consistente e >= 2 colunas)
  const delimiter = detectDelimiter(lines);
  const delimitedCount = lines.filter((l) => l.includes(delimiter)).length;
  if (delimiter !== ',' && delimitedCount >= Math.max(1, Math.floor(lines.length * 0.6))) {
    const matrix = lines.map((line) => splitDelimitedLine(line, delimiter));
    const structured = buildRowsFromMatrix(matrix, defaultBlock, 'Texto estruturado');
    if (structured.length > 0) return structured;
  }

  // Parser inteligente de texto livre (WhatsApp, PDF copiado, lista informal)
  const results: ImportedUnitRow[] = [];
  const seen = new Set<string>();

  lines.forEach((line, idx) => {
    let working = line;

    // Extrai e-mail
    const emailMatch = working.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const email = emailMatch ? emailMatch[0].toLowerCase() : '';
    if (emailMatch) working = working.replace(emailMatch[0], ' ');

    // Extrai CPF
    const cpfMatch = working.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/);
    const cpf = cpfMatch ? cpfMatch[0] : '';
    if (cpfMatch) working = working.replace(cpfMatch[0], ' ');

    // Extrai telefone brasileiro
    const phoneMatch = working.match(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/);
    const phone = phoneMatch ? phoneMatch[0].trim() : '';
    if (phoneMatch) working = working.replace(phoneMatch[0], ' ');

    // Extrai Bloco / Torre
    let block = defaultBlock || 'Bloco A';
    const blockMatch = working.match(/\b(bloco|torre|ala)\s+([a-z0-9]+)\b/i);
    if (blockMatch) {
      const label = blockMatch[1].charAt(0).toUpperCase() + blockMatch[1].slice(1).toLowerCase();
      block = `${label} ${blockMatch[2].toUpperCase()}`;
      working = working.replace(blockMatch[0], ' ');
    }

    // Extrai vínculo e pet
    const residentType: 'Proprietário' | 'Inquilino' = /\b(inquilin[oa]|locat[áa]ri[oa]|aluguel)\b/i.test(working)
      ? 'Inquilino'
      : 'Proprietário';
    const hasPet = /\b(pet|cachorro|gato|cão|cao)\b/i.test(working);
    const vacantFlag = /\b(vazi[oa]|vag[oa]|desocupad[oa]|sem morador|dispon[íi]vel)\b/i.test(working);

    working = working
      .replace(/\b(propriet[áa]ri[oa]|inquilin[oa]|locat[áa]ri[oa]|aluguel|com pet|sem pet|pet|cachorro|gato|vazi[oa]|vag[oa]|desocupad[oa]|sem morador|dispon[íi]vel)\b/gi, ' ');

    // Extrai número do apartamento/unidade
    let identifier = '';
    const aptoExplicit = working.match(/\b(?:apto|apt|apartamento|unidade|unid|casa)\.?\s*([0-9]{1,4}[a-zA-Z]?)\b/i);
    if (aptoExplicit) {
      identifier = aptoExplicit[1].toUpperCase();
      working = working.replace(aptoExplicit[0], ' ');
    } else {
      const tokenParts = working
        .split(/[-–—|;,\t/]+/)
        .map((p) => p.trim())
        .filter(Boolean);
      const shortUnitIdx = tokenParts.findIndex((p) => /^[0-9]{1,4}[a-zA-Z]?$/.test(p));
      if (shortUnitIdx >= 0) {
        identifier = tokenParts[shortUnitIdx].toUpperCase();
        tokenParts.splice(shortUnitIdx, 1);
        working = tokenParts.join(' ');
      }
    }

    if (!identifier) return;

    const dedupeKey = `${block.toLowerCase()}::${identifier.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const cleanedName = working
      .replace(/[-–—|;,\t:/()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const isVacant = vacantFlag || cleanedName.length < 2;

    results.push({
      tempId: makeTempId('txt', idx),
      block,
      identifier,
      occupancyStatus: isVacant ? 'vacant' : 'occupied',
      ownerName: isVacant ? '' : cleanedName,
      email: isVacant ? '' : email,
      phone: isVacant ? '' : phone,
      cpf: isVacant ? '' : cpf,
      residentType,
      hasPet: isVacant ? false : hasPet,
      parkingSpot: '',
      vehicleModel: '',
      vehiclePlate: '',
      selected: true,
      sourceNote: 'Texto colado',
    });
  });

  return results;
}

export function downloadCondorImportTemplate(defaultBlock = 'Bloco A'): void {
  const header = [
    'Bloco',
    'Apartamento',
    'Situacao',
    'Nome do Morador',
    'Vinculo',
    'Email',
    'Telefone',
    'CPF',
    'Possui Pet',
    'Vaga',
    'Veiculo',
    'Placa',
  ];

  const rows = [
    [
      defaultBlock,
      '101',
      'Ocupado',
      'Exemplo Morador Proprietário',
      'Proprietário',
      'morador101@exemplo.com',
      '(21) 99999-0001',
      '',
      'Não',
      'G-01',
      'Hyundai HB20',
      'ABC1D23',
    ],
    [
      defaultBlock,
      '102',
      'Ocupado',
      'Exemplo Morador Inquilino',
      'Inquilino',
      'inquilino102@exemplo.com',
      '(21) 99999-0002',
      '',
      'Sim',
      'G-02',
      '',
      '',
    ],
    [
      defaultBlock,
      '103',
      'Vazio',
      '',
      'Proprietário',
      '',
      '',
      '',
      'Não',
      '',
      '',
      '',
    ],
  ];

  const csvContent =
    '\uFEFF' +
    [header, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
      .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'modelo_importacao_condor.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
