/**
 * RifaService.gs — Regras de negócio da rifa.
 * Funções sem "_" são a API pública chamada pelo frontend via google.script.run.
 */

/**
 * Dados públicos para montar a tela.
 * Expõe apenas número e status — nunca nome/WhatsApp de outros participantes.
 */
function getRifaInfo() {
  const config = getConfig_();
  const numeros = listNumeros_().map(({ numero, status }) => ({
    numero,
    disponivel: status === STATUS_NUMERO.DISPONIVEL,
  }));
  return {
    valorNumero: Number(config.VALOR_NUMERO),
    numeros,
  };
}

// Próximos passos: reservarNumeros(), expirarReservas_() com LockService.
