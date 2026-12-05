/**
 * MercadoPagoService.gs — Integração com a API Pix do Mercado Pago.
 * Todas as funções são internas (sufixo "_").
 * O Access Token (MP_ACCESS_TOKEN) fica SOMENTE em Script Properties.
 */

const MP_API_BASE_ = 'https://api.mercadopago.com';

function getAccessToken_() {
  const token = PropertiesService.getScriptProperties().getProperty('MP_ACCESS_TOKEN');
  if (!token || !token.trim()) {
    throw new Error('MP_ACCESS_TOKEN não configurado nas Propriedades do script.');
  }
  return token.trim();
}

/**
 * Obtém a URL pública (/exec) do Web App para receber webhooks do Mercado Pago.
 * Prioriza a propriedade WEBHOOK_URL nas Script Properties; faz fallback seguro
 * para ScriptApp.getService().getUrl() apenas se terminar com /exec.
 */
function getWebhookUrl_() {
  const propUrl = PropertiesService.getScriptProperties().getProperty('WEBHOOK_URL');
  const candidata = (propUrl && propUrl.trim()) || ScriptApp.getService().getUrl() || '';
  if (/^https:\/\/.+\/exec$/i.test(candidata)) {
    return candidata;
  }
  return '';
}

/** Valida se o MP_ACCESS_TOKEN configurado está ativo consultando /users/me. */
function testarConexaoMp_() {
  const token = getAccessToken_();
  const res = UrlFetchApp.fetch(`${MP_API_BASE_}/users/me`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const body = parseJsonSafe_(res.getContentText());
  if (code < 200 || code >= 300 || !body) {
    throw new Error(`Falha ao validar token no Mercado Pago (HTTP ${code}). Verifique MP_ACCESS_TOKEN.`);
  }

  return {
    id: body.id,
    nickname: body.nickname || '(sem apelido)',
    email: body.email || '(não informado)',
    ambiente: token.startsWith('TEST-') ? 'TESTE (Sandbox)' : 'PRODUÇÃO',
    webhookUrl: getWebhookUrl_() || '(não configurada)',
  };
}

/**
 * Cria uma cobrança Pix no endpoint /v1/payments do Mercado Pago.
 * Usa X-Idempotency-Key = pedidoId para evitar cobranças duplicadas.
 */
function criarPagamentoPix_({ pedidoId, valorTotal, descricao, nome, expiraEmDate }) {
  const token = getAccessToken_();
  const webhookUrl = getWebhookUrl_();

  const partesNome = String(nome || '').trim().split(/\s+/);
  const firstName = partesNome[0] || 'Apoiador';
  const lastName = partesNome.slice(1).join(' ') || 'Rifa';

  const payload = {
    transaction_amount: Number(valorTotal),
    description: descricao,
    payment_method_id: 'pix',
    external_reference: String(pedidoId),
    date_of_expiration: formatMpIsoDate_(expiraEmDate),
    payer: {
      email: `participante.${String(pedidoId).toLowerCase()}@rifalazaro.com`,
      first_name: firstName,
      last_name: lastName,
    },
  };

  if (webhookUrl) {
    payload.notification_url = webhookUrl;
  }

  const res = UrlFetchApp.fetch(`${MP_API_BASE_}/v1/payments`, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Idempotency-Key': String(pedidoId),
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const rawText = res.getContentText();
  const body = parseJsonSafe_(rawText);

  if (code < 200 || code >= 300 || !body) {
    console.error('Erro Mercado Pago ao criar Pix (HTTP %s) pedido %s: %s', code, pedidoId, rawText);
    throw new Error(`Mercado Pago retornou erro HTTP ${code} ao criar o Pix.`);
  }

  const txData = body.point_of_interaction && body.point_of_interaction.transaction_data;
  if (!txData || !txData.qr_code || !txData.qr_code_base64) {
    console.error('Resposta sem QR Code Pix para pedido %s: %s', pedidoId, rawText);
    throw new Error('Mercado Pago não retornou os dados do QR Code Pix.');
  }

  return {
    paymentId: String(body.id),
    status: String(body.status || ''),
    qrCode: String(txData.qr_code),
    qrCodeBase64: String(txData.qr_code_base64),
    ticketUrl: String(txData.ticket_url || ''),
  };
}

/**
 * Consulta o estado oficial de um pagamento diretamente na API do Mercado Pago.
 * Usada para validação Zero-Trust de webhooks e verificação sob demanda.
 */
function consultarPagamentoMp_(paymentId) {
  const token = getAccessToken_();
  const idLimpo = String(paymentId || '').trim();
  if (!idLimpo) throw new Error('paymentId inválido.');

  const res = UrlFetchApp.fetch(`${MP_API_BASE_}/v1/payments/${encodeURIComponent(idLimpo)}`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const rawText = res.getContentText();
  const body = parseJsonSafe_(rawText);

  if (code < 200 || code >= 300 || !body) {
    console.error('Erro ao consultar pagamento %s (HTTP %s): %s', idLimpo, code, rawText);
    throw new Error(`Erro HTTP ${code} ao consultar pagamento no Mercado Pago.`);
  }

  return {
    id: String(body.id),
    status: String(body.status || ''),
    statusDetail: String(body.status_detail || ''),
    externalReference: String(body.external_reference || '').trim(),
    transactionAmount: Number(body.transaction_amount || 0),
    dateApproved: body.date_approved ? String(body.date_approved) : '',
  };
}

/**
 * Extrai o ID do pagamento a partir dos formatos Webhook v2 ou IPN do Mercado Pago.
 * Retorna null se o evento não for relacionado a pagamento.
 */
function extrairPaymentIdDoWebhook_(e) {
  if (!e) return null;

  const params = e.parameter || {};
  const body = e.postData && e.postData.contents ? parseJsonSafe_(e.postData.contents) : null;

  // Formato Webhook v2 no body JSON: { type: "payment", data: { id: "123" } }
  if (body && body.data && body.data.id) {
    const tipo = String(body.type || '').toLowerCase();
    const acao = String(body.action || '').toLowerCase();
    if (tipo === 'payment' || acao.startsWith('payment.')) {
      return String(body.data.id).trim();
    }
  }

  // Formato Webhook v2 via query string: ?type=payment&data.id=123
  if (String(params.type || '').toLowerCase() === 'payment' && params['data.id']) {
    return String(params['data.id']).trim();
  }

  // Formato IPN legado via query string: ?topic=payment&id=123
  if (String(params.topic || '').toLowerCase() === 'payment' && params.id) {
    return String(params.id).trim();
  }

  return null;
}

/** Processa a notificação recebida no doPost(e) com verificação ativa no Mercado Pago. */
function processarNotificacaoWebhook_(e) {
  const paymentId = extrairPaymentIdDoWebhook_(e);
  if (!paymentId) {
    console.log('Webhook ignorado (não é evento de pagamento com ID).');
    return { ignorado: true };
  }

  console.log('Webhook de pagamento recebido. Validando paymentId=%s na API oficial...', paymentId);
  return sincronizarPagamentoComPlanilha_(paymentId);
}

function parseJsonSafe_(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}
