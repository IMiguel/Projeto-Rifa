/**
 * RifaService.gs — Regras de negócio da rifa, controle de concorrência,
 * geração de Pix e baixa automática de pagamentos.
 * Funções sem "_" são a API pública chamada pelo frontend via google.script.run
 * (ou pelo gatilho periódico do Apps Script).
 */

const LOCK_TIMEOUT_MS_ = 15000;
/** Limite máximo de números por pedido para evitar travamento abusivo da grade. */
const MAX_NUMEROS_POR_PEDIDO_ = 50;
/**
 * Folga (em minutos) além do vencimento do Pix antes de liberar os números na planilha,
 * evitando corrida caso o comprador pague no último segundo antes da expiração.
 */
const MARGEM_EXPIRACAO_MINUTOS_ = 2;

/**
 * Dados públicos para montar a tela.
 * Expõe apenas número e disponibilidade — nunca nome/WhatsApp de outros participantes.
 */
function getRifaInfo() {
  const config = getConfig_();
  const valorNumero = Number(config.VALOR_NUMERO) || DEFAULT_CONFIG.VALOR_NUMERO;
  const minutosExpiracao = Number(config.MINUTOS_EXPIRACAO) || DEFAULT_CONFIG.MINUTOS_EXPIRACAO;
  const rows = getNumerosRows_();
  const agoraMs = Date.now();

  return {
    valorNumero,
    minutosExpiracao,
    maxNumerosPorPedido: MAX_NUMEROS_POR_PEDIDO_,
    numeros: mapearNumerosPublicos_(rows, agoraMs, minutosExpiracao + MARGEM_EXPIRACAO_MINUTOS_),
  };
}

/**
 * Fluxo em 2 fases:
 * 1) Dentro do LockService (~200 ms): valida disponibilidade e reserva os números.
 * 2) Fora do LockService (~1-2 s): gera o Pix no Mercado Pago e grava o paymentId.
 * Se a geração do Pix falhar, executa rollback automático da reserva.
 *
 * @param {{ numeros: number[], nome: string, whatsapp: string }} payload
 */
function reservarNumeros(payload) {
  const dados = validarPayloadReserva_(payload);

  // Fase 1: reserva atômica dentro do LockService
  const reserva = reservarNaPlanilhaComLock_(dados);
  if (!reserva.ok) {
    return reserva;
  }

  // Fase 2: criação do Pix fora do lock (não trava outros compradores durante chamada HTTP)
  let pix;
  try {
    const descricao = `Mega da Miada (Lazaro) - ${reserva.pedidoId} (${dados.numeros.length} nº)`;
    pix = criarPagamentoPix_({
      pedidoId: reserva.pedidoId,
      valorTotal: reserva.valorTotal,
      descricao,
      nome: dados.nome,
      expiraEmDate: reserva.expiraEmDate,
    });
  } catch (err) {
    console.error('Falha ao gerar Pix para %s. Executando rollback: %s', reserva.pedidoId, err);
    reverterReservaComLock_(reserva.pedidoId);
    throw new Error('Não foi possível gerar o QR Code Pix agora. Seus números foram liberados; tente novamente em instantes.');
  }

  // Fase 3: vincula o paymentId ao pedido na planilha
  salvarPaymentIdComLock_(reserva.pedidoId, pix.paymentId);

  return {
    ok: true,
    pedidoId: reserva.pedidoId,
    paymentId: pix.paymentId,
    numeros: dados.numeros,
    numerosTexto: reserva.numerosTexto,
    valorTotal: reserva.valorTotal,
    minutosExpiracao: reserva.minutosExpiracao,
    expiraEm: reserva.expiraEm,
    qrCode: pix.qrCode,
    qrCodeBase64: pix.qrCodeBase64,
    numerosAtualizados: reserva.numerosAtualizados,
  };
}

/**
 * Permite ao comprador consultar seus próprios números (PAGO ou PENDENTE ativo)
 * informando o WhatsApp exato com DDD. Por privacidade, não expõe nome nem dados de terceiros.
 */
