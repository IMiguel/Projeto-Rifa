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

/** Índices base 0 das colunas da aba Numeros. */
const COL_NUMEROS = Object.freeze({
  NUMERO: 0,
  STATUS: 1,
  PEDIDO_ID: 2,
  RESERVADO_EM: 3,
  NOME: 4,
  WHATSAPP: 5,
});

/** Índices base 0 das colunas da aba Pedidos. */
const COL_PEDIDOS = Object.freeze({
  PEDIDO_ID: 0,
  NUMEROS: 1,
  VALOR_TOTAL: 2,
  STATUS: 3,
  PAYMENT_ID: 4,
  NOME: 5,
  WHATSAPP: 6,
  CRIADO_EM: 7,
  PAGO_EM: 8,
});

const STATUS_NUMERO = Object.freeze({
  DISPONIVEL: 'DISPONIVEL',
  RESERVADO: 'RESERVADO',
  PAGO: 'PAGO',
});

const STATUS_PEDIDO = Object.freeze({
  PENDENTE: 'PENDENTE',
  PAGO: 'PAGO',
  EXPIRADO: 'EXPIRADO',
  CANCELADO: 'CANCELADO',
});

const DEFAULT_CONFIG = Object.freeze({
  TOTAL_NUMEROS: 500,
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

/** Formata data no padrão ISO 8601 com o fuso do script (legível e parseável). */
function formatIsoDate_(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ssXXX");
}

/** Formata data no padrão ISO 8601 com milissegundos exigido pela API do Mercado Pago. */
function formatMpIsoDate_(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss.SSSXXX");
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

/**
 * Garante que a aba Numeros tenha todos os números de 1 até total.
 * Adiciona apenas os faltantes sem alterar nem remover números existentes.
 */
function syncNumerosTotal_(total) {
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error('TOTAL_NUMEROS inválido na aba Configuracoes.');
  }
  const sheet = getSheet_(SHEET_NAMES.NUMEROS);
  const lastRow = sheet.getLastRow();

  let ultimoNumero = 0;
  if (lastRow > 1) {
    ultimoNumero = sheet.getRange(2, 1, lastRow - 1, 1).getValues()
      .map(([n]) => Number(n))
      .reduce((max, n) => (Number.isInteger(n) && n > max ? n : max), 0);
  }

  if (ultimoNumero >= total) return 0;

  const novos = [];
  for (let n = ultimoNumero + 1; n <= total; n++) {
    novos.push([n, STATUS_NUMERO.DISPONIVEL, '', '', '', '']);
  }
  sheet.getRange(lastRow + 1, 1, novos.length, novos[0].length).setValues(novos);
  return novos.length;
}

/** Lê todas as linhas da aba Numeros em lote (1 chamada à planilha). */
function getNumerosRows_() {
  const sheet = getSheet_(SHEET_NAMES.NUMEROS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const totalCols = SHEET_HEADERS[SHEET_NAMES.NUMEROS].length;
  return sheet.getRange(2, 1, lastRow - 1, totalCols).getValues();
}

/** Grava todas as linhas da aba Numeros em lote (1 chamada à planilha). */
function saveNumerosRows_(rows) {
  if (!rows.length) return;
  const sheet = getSheet_(SHEET_NAMES.NUMEROS);
  const totalCols = SHEET_HEADERS[SHEET_NAMES.NUMEROS].length;
  const range = sheet.getRange(2, 1, rows.length, totalCols);
  sheet.getRange(2, COL_NUMEROS.PEDIDO_ID + 1, rows.length, 4).setNumberFormat('@');
  range.setValues(rows);
}

/** Lê todas as linhas da aba Pedidos em lote. */
function getPedidosRows_() {
  const sheet = getSheet_(SHEET_NAMES.PEDIDOS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const totalCols = SHEET_HEADERS[SHEET_NAMES.PEDIDOS].length;
  return sheet.getRange(2, 1, lastRow - 1, totalCols).getValues();
}

/** Converte uma linha da aba Pedidos em objeto tipado. */
function mapPedidoRow_(row, rowNumber) {
  return {
    rowNumber,
    pedidoId: String(row[COL_PEDIDOS.PEDIDO_ID]).trim(),
    numerosTexto: String(row[COL_PEDIDOS.NUMEROS]).trim(),
    valorTotal: Number(row[COL_PEDIDOS.VALOR_TOTAL]),
    status: String(row[COL_PEDIDOS.STATUS]).trim(),
    paymentId: String(row[COL_PEDIDOS.PAYMENT_ID]).trim(),
    nome: String(row[COL_PEDIDOS.NOME]).trim(),
    whatsapp: String(row[COL_PEDIDOS.WHATSAPP]).trim(),
    criadoEm: String(row[COL_PEDIDOS.CRIADO_EM]).trim(),
    pagoEm: String(row[COL_PEDIDOS.PAGO_EM]).trim(),
  };
}

/** Insere um novo pedido no final da aba Pedidos. */
function appendPedido_(pedido) {
  const sheet = getSheet_(SHEET_NAMES.PEDIDOS);
  const nextRow = sheet.getLastRow() + 1;
  const row = [
    String(pedido.pedidoId),
    String(pedido.numerosTexto),
    Number(pedido.valorTotal),
    String(pedido.status),
    String(pedido.paymentId || ''),
    String(pedido.nome),
    String(pedido.whatsapp),
    String(pedido.criadoEm),
    String(pedido.pagoEm || ''),
  ];
  const range = sheet.getRange(nextRow, 1, 1, row.length);
  sheet.getRange(nextRow, COL_PEDIDOS.PEDIDO_ID + 1, 1, 2).setNumberFormat('@');
  sheet.getRange(nextRow, COL_PEDIDOS.PAYMENT_ID + 1, 1, 5).setNumberFormat('@');
  range.setValues([row]);
}

/** Busca um pedido pelo pedidoId. Retorna null se não encontrar. */
function findPedidoById_(pedidoId) {
  const alvo = String(pedidoId || '').trim();
  if (!alvo) return null;
  const rows = getPedidosRows_();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][COL_PEDIDOS.PEDIDO_ID]).trim() === alvo) {
      return mapPedidoRow_(rows[i], i + 2);
    }
  }
  return null;
}

