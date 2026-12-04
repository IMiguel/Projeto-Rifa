/**
 * Code.gs — Rotas do Web App e menu administrativo.
 *
 * Regra de visibilidade: toda função global SEM "_" no final pode ser chamada
 * por qualquer visitante via google.script.run. Funções internas terminam com "_".
 */

/** Serve a interface pública da rifa. */
function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Rifa Solidária do Lázaro')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Recebe webhooks do Mercado Pago.
 * Implementação completa virá no MercadoPagoService.gs; por enquanto apenas
 * registra e responde 200 rapidamente (o MP reenvia notificações sem resposta OK).
 */
function doPost(e) {
  try {
    console.log('Webhook recebido: %s', e && e.postData ? e.postData.contents : '(vazio)');
  } catch (err) {
    console.error('Erro no doPost: %s', err);
  }
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Permite incluir Styles.html e ClientScript.html dentro do Index.html. */
function include_(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/** Cria o menu "Rifa" na planilha para o administrador. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Rifa')
    .addItem('Configurar planilha', 'setupPlanilha')
    .addToUi();
}

/**
 * Cria as abas, cabeçalhos, configurações padrão e gera os números.
 * Idempotente: não sobrescreve dados existentes.
 */
function setupPlanilha() {
  assertAdmin_();
  ensureSheets_();
  ensureDefaultConfig_();

  const config = getConfig_();
  const criados = seedNumerosIfEmpty_(Number(config.TOTAL_NUMEROS));

  const msg = criados > 0
    ? `Planilha configurada. ${criados} números gerados.`
    : 'Planilha já estava configurada. Nenhum dado foi alterado.';
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (_) { /* executado fora da planilha */ }
}

/**
 * Bloqueia funções administrativas para visitantes anônimos do Web App.
 * No Web App (executeAs: USER_DEPLOYING), o "effective user" é sempre o dono,
 * mas o "active user" de um visitante anônimo vem vazio.
 */
function assertAdmin_() {
  const active = Session.getActiveUser().getEmail();
  const owner = Session.getEffectiveUser().getEmail();
  if (!active || active !== owner) {
    throw new Error('Acesso negado.');
  }
}