function consultarMeusNumeros(whatsapp) {
  let digits = String(whatsapp || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length < 10 || digits.length > 11) {
    throw new Error('Informe um WhatsApp válido com DDD (ex: (11) 99999-9999).');
  }

  const config = getConfig_();
  const minutosExpiracao = Number(config.MINUTOS_EXPIRACAO) || DEFAULT_CONFIG.MINUTOS_EXPIRACAO;
  const limiteComMargem = minutosExpiracao + MARGEM_EXPIRACAO_MINUTOS_;
  const agoraMs = Date.now();

  const encontrados = listPedidosByWhatsapp_(digits);
  const pedidosVisiveis = [];

  encontrados.forEach((pedido) => {
    let statusAtual = pedido.status;

    if (statusAtual === STATUS_PEDIDO.EXPIRADO || statusAtual === STATUS_PEDIDO.CANCELADO) {
      return;
    }

    if (statusAtual === STATUS_PEDIDO.PENDENTE) {
      // Se acabou de pagar antes do webhook, sincroniza até 2 pendentes ativos para mostrar PAGO na hora.
      if (pedido.paymentId && pedidosVisiveis.length < 5) {
        try {
          const sync = sincronizarPagamentoComPlanilha_(pedido.paymentId);
          if (sync && sync.status === STATUS_PEDIDO.PAGO) {
            statusAtual = STATUS_PEDIDO.PAGO;
          }
        } catch (err) {
          console.warn('consultarMeusNumeros: erro ao sincronizar %s: %s', pedido.pedidoId, err);
        }
      }

      // Se ainda estiver PENDENTE mas já passou do prazo de expiração, não exibe como reserva ativa.
      if (statusAtual === STATUS_PEDIDO.PENDENTE && isReservaExpirada_(pedido.criadoEm, agoraMs, limiteComMargem)) {
        return;
      }
    }

    pedidosVisiveis.push({
      pedidoId: pedido.pedidoId,
      status: statusAtual,
      numerosTexto: pedido.numerosTexto,
      valorTotal: pedido.valorTotal,
      criadoEm: pedido.criadoEm,
      pagoEm: pedido.pagoEm,
    });
  });

  // Mais recentes primeiro
  pedidosVisiveis.reverse();

  return {
    ok: true,
    pedidos: pedidosVisiveis,
  };
}

/**
 * Permite ao modal do comprador consultar se o Pix do seu pedido já foi aprovado.
 * Por privacidade, retorna apenas { ok, status } — nunca dados pessoais.
 */
function verificarStatusPedido(pedidoId) {
  const idLimpo = String(pedidoId || '').trim().toUpperCase();
  if (!/^PED-[A-Z0-9]{8}$/.test(idLimpo)) {
    return { ok: false, status: 'INVALIDO' };
  }

  const pedido = findPedidoById_(idLimpo);
  if (!pedido) {
    return { ok: false, status: 'NAO_ENCONTRADO' };
  }

  if (pedido.status !== STATUS_PEDIDO.PENDENTE) {
    return { ok: true, status: pedido.status };
  }

  if (!pedido.paymentId) {
    return { ok: true, status: STATUS_PEDIDO.PENDENTE };
  }

  try {
    const sync = sincronizarPagamentoComPlanilha_(pedido.paymentId);
    return { ok: true, status: sync.status || STATUS_PEDIDO.PENDENTE };
  } catch (err) {
    console.warn('Erro ao consultar status do pedido %s: %s', idLimpo, err);
    return { ok: true, status: STATUS_PEDIDO.PENDENTE };
  }
}

/**
 * Consulta o pagamento oficialmente no Mercado Pago e dá baixa na planilha se aprovado.
 * Usada pelo webhook doPost, pela verificação do modal e pela reconciliação manual.
 */
