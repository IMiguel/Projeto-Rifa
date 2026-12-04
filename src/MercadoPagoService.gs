/**
 * MercadoPagoService.gs — Integração com a API Pix do Mercado Pago.
 * O Access Token fica SOMENTE em Script Properties (nunca no código ou frontend).
 */

function getAccessToken_() {
  const token = PropertiesService.getScriptProperties().getProperty('MP_ACCESS_TOKEN');
  if (!token) {
    throw new Error('MP_ACCESS_TOKEN não configurado nas Propriedades do script.');
  }
  return token;
}

// Próximos passos: criarPagamentoPix_(), consultarPagamento_(), processarWebhook_().
