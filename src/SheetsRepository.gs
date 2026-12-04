/**
 * SheetsRepository.gs — Única camada que conhece a estrutura da planilha.
 * Todas as funções são internas (sufixo "_").
 */

const SHEET_NAMES = Object.freeze({
  NUMEROS: 'Numeros',
  PEDIDOS: 'Pedidos',
  CONFIG: 'Configuracoes',
});

const SHEET_HEADERS = Object.freeze({
  [SHEET_NAMES.NUMEROS]: ['numero', 'status', 'pedidoId', 'reservadoEm', 'nome', 'whatsapp'],
  [SHEET_NAMES.PEDIDOS]: ['pedidoId', 'numeros', 'valorTotal', 'status', 'paymentId', 'nome', 'whatsapp', 'criadoEm', 'pagoEm'],
  [SHEET_NAMES.CONFIG]: ['chave', 'valor'],
});

const STATUS_NUMERO = Object.freeze({
  DISPONIVEL: 'DISPONIVEL',
  RESERVADO: 'RESERVADO',
  PAGO: 'PAGO',
});

const DEFAULT_CONFIG = Object.freeze({
  TOTAL_NUMEROS: 100,
  VALOR_NUMERO: 5,
  MINUTOS_EXPIRACAO: 20,
});

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error(`Aba "${name}" não encontrada. Rode "Rifa > Configurar planilha".`);
  return sheet;
}

/** Cria as abas que faltam, com cabeçalho congelado. */
function ensureSheets_() {
  const ss = getSpreadsheet_();
  Object.keys(SHEET_HEADERS).forEach((name) => {
    let sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    if (sheet.getLastRow() === 0) {
      const headers = SHEET_HEADERS[name];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  });
}

/** Insere apenas as chaves de configuração que ainda não existem. */
function ensureDefaultConfig_() {
  const atual = getConfig_();
  const faltantes = Object.keys(DEFAULT_CONFIG)
    .filter((k) => !(k in atual))
    .map((k) => [k, DEFAULT_CONFIG[k]]);
  if (faltantes.length) {
    const sheet = getSheet_(SHEET_NAMES.CONFIG);
    sheet.getRange(sheet.getLastRow() + 1, 1, faltantes.length, 2).setValues(faltantes);
  }
}

/** Lê a aba Configuracoes como objeto { CHAVE: valor }. */
function getConfig_() {
  const sheet = getSheet_(SHEET_NAMES.CONFIG);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return {};
  return sheet.getRange(2, 1, lastRow - 1, 2).getValues()
    .filter(([chave]) => chave !== '')
    .reduce((acc, [chave, valor]) => { acc[String(chave).trim()] = valor; return acc; }, {});
}

/** Gera os números 1..total se a aba Numeros estiver vazia. Retorna quantos criou. */
function seedNumerosIfEmpty_(total) {
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error('TOTAL_NUMEROS inválido na aba Configuracoes.');
  }
  const sheet = getSheet_(SHEET_NAMES.NUMEROS);
  if (sheet.getLastRow() > 1) return 0;

  const rows = Array.from({ length: total }, (_, i) => [i + 1, STATUS_NUMERO.DISPONIVEL, '', '', '', '']);
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  return rows.length;
}

/** Retorna todos os números com status (leitura em lote: 1 chamada à planilha). */
function listNumeros_() {
  const sheet = getSheet_(SHEET_NAMES.NUMEROS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, 2).getValues()
    .map(([numero, status]) => ({ numero: Number(numero), status: String(status) }));
}