function sincronizarPagamentoComPlanilha_(paymentId) {
  const mp = consultarPagamentoMp_(paymentId);
  if (mp.status !== 'approved') {
    console.log('Pagamento %s ainda com status "%s" no Mercado Pago.', mp.id, mp.status);
    return { status: STATUS_PEDIDO.PENDENTE, mpStatus: mp.status };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS_)) {
    throw new Error('Lock ocupado ao confirmar pagamento; tente novamente.');
  }

  try {
    const pedido = (mp.externalReference && findPedidoById_(mp.externalReference))
      || findPedidoByPaymentId_(mp.id);

    if (!pedido) {
      console.warn('Pagamento aprovado (%s) sem pedido correspondente (ref=%s).', mp.id, mp.externalReference);
      return { status: 'NAO_ENCONTRADO', paymentId: mp.id };
    }

    if (pedido.status === STATUS_PEDIDO.PAGO) {
      return { status: STATUS_PEDIDO.PAGO, pedidoId: pedido.pedidoId, jaEstavaPago: true };
    }

    // Validação antifraude: garante que o valor efetivamente pago cobre o valor do pedido.
    if (mp.transactionAmount + 0.001 < pedido.valorTotal) {
      console.error(
        'ALERTA: valor pago (%s) menor que valor do pedido %s (%s). Baixa bloqueada.',
        mp.transactionAmount,
        pedido.pedidoId,
        pedido.valorTotal
      );
      return { status: STATUS_PEDIDO.PENDENTE, motivo: 'VALOR_DIVERGENTE' };
    }

    const pagoEmDate = mp.dateApproved ? new Date(mp.dateApproved) : new Date();
    const pagoEmIso = formatIsoDate_(Number.isNaN(pagoEmDate.getTime()) ? new Date() : pagoEmDate);

    const resultado = confirmarPagamentoNaPlanilha_(pedido, mp.id, pagoEmIso);
    SpreadsheetApp.flush();

    console.log(
      'Pagamento confirmado! pedido=%s paymentId=%s numerosAtualizados=%s',
      pedido.pedidoId,
      mp.id,
      resultado.numerosAtualizados
    );
    return { status: STATUS_PEDIDO.PAGO, pedidoId: pedido.pedidoId, atualizado: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Reconcilia todos os pedidos PENDENTE que possuem paymentId consultando o Mercado Pago.
 * Acionável pelo menu administrativo caso algum webhook tenha atrasado.
 */
function reconciliarPagamentosPendentes_() {
  const pendentes = listPedidosPendentesComPaymentId_();
  let confirmados = 0;
  let erros = 0;

  pendentes.forEach((pedido) => {
    try {
      const res = sincronizarPagamentoComPlanilha_(pedido.paymentId);
      if (res.status === STATUS_PEDIDO.PAGO && res.atualizado) {
        confirmados++;
      }
    } catch (err) {
      erros++;
      console.error('Erro ao reconciliar pedido %s: %s', pedido.pedidoId, err);
    }
  });

  return { analisados: pendentes.length, confirmados, erros };
}

/**
 * Libera automaticamente reservas cujo tempo limite (+ margem) expirou.
 * Executada por gatilho (Trigger) periódico a cada 5 minutos.
 */
function expirarReservas() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS_)) {
    console.warn('expirarReservas: lock ocupado, tentando no próximo ciclo.');
    return { liberados: 0, pedidosExpirados: 0 };
  }

  try {
    const config = getConfig_();
    const minutosExpiracao = Number(config.MINUTOS_EXPIRACAO) || DEFAULT_CONFIG.MINUTOS_EXPIRACAO;
    const limiteComMargem = minutosExpiracao + MARGEM_EXPIRACAO_MINUTOS_;
    const rows = getNumerosRows_();
    const limpeza = limparReservasExpiradasEmMemoria_(rows, Date.now(), limiteComMargem);

    if (limpeza.liberados > 0) {
      saveNumerosRows_(rows);
      const pedidosAtualizados = marcarPedidosExpirados_(limpeza.pedidosExpirados);
      SpreadsheetApp.flush();
      console.log(
        'expirarReservas: %s número(s) liberado(s) e %s pedido(s) marcado(s) como EXPIRADO.',
        limpeza.liberados,
        pedidosAtualizados
      );
      return { liberados: limpeza.liberados, pedidosExpirados: pedidosAtualizados };
    }

    return { liberados: 0, pedidosExpirados: 0 };
  } finally {
    lock.releaseLock();
  }
}

