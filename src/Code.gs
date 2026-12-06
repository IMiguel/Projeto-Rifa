/**
 * Code.gs — Rotas do Web App e menu administrativo.
 *
 * Regra de visibilidade: toda função global SEM "_" no final pode ser chamada
 * por qualquer visitante via google.script.run. Funções internas terminam com "_".
 */

/**
 * Serve a API JSON pública (para o frontend no GitHub Pages) ou a página HTML fallback.
 * Rotas JSON:
 *   GET ?action=info
 *   GET ?action=status&pedidoId=PED-XXXXXXXX
 *   GET ?action=meus-numeros&whatsapp=11999998888
 */
function doGet(e) {
  const action = e && e.parameter ? String(e.parameter.action || '').trim() : '';

  if (action === 'info') {
    try {
      const info = getRifaInfo();
      return jsonResponse_({
        ok: true,
        valorNumero: info.valorNumero,
        minutosExpiracao: info.minutosExpiracao,
        maxNumerosPorPedido: info.maxNumerosPorPedido,
        numeros: info.numeros,
      });
    } catch (err) {
      console.error('Erro em doGet(info): %s', err);
      return jsonResponse_({ ok: false, error: 'Não foi possível carregar os números.' });
    }
  }

  if (action === 'status') {
    try {
      const pedidoId = e.parameter.pedidoId || '';
      return jsonResponse_(verificarStatusPedido(pedidoId));
    } catch (err) {
      console.error('Erro em doGet(status): %s', err);
      return jsonResponse_({ ok: false, error: 'Erro ao consultar status do pedido.' });
    }
  }

  if (action === 'meus-numeros') {
    try {
      const whatsapp = e.parameter.whatsapp || '';
      return jsonResponse_(consultarMeusNumeros(whatsapp));
    } catch (err) {
      console.error('Erro em doGet(meus-numeros): %s', err);
      return jsonResponse_({
        ok: false,
        error: err && err.message ? err.message : 'Erro ao consultar seus números.',
      });
    }
  }

  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Mega da Miada — Rifa Solidária do Lázaro')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Recebe requisições POST tanto do frontend (action === 'reservar', enviado como
 * text/plain para evitar preflight CORS) quanto webhooks do Mercado Pago.
 */
function doPost(e) {
  try {
    const raw = e && e.postData ? e.postData.contents : '';
    const body = parseJsonSafe_(raw);

    if (body && body.action === 'reservar') {
      const resultado = reservarNumeros({
        numeros: body.numeros,
        nome: body.nome,
        whatsapp: body.whatsapp,
      });
      return jsonResponse_(resultado);
    }

    processarNotificacaoWebhook_(e);
    return jsonResponse_({ ok: true });
  } catch (err) {
    console.error('Erro no doPost: %s', err);
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : 'Erro interno ao processar requisição.',
    });
  }
}

/** Serializa um objeto como resposta JSON do Apps Script. */
function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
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
    .addSeparator()
    .addItem('Ativar expiração automática (5 min)', 'instalarTriggerExpiracao')
    .addItem('Executar expiração agora', 'executarExpiracaoManual')
    .addSeparator()
    .addItem('Testar conexão Mercado Pago', 'testarConexaoMercadoPago')
    .addItem('Verificar pagamentos pendentes', 'verificarPagamentosPendentesManual')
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
  const totalConfigurado = Number(config.TOTAL_NUMEROS);
  const criados = syncNumerosTotal_(totalConfigurado);

  const msg = criados > 0
    ? `Planilha configurada. ${criados} novo(s) número(s) gerado(s) (total: ${totalConfigurado}).`
    : `Planilha já estava configurada com ${totalConfigurado} números. Nenhum dado foi alterado.`;
  console.log(msg);
  notificarAdmin_(msg);
}

/**
 * Instala (ou reinstala sem duplicar) o gatilho periódico que roda expirarReservas()
 * a cada 5 minutos.
 */
function instalarTriggerExpiracao() {
  assertAdmin_();

  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach((trigger) => {
    if (trigger.getHandlerFunction() === 'expirarReservas') {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger('expirarReservas')
    .timeBased()
    .everyMinutes(5)
    .create();

  const msg = 'Expiração automática ativada! Reservas não pagas serão verificadas a cada 5 minutos.';
  console.log(msg);
  notificarAdmin_(msg);
}

/** Executa a limpeza de reservas vencidas imediatamente pelo menu da planilha. */
function executarExpiracaoManual() {
  assertAdmin_();
  const res = expirarReservas();
  const msg = res.liberados > 0
    ? `${res.liberados} número(s) liberado(s) e ${res.pedidosExpirados} pedido(s) expirado(s).`
    : 'Nenhuma reserva vencida encontrada no momento.';
  notificarAdmin_(msg);
}

/** Testa o MP_ACCESS_TOKEN configurado nas Script Properties. */
function testarConexaoMercadoPago() {
  assertAdmin_();
  try {
    const info = testarConexaoMp_();
    const msg =
      `Conexão OK!\n\n` +
      `Ambiente: ${info.ambiente}\n` +
      `Conta: ${info.nickname} (${info.email})\n` +
      `Webhook URL: ${info.webhookUrl}`;
    console.log(msg);
    notificarAdmin_(msg);
  } catch (err) {
    const msg = `Erro na conexão com o Mercado Pago:\n${err.message || err}`;
    console.error(msg);
    notificarAdmin_(msg);
  }
}

/** Reconcilia pedidos PENDENTE consultando o Mercado Pago (rede de segurança do admin). */
function verificarPagamentosPendentesManual() {
  assertAdmin_();
  const res = reconciliarPagamentosPendentes_();
  const msg =
    `Verificação concluída:\n` +
    `• Pedidos analisados: ${res.analisados}\n` +
    `• Novos pagamentos confirmados: ${res.confirmados}\n` +
    `• Erros de consulta: ${res.erros}`;
  console.log(msg);
  notificarAdmin_(msg);
}

/** Exibe alerta na planilha quando disponível (ignora se rodado via editor/trigger). */
function notificarAdmin_(msg) {
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (_) {
    /* executado fora da interface da planilha */
  }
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