/** Busca um pedido pelo paymentId do Mercado Pago. Retorna null se não encontrar. */
function findPedidoByPaymentId_(paymentId) {
  const alvo = String(paymentId || '').trim();
  if (!alvo) return null;
  const rows = getPedidosRows_();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][COL_PEDIDOS.PAYMENT_ID]).trim() === alvo) {
      return mapPedidoRow_(rows[i], i + 2);
    }
  }
  return null;
}

/** Lista todos os pedidos PENDENTE que já possuem paymentId gerado. */
function listPedidosPendentesComPaymentId_() {
  const rows = getPedidosRows_();
  const resultado = [];
  for (let i = 0; i < rows.length; i++) {
    const status = String(rows[i][COL_PEDIDOS.STATUS]).trim();
    const paymentId = String(rows[i][COL_PEDIDOS.PAYMENT_ID]).trim();
    if (status === STATUS_PEDIDO.PENDENTE && paymentId) {
      resultado.push(mapPedidoRow_(rows[i], i + 2));
    }
  }
  return resultado;
}

/** Lista todos os pedidos vinculados exatamente a um WhatsApp normalizado (10-11 dígitos). */
function listPedidosByWhatsapp_(whatsappDigits) {
  const alvo = String(whatsappDigits || '').replace(/\D/g, '');
  if (!alvo) return [];
  const rows = getPedidosRows_();
  const resultado = [];

  for (let i = 0; i < rows.length; i++) {
    let tel = String(rows[i][COL_PEDIDOS.WHATSAPP] || '').replace(/\D/g, '');
    if ((tel.length === 12 || tel.length === 13) && tel.startsWith('55')) {
      tel = tel.slice(2);
    }
    if (tel === alvo) {
      resultado.push(mapPedidoRow_(rows[i], i + 2));
    }
  }
  return resultado;
}

/** Atualiza o paymentId de um pedido existente na aba Pedidos. */
function atualizarPaymentIdPedido_(pedidoId, paymentId) {
  const pedido = findPedidoById_(pedidoId);
  if (!pedido) return false;
  const sheet = getSheet_(SHEET_NAMES.PEDIDOS);
  const cell = sheet.getRange(pedido.rowNumber, COL_PEDIDOS.PAYMENT_ID + 1);
  cell.setNumberFormat('@');
  cell.setValue(String(paymentId));
  return true;
}

/**
 * Marca um pedido e todos os seus números como PAGO (deve rodar dentro do LockService).
 * Idempotente: se já estiver PAGO, não altera nada.
 */