/** Fase 1 da reserva: valida disponibilidade e grava RESERVADO + pedido PENDENTE dentro do lock. */
function reservarNaPlanilhaComLock_(dados) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS_)) {
    throw new Error('Muitas pessoas reservando ao mesmo tempo. Tente novamente em alguns segundos.');
  }

  try {
    const config = getConfig_();
    const valorNumero = Number(config.VALOR_NUMERO) || DEFAULT_CONFIG.VALOR_NUMERO;
    const minutosExpiracao = Number(config.MINUTOS_EXPIRACAO) || DEFAULT_CONFIG.MINUTOS_EXPIRACAO;
    const limiteComMargem = minutosExpiracao + MARGEM_EXPIRACAO_MINUTOS_;

    const rows = getNumerosRows_();
    const agora = new Date();
    const agoraMs = agora.getTime();

    const limpeza = limparReservasExpiradasEmMemoria_(rows, agoraMs, limiteComMargem);

    const indicePorNumero = new Map();
    rows.forEach((row, idx) => {
      indicePorNumero.set(Number(row[COL_NUMEROS.NUMERO]), idx);
    });

    const indisponiveis = [];
    dados.numeros.forEach((num) => {
      const idx = indicePorNumero.get(num);
      if (idx === undefined) {
        indisponiveis.push(num);
        return;
      }
      const status = String(rows[idx][COL_NUMEROS.STATUS]).trim();
      if (status !== STATUS_NUMERO.DISPONIVEL) {
        indisponiveis.push(num);
      }
    });

    if (indisponiveis.length > 0) {
      if (limpeza.liberados > 0) {
        saveNumerosRows_(rows);
        marcarPedidosExpirados_(limpeza.pedidosExpirados);
        SpreadsheetApp.flush();
      }
      return {
        ok: false,
        motivo: 'INDISPONIVEL',
        numerosIndisponiveis: indisponiveis,
        numerosAtualizados: mapearNumerosPublicos_(rows, agoraMs, limiteComMargem),
      };
    }

    const pedidoId = 'PED-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const criadoEm = formatIsoDate_(agora);
    const expiraEmDate = new Date(agoraMs + minutosExpiracao * 60 * 1000);
    const expiraEm = formatIsoDate_(expiraEmDate);
    const valorTotal = Math.round(dados.numeros.length * valorNumero * 100) / 100;

    const maiorNumero = rows.length ? Number(rows[rows.length - 1][COL_NUMEROS.NUMERO]) : 0;
    const digitos = Math.max(2, String(maiorNumero).length);
    const numerosTexto = dados.numeros
      .map((n) => String(n).padStart(digitos, '0'))
      .join(', ');

    dados.numeros.forEach((num) => {
      const row = rows[indicePorNumero.get(num)];
      row[COL_NUMEROS.STATUS] = STATUS_NUMERO.RESERVADO;
      row[COL_NUMEROS.PEDIDO_ID] = pedidoId;
      row[COL_NUMEROS.RESERVADO_EM] = criadoEm;
      row[COL_NUMEROS.NOME] = dados.nome;
      row[COL_NUMEROS.WHATSAPP] = dados.whatsapp;
    });

    saveNumerosRows_(rows);
    appendPedido_({
      pedidoId,
      numerosTexto,
      valorTotal,
      status: STATUS_PEDIDO.PENDENTE,
      paymentId: '',
      nome: dados.nome,
      whatsapp: dados.whatsapp,
      criadoEm,
      pagoEm: '',
    });
    marcarPedidosExpirados_(limpeza.pedidosExpirados);
    SpreadsheetApp.flush();

    return {
      ok: true,
      pedidoId,
      numerosTexto,
      valorTotal,
      minutosExpiracao,
      expiraEm,
      expiraEmDate,
      numerosAtualizados: mapearNumerosPublicos_(rows, agoraMs, limiteComMargem),
    };
  } finally {
    lock.releaseLock();
  }
}