function confirmarPagamentoNaPlanilha_(pedido, paymentId, pagoEmIso) {
  if (pedido.status === STATUS_PEDIDO.PAGO) {
    return { jaEstavaPago: true, numerosAtualizados: 0 };
  }

  const numerosRows = getNumerosRows_();
  const numerosDoPedido = new Set(
    pedido.numerosTexto
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
  );

  let marcados = 0;
  numerosRows.forEach((row) => {
    const num = Number(row[COL_NUMEROS.NUMERO]);
    const rowPedidoId = String(row[COL_NUMEROS.PEDIDO_ID]).trim();
    const rowStatus = String(row[COL_NUMEROS.STATUS]).trim();

    // Marca se já pertence ao pedidoId OU (caso raro de expiração tardia) se ainda estiver livre.
    if (rowPedidoId === pedido.pedidoId || (numerosDoPedido.has(num) && rowStatus === STATUS_NUMERO.DISPONIVEL)) {
      row[COL_NUMEROS.STATUS] = STATUS_NUMERO.PAGO;
      row[COL_NUMEROS.PEDIDO_ID] = pedido.pedidoId;
      if (!row[COL_NUMEROS.NOME]) row[COL_NUMEROS.NOME] = pedido.nome;
      if (!row[COL_NUMEROS.WHATSAPP]) row[COL_NUMEROS.WHATSAPP] = pedido.whatsapp;
      marcados++;
    }
  });

  if (marcados > 0) {
    saveNumerosRows_(numerosRows);
  }

  const pedidosSheet = getSheet_(SHEET_NAMES.PEDIDOS);
  pedidosSheet.getRange(pedido.rowNumber, COL_PEDIDOS.STATUS + 1).setValue(STATUS_PEDIDO.PAGO);
  const paymentCell = pedidosSheet.getRange(pedido.rowNumber, COL_PEDIDOS.PAYMENT_ID + 1);
  paymentCell.setNumberFormat('@');
  paymentCell.setValue(String(paymentId));
  const pagoEmCell = pedidosSheet.getRange(pedido.rowNumber, COL_PEDIDOS.PAGO_EM + 1);
  pagoEmCell.setNumberFormat('@');
  pagoEmCell.setValue(String(pagoEmIso));

  return { jaEstavaPago: false, numerosAtualizados: marcados };
}

/**
 * Desfaz uma reserva cujo Pix falhou ao ser gerado no Mercado Pago (rollback).
 * Deve rodar dentro do LockService.
 */
function cancelarReservaPorErroPix_(pedidoId) {
  const numerosRows = getNumerosRows_();
  let liberados = 0;

  numerosRows.forEach((row) => {
    const rowPedidoId = String(row[COL_NUMEROS.PEDIDO_ID]).trim();
    const rowStatus = String(row[COL_NUMEROS.STATUS]).trim();
    if (rowPedidoId === pedidoId && rowStatus === STATUS_NUMERO.RESERVADO) {
      row[COL_NUMEROS.STATUS] = STATUS_NUMERO.DISPONIVEL;
      row[COL_NUMEROS.PEDIDO_ID] = '';
      row[COL_NUMEROS.RESERVADO_EM] = '';
      row[COL_NUMEROS.NOME] = '';
      row[COL_NUMEROS.WHATSAPP] = '';
      liberados++;
    }
  });

  if (liberados > 0) {
    saveNumerosRows_(numerosRows);
  }

  const pedido = findPedidoById_(pedidoId);
  if (pedido && pedido.status === STATUS_PEDIDO.PENDENTE) {
    const pedidosSheet = getSheet_(SHEET_NAMES.PEDIDOS);
    pedidosSheet.getRange(pedido.rowNumber, COL_PEDIDOS.STATUS + 1).setValue(STATUS_PEDIDO.CANCELADO);
  }
  return liberados;
}

/** Marca como EXPIRADO os pedidos PENDENTE cujos IDs estejam em pedidoIdsSet. */
function marcarPedidosExpirados_(pedidoIdsSet) {
  if (!pedidoIdsSet || pedidoIdsSet.size === 0) return 0;
  const sheet = getSheet_(SHEET_NAMES.PEDIDOS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  const totalCols = SHEET_HEADERS[SHEET_NAMES.PEDIDOS].length;
  const rows = sheet.getRange(2, 1, lastRow - 1, totalCols).getValues();
  let atualizados = 0;

  rows.forEach((row) => {
    const pedidoId = String(row[COL_PEDIDOS.PEDIDO_ID]).trim();
    const status = String(row[COL_PEDIDOS.STATUS]).trim();
    if (pedidoIdsSet.has(pedidoId) && status === STATUS_PEDIDO.PENDENTE) {
      row[COL_PEDIDOS.STATUS] = STATUS_PEDIDO.EXPIRADO;
      atualizados++;
    }
  });

  if (atualizados > 0) {
    sheet.getRange(2, 1, rows.length, totalCols).setValues(rows);
  }
  return atualizados;
}