function salvarPaymentIdComLock_(pedidoId, paymentId) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS_)) {
    console.warn('Lock ocupado ao gravar paymentId %s do pedido %s.', paymentId, pedidoId);
    return;
  }
  try {
    atualizarPaymentIdPedido_(pedidoId, paymentId);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function reverterReservaComLock_(pedidoId) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS_)) {
    console.error('Não foi possível adquirir lock para rollback do pedido %s.', pedidoId);
    return;
  }
  try {
    cancelarReservaPorErroPix_(pedidoId);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** Valida e normaliza os dados enviados pelo formulário antes de adquirir o lock. */
function validarPayloadReserva_(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Dados da reserva inválidos.');
  }

  if (!Array.isArray(payload.numeros) || payload.numeros.length === 0) {
    throw new Error('Selecione pelo menos um número para reservar.');
  }

  const numerosUnicos = Array.from(new Set(payload.numeros.map(Number)))
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);

  if (numerosUnicos.length === 0 || numerosUnicos.length !== new Set(payload.numeros).size) {
    throw new Error('Lista de números inválida.');
  }

  if (numerosUnicos.length > MAX_NUMEROS_POR_PEDIDO_) {
    throw new Error(`Você pode reservar no máximo ${MAX_NUMEROS_POR_PEDIDO_} números por pedido.`);
  }

  const nome = String(payload.nome || '').trim().replace(/\s+/g, ' ');
  if (nome.length < 3 || nome.length > 100) {
    throw new Error('Informe seu nome completo (mínimo 3 caracteres).');
  }

  let digits = String(payload.whatsapp || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length < 10 || digits.length > 11) {
    throw new Error('Informe um WhatsApp válido com DDD (ex: 11 99999-9999).');
  }

  return { numeros: numerosUnicos, nome, whatsapp: digits };
}

/** Verifica se um timestamp de reserva já ultrapassou o limite em minutos. */
function isReservaExpirada_(reservadoEm, agoraMs, minutosLimite) {
  if (!reservadoEm) return false;
  const ts = reservadoEm instanceof Date ? reservadoEm.getTime() : Date.parse(String(reservadoEm));
  if (Number.isNaN(ts)) return false;
  return (agoraMs - ts) >= minutosLimite * 60 * 1000;
}

/** Percorre as linhas em memória e limpa reservas vencidas (sem tocar na planilha ainda). */
function limparReservasExpiradasEmMemoria_(rows, agoraMs, minutosLimite) {
  const pedidosExpirados = new Set();
  let liberados = 0;

  rows.forEach((row) => {
    const status = String(row[COL_NUMEROS.STATUS]).trim();
    if (status === STATUS_NUMERO.RESERVADO && isReservaExpirada_(row[COL_NUMEROS.RESERVADO_EM], agoraMs, minutosLimite)) {
      const pedidoId = String(row[COL_NUMEROS.PEDIDO_ID]).trim();
      if (pedidoId) pedidosExpirados.add(pedidoId);

      row[COL_NUMEROS.STATUS] = STATUS_NUMERO.DISPONIVEL;
      row[COL_NUMEROS.PEDIDO_ID] = '';
      row[COL_NUMEROS.RESERVADO_EM] = '';
      row[COL_NUMEROS.NOME] = '';
      row[COL_NUMEROS.WHATSAPP] = '';
      liberados++;
    }
  });

  return { liberados, pedidosExpirados };
}

/** Converte linhas completas da aba Numeros no formato público mínimo para o frontend. */
function mapearNumerosPublicos_(rows, agoraMs, minutosLimite) {
  return rows.map((row) => {
    const numero = Number(row[COL_NUMEROS.NUMERO]);
    const status = String(row[COL_NUMEROS.STATUS]).trim();
    const disponivel =
      status === STATUS_NUMERO.DISPONIVEL ||
      (status === STATUS_NUMERO.RESERVADO && isReservaExpirada_(row[COL_NUMEROS.RESERVADO_EM], agoraMs, minutosLimite));
    return { numero, disponivel };
  });
}
