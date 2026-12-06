(function () {
  'use strict';

  /**
   * URL pública da API no Google Apps Script (/exec).
   * Todas as chamadas usam credentials: 'omit' para não enviar cookies do Google
   * (evitando o bug de múltiplas contas Google em celulares).
   */
  const API_URL =
    'https://script.google.com/macros/s/AKfycbyaXAxHFBb0H0uq29RDr-40vB2NcmDpJYZWLmsRY1O2olnZVL_lk1_QxzaByO9fMYVfpQ/exec';

  const TAMANHO_FAIXA = 100;
  const POLLING_MS = 6000;

  const state = {
    valorNumero: 5,
    minutosExpiracao: 20,
    maxNumerosPorPedido: 50,
    numeros: [],
    digitos: 3,
    faixaAtiva: 0,
    soDisponiveis: false,
    selecionados: new Set(),
    enviando: false,
    buscandoConsulta: false,
    etapaModal: 'fechado', // 'fechado' | 'form' | 'pix' | 'pago'
    pedidoAtual: null,
    verificandoStatus: false,
  };

  const el = {
    fotoLazaro: document.getElementById('foto-lazaro'),
    fotoLazaroFallback: document.getElementById('foto-lazaro-fallback'),
    infoValorNumero: document.getElementById('info-valor-numero'),
    progressoBox: document.getElementById('progresso-box'),
    progressoVendidos: document.getElementById('progresso-vendidos'),
    progressoDisponiveis: document.getElementById('progresso-disponiveis'),
    progressoBarraAria: document.getElementById('progresso-barra-aria'),
    progressoFill: document.getElementById('progresso-fill'),
    btnAbrirMeusNumeros: document.getElementById('btn-abrir-meus-numeros'),
    controles: document.getElementById('controles'),
    chkDisponiveis: document.getElementById('chk-disponiveis'),
    btnAleatorio: document.getElementById('btn-aleatorio'),
    feedbackRapido: document.getElementById('feedback-rapido'),
    tabs: document.getElementById('tabs'),
    grid: document.getElementById('grid'),
    status: document.getElementById('status'),
    resumo: document.getElementById('resumo'),
    qtd: document.getElementById('resumo-qtd'),
    total: document.getElementById('resumo-total'),
    btnLimpar: document.getElementById('btn-limpar'),
    btnContinuar: document.getElementById('btn-continuar'),
    modalBackdrop: document.getElementById('modal-backdrop'),
    modalTitulo: document.getElementById('modal-titulo'),
    btnFecharModal: document.getElementById('btn-fechar-modal'),
    formReserva: document.getElementById('form-reserva'),
    modalNumeros: document.getElementById('modal-numeros'),
    modalTotal: document.getElementById('modal-total'),
    inputNome: document.getElementById('input-nome'),
    inputWhatsapp: document.getElementById('input-whatsapp'),
    modalErro: document.getElementById('modal-erro'),
    btnConfirmarReserva: document.getElementById('btn-confirmar-reserva'),
    modalAvisoExpiracao: document.getElementById('modal-aviso-expiracao'),
    etapaPix: document.getElementById('etapa-pix'),
    pixPedidoId: document.getElementById('pix-pedido-id'),
    pixNumeros: document.getElementById('pix-numeros'),
    pixTotal: document.getElementById('pix-total'),
    pixTimer: document.getElementById('pix-timer'),
    pixQrImg: document.getElementById('pix-qr-img'),
    pixCopiaCola: document.getElementById('pix-copia-cola'),
    btnCopiarPix: document.getElementById('btn-copiar-pix'),
    pixStatusTexto: document.getElementById('pix-status-texto'),
    btnVerificarAgora: document.getElementById('btn-verificar-agora'),
    etapaPago: document.getElementById('etapa-pago'),
    pagoPedidoId: document.getElementById('pago-pedido-id'),
    pagoNumeros: document.getElementById('pago-numeros'),
    pagoTotal: document.getElementById('pago-total'),
    btnConcluirPago: document.getElementById('btn-concluir-pago'),
    modalConsultaBackdrop: document.getElementById('modal-consulta-backdrop'),
    btnFecharConsulta: document.getElementById('btn-fechar-consulta'),
    formConsulta: document.getElementById('form-consulta'),
    inputConsultaWhatsapp: document.getElementById('input-consulta-whatsapp'),
    consultaErro: document.getElementById('consulta-erro'),
    btnBuscarNumeros: document.getElementById('btn-buscar-numeros'),
    consultaResultado: document.getElementById('consulta-resultado'),
  };

  let feedbackTimer = null;
  let countdownTimer = null;
  let pollingTimer = null;
  let copiarTimer = null;

  // --- Fallback elegante se docs/lazaro.jpg ainda não existir ---
  function ativarFallbackFoto() {
    el.fotoLazaro.hidden = true;
    el.fotoLazaroFallback.hidden = false;
  }
  el.fotoLazaro.addEventListener('error', ativarFallbackFoto);
  if (el.fotoLazaro.complete && el.fotoLazaro.naturalWidth === 0) {
    ativarFallbackFoto();
  }

  // --- Camada de API (fetch sem cookies para evitar multi-login bug do Google) ---

  async function apiGetInfo() {
    const res = await fetch(`${API_URL}?action=info`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Não foi possível carregar os números.');
    }
    return data;
  }

  async function apiReservar(payload) {
    const res = await fetch(API_URL, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'reservar', ...payload }),
    });
    if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
    return res.json();
  }

  async function apiVerificarStatus(pedidoId) {
    const url = `${API_URL}?action=status&pedidoId=${encodeURIComponent(pedidoId)}`;
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
    return res.json();
  }

  async function apiConsultarMeusNumeros(whatsappDigits) {
    const url = `${API_URL}?action=meus-numeros&whatsapp=${encodeURIComponent(whatsappDigits)}`;
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
    return res.json();
  }

  // --- Helpers de formatação e UI ---

  const formatBRL = (valor) =>
    Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const formatNum = (numero) => String(numero).padStart(state.digitos, '0');

  function formatWhatsappMask(valor) {
    const digits = String(valor || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  function mostrarFeedbackRapido(texto) {
    el.feedbackRapido.textContent = texto;
    el.feedbackRapido.hidden = false;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      el.feedbackRapido.hidden = true;
    }, 3500);
  }

  function getFaixas() {
    const total = state.numeros.length;
    if (!total) return [];
    const qtdFaixas = Math.ceil(total / TAMANHO_FAIXA);
    const faixas = [];
    for (let i = 0; i < qtdFaixas; i++) {
      const inicioIdx = i * TAMANHO_FAIXA;
      const fimIdx = Math.min(inicioIdx + TAMANHO_FAIXA, total);
      const itens = state.numeros.slice(inicioIdx, fimIdx);
      faixas.push({
        indice: i,
        inicioNum: itens[0].numero,
        fimNum: itens[itens.length - 1].numero,
        itens,
      });
    }
    return faixas;
  }

  function renderProgresso() {
    const total = state.numeros.length;
    if (!total) {
      el.progressoBox.hidden = true;
      return;
    }
    const disponiveis = state.numeros.filter((n) => n.disponivel).length;
    const garantidos = total - disponiveis;
    const pct = Math.min(100, Math.round((garantidos / total) * 100));

    el.infoValorNumero.textContent = formatBRL(state.valorNumero);
    el.progressoVendidos.textContent = `${garantidos} de ${total} garantidos (${pct}%)`;
    el.progressoDisponiveis.textContent = `${disponiveis} disponíveis`;
    el.progressoFill.style.width = `${pct}%`;
    el.progressoBarraAria.setAttribute('aria-valuenow', String(pct));
    el.progressoBox.hidden = false;
  }

  function renderTabs() {
    const faixas = getFaixas();
    if (state.faixaAtiva >= faixas.length) state.faixaAtiva = 0;

    const fragment = document.createDocumentFragment();
    faixas.forEach((faixa) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.className = 'tab' + (faixa.indice === state.faixaAtiva ? ' ativa' : '');
      btn.dataset.faixa = faixa.indice;
      btn.setAttribute('aria-selected', String(faixa.indice === state.faixaAtiva));
      btn.textContent = `${formatNum(faixa.inicioNum)}–${formatNum(faixa.fimNum)}`;

      const selecionadosNaFaixa = faixa.itens.filter((item) => state.selecionados.has(item.numero)).length;
      if (selecionadosNaFaixa > 0) {
        const badge = document.createElement('span');
        badge.className = 'tab-badge';
        badge.textContent = String(selecionadosNaFaixa);
        btn.appendChild(badge);
      }
      fragment.appendChild(btn);
    });

    el.tabs.replaceChildren(fragment);
  }

  function renderGrid() {
    const faixas = getFaixas();
    if (!faixas.length) {
      el.grid.replaceChildren();
      el.status.textContent = 'Nenhum número cadastrado ainda.';
      return;
    }

    const itensDaFaixa = faixas[state.faixaAtiva].itens;
    const visiveis = state.soDisponiveis
      ? itensDaFaixa.filter((item) => item.disponivel)
      : itensDaFaixa;

    if (!visiveis.length) {
      el.grid.replaceChildren();
      el.status.textContent = 'Todos os números desta faixa já estão ocupados. Veja outra faixa acima.';
      return;
    }

    el.status.textContent = '';
    const fragment = document.createDocumentFragment();
    visiveis.forEach(({ numero, disponivel }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'num' + (state.selecionados.has(numero) ? ' selecionado' : '');
      btn.textContent = formatNum(numero);
      btn.dataset.numero = numero;
      btn.disabled = !disponivel;
      fragment.appendChild(btn);
    });
    el.grid.replaceChildren(fragment);
  }

  function renderResumo() {
    const qtd = state.selecionados.size;
    el.resumo.hidden = qtd === 0;
    el.qtd.textContent = `${qtd} número${qtd === 1 ? '' : 's'}`;
    el.total.textContent = formatBRL(qtd * state.valorNumero);
  }

  function renderTudo() {
    el.controles.hidden = state.numeros.length === 0;
    renderProgresso();
    renderTabs();
    renderGrid();
    renderResumo();
  }

  function atualizarListaNumeros(novosNumeros) {
    state.numeros = Array.isArray(novosNumeros) ? novosNumeros : [];
    const maior = state.numeros.reduce((max, item) => Math.max(max, item.numero), 0);
    state.digitos = Math.max(2, String(maior).length);

    const disponiveisSet = new Set(
      state.numeros.filter((item) => item.disponivel).map((item) => item.numero)
    );
    Array.from(state.selecionados).forEach((num) => {
      if (!disponiveisSet.has(num)) state.selecionados.delete(num);
    });

    renderTudo();
  }

  async function recarregarGradeDoServidor() {
    try {
      const info = await apiGetInfo();
      state.valorNumero = Number(info.valorNumero) || 5;
      state.minutosExpiracao = Number(info.minutosExpiracao) || 20;
      state.maxNumerosPorPedido = Number(info.maxNumerosPorPedido) || 50;
      atualizarListaNumeros(info.numeros);
    } catch (err) {
      console.error(err);
      if (!state.numeros.length) {
        el.status.textContent = 'Não foi possível carregar os números. Tente recarregar a página.';
      }
    }
  }

  // --- Modal 1: Reserva e Pix ---

  function pararMonitoramentoPix() {
    clearInterval(countdownTimer);
    clearInterval(pollingTimer);
    countdownTimer = null;
    pollingTimer = null;
    state.verificandoStatus = false;
  }

  function atualizarResumoModal() {
    const ordenados = Array.from(state.selecionados).sort((a, b) => a - b);
    el.modalNumeros.textContent = ordenados.length
      ? ordenados.map(formatNum).join(', ')
      : 'Nenhum número selecionado';
    el.modalTotal.textContent = formatBRL(ordenados.length * state.valorNumero);
    el.btnConfirmarReserva.disabled = ordenados.length === 0 || state.enviando;
  }

  function mostrarErroModal(msg) {
    el.modalErro.textContent = msg;
    el.modalErro.hidden = !msg;
  }

  function mostrarEtapaModal(etapa) {
    state.etapaModal = etapa;
    el.formReserva.hidden = etapa !== 'form';
    el.etapaPix.hidden = etapa !== 'pix';
    el.etapaPago.hidden = etapa !== 'pago';
  }

  function abrirModalReserva() {
    if (state.selecionados.size === 0) return;
    pararMonitoramentoPix();
    state.pedidoAtual = null;
    el.modalTitulo.textContent = 'Confirmar reserva';
    el.modalAvisoExpiracao.textContent =
      `Sua reserva fica garantida por ${state.minutosExpiracao} minutos para pagamento via Pix.`;
    mostrarErroModal('');
    atualizarResumoModal();
    mostrarEtapaModal('form');
    el.modalBackdrop.hidden = false;
    el.inputNome.focus();
  }

  function fecharModal(forcar) {
    if (state.enviando) return;
    if (!forcar && state.etapaModal === 'pix') {
      const confirmar = window.confirm(
        'O pagamento Pix ainda está pendente. Se fechar, você não verá o QR Code novamente nesta tela (mas se já pagou, a confirmação ocorre automaticamente). Deseja fechar?'
      );
      if (!confirmar) return;
    }
    pararMonitoramentoPix();
    state.etapaModal = 'fechado';
    el.modalBackdrop.hidden = true;
  }

  function setEnviando(ativo) {
    state.enviando = ativo;
    el.btnConfirmarReserva.disabled = ativo || state.selecionados.size === 0;
    el.btnConfirmarReserva.textContent = ativo ? 'Gerando Pix...' : 'Gerar Pix';
    el.btnFecharModal.disabled = ativo;
  }

  function exibirEtapaPix(res) {
    state.pedidoAtual = {
      pedidoId: res.pedidoId,
      numerosTexto: res.numerosTexto,
      valorTotal: res.valorTotal,
      expiraEmMs: Date.parse(res.expiraEm),
    };

    el.modalTitulo.textContent = 'Pague com Pix';
    el.pixPedidoId.textContent = res.pedidoId;
    el.pixNumeros.textContent = res.numerosTexto;
    el.pixTotal.textContent = formatBRL(res.valorTotal);
    el.pixQrImg.src = `data:image/png;base64,${res.qrCodeBase64}`;
    el.pixCopiaCola.value = res.qrCode;
    el.btnCopiarPix.textContent = '📋 Copiar código Pix';
    el.btnCopiarPix.disabled = false;
    el.btnVerificarAgora.disabled = false;
    el.pixStatusTexto.textContent = '⏳ Aguardando confirmação automática do pagamento...';
    el.pixTimer.classList.remove('expirado');

    mostrarEtapaModal('pix');
    iniciarContagemRegressiva();
    iniciarPollingStatus();
  }

  function exibirEtapaPago() {
    pararMonitoramentoPix();
    const p = state.pedidoAtual;
    el.modalTitulo.textContent = 'Tudo certo!';
    el.pagoPedidoId.textContent = p ? p.pedidoId : '';
    el.pagoNumeros.textContent = p ? p.numerosTexto : '';
    el.pagoTotal.textContent = p ? formatBRL(p.valorTotal) : '';
    mostrarEtapaModal('pago');
    recarregarGradeDoServidor();
  }

  function marcarPixExpiradoNaTela() {
    pararMonitoramentoPix();
    el.pixTimer.textContent = '⏰ Tempo do Pix esgotado';
    el.pixTimer.classList.add('expirado');
    el.pixStatusTexto.textContent =
      'Este Pix expirou. Feche esta janela para escolher seus números novamente.';
    el.btnCopiarPix.disabled = true;
    el.btnVerificarAgora.disabled = true;
    recarregarGradeDoServidor();
  }

  function iniciarContagemRegressiva() {
    const atualizar = () => {
      if (!state.pedidoAtual) return;
      const restanteMs = state.pedidoAtual.expiraEmMs - Date.now();
      if (restanteMs <= 0) {
        marcarPixExpiradoNaTela();
        return;
      }
      const totalSeg = Math.floor(restanteMs / 1000);
      const min = String(Math.floor(totalSeg / 60)).padStart(2, '0');
      const seg = String(totalSeg % 60).padStart(2, '0');
      el.pixTimer.textContent = `⏱️ Tempo restante para pagar: ${min}:${seg}`;
    };

    atualizar();
    clearInterval(countdownTimer);
    countdownTimer = setInterval(atualizar, 1000);
  }

  async function checarStatusPagamento(manual) {
    if (!state.pedidoAtual || state.etapaModal !== 'pix' || state.verificandoStatus) return;

    state.verificandoStatus = true;
    if (manual) {
      el.btnVerificarAgora.disabled = true;
      el.btnVerificarAgora.textContent = 'Verificando...';
    }

    const pedidoId = state.pedidoAtual.pedidoId;
    try {
      const res = await apiVerificarStatus(pedidoId);
      if (state.etapaModal !== 'pix' || !state.pedidoAtual || state.pedidoAtual.pedidoId !== pedidoId) {
        return;
      }

      if (res && res.status === 'PAGO') {
        exibirEtapaPago();
        return;
      }
      if (res && (res.status === 'EXPIRADO' || res.status === 'CANCELADO')) {
        marcarPixExpiradoNaTela();
        return;
      }
      if (manual) {
        el.pixStatusTexto.textContent =
          'Ainda aguardando o banco confirmar o Pix. Assim que cair, atualizamos aqui!';
      }
    } catch (err) {
      console.warn(err);
    } finally {
      state.verificandoStatus = false;
      if (manual && state.etapaModal === 'pix') {
        el.btnVerificarAgora.disabled = false;
        el.btnVerificarAgora.textContent = 'Já paguei, verificar agora';
      }
    }
  }

  function iniciarPollingStatus() {
    clearInterval(pollingTimer);
    pollingTimer = setInterval(() => checarStatusPagamento(false), POLLING_MS);
  }

  function copiarCodigoPix() {
    const codigo = el.pixCopiaCola.value;
    if (!codigo) return;

    const onCopiado = () => {
      el.btnCopiarPix.textContent = '✅ Código Pix copiado!';
      clearTimeout(copiarTimer);
      copiarTimer = setTimeout(() => {
        el.btnCopiarPix.textContent = '📋 Copiar código Pix';
      }, 3000);
    };

    const fallbackCopy = () => {
      el.pixCopiaCola.focus();
      el.pixCopiaCola.select();
      el.pixCopiaCola.setSelectionRange(0, codigo.length);
      try {
        document.execCommand('copy');
        onCopiado();
      } catch (_) {
        el.pixStatusTexto.textContent = 'Selecione o código acima e copie manualmente.';
      }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(codigo).then(onCopiado).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  // --- Modal 2: Consulta "Meus Números" ---

  function mostrarErroConsulta(msg) {
    el.consultaErro.textContent = msg;
    el.consultaErro.hidden = !msg;
  }

  function abrirModalConsulta() {
    mostrarErroConsulta('');
    el.consultaResultado.replaceChildren();
    el.modalConsultaBackdrop.hidden = false;
    el.inputConsultaWhatsapp.focus();
  }

  function fecharModalConsulta() {
    if (state.buscandoConsulta) return;
    el.modalConsultaBackdrop.hidden = true;
  }

  function renderResultadoConsulta(pedidos) {
    el.consultaResultado.replaceChildren();

    if (!pedidos || !pedidos.length) {
      const p = document.createElement('p');
      p.className = 'consulta-vazio';
      p.textContent = 'Nenhum número pago ou reserva ativa encontrada para este WhatsApp.';
      el.consultaResultado.appendChild(p);
      return;
    }

    const fragment = document.createDocumentFragment();
    pedidos.forEach((pedido) => {
      const card = document.createElement('div');
      card.className = 'pedido-card';

      const topo = document.createElement('div');
      topo.className = 'pedido-card-topo';

      const idSpan = document.createElement('span');
      idSpan.className = 'pedido-card-id';
      idSpan.textContent = pedido.pedidoId;

      const badge = document.createElement('span');
      const isPago = pedido.status === 'PAGO';
      badge.className = 'pedido-badge ' + (isPago ? 'pedido-badge--pago' : 'pedido-badge--pendente');
      badge.textContent = isPago ? '✅ Pago e confirmado' : '⏳ Aguardando Pix';

      topo.appendChild(idSpan);
      topo.appendChild(badge);

      const numerosEl = document.createElement('p');
      numerosEl.className = 'pedido-card-numeros';
      numerosEl.textContent = `Números: ${pedido.numerosTexto}`;

      const metaEl = document.createElement('p');
      metaEl.className = 'pedido-card-meta';
      metaEl.textContent = `Valor: ${formatBRL(pedido.valorTotal)}`;

      card.appendChild(topo);
      card.appendChild(numerosEl);
      card.appendChild(metaEl);
      fragment.appendChild(card);
    });

    el.consultaResultado.appendChild(fragment);
  }

  // --- Eventos ---

  el.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    state.faixaAtiva = Number(tab.dataset.faixa);
    renderTabs();
    renderGrid();
  });

  el.chkDisponiveis.addEventListener('change', () => {
    state.soDisponiveis = el.chkDisponiveis.checked;
    renderGrid();
  });

  el.btnAleatorio.addEventListener('click', () => {
    if (state.selecionados.size >= state.maxNumerosPorPedido) {
      mostrarFeedbackRapido(
        `Limite de ${state.maxNumerosPorPedido} números por pedido atingido. Finalize este Pix para escolher mais!`
      );
      return;
    }
    const candidatos = state.numeros.filter(
      (item) => item.disponivel && !state.selecionados.has(item.numero)
    );
    if (!candidatos.length) {
      mostrarFeedbackRapido('Não há mais números disponíveis para sortear.');
      return;
    }
    const sorteado = candidatos[Math.floor(Math.random() * candidatos.length)];
    state.selecionados.add(sorteado.numero);

    const idxNoArray = state.numeros.findIndex((item) => item.numero === sorteado.numero);
    if (idxNoArray >= 0) {
      state.faixaAtiva = Math.floor(idxNoArray / TAMANHO_FAIXA);
    }

    renderTabs();
    renderGrid();
    renderResumo();
    mostrarFeedbackRapido(`Número ${formatNum(sorteado.numero)} selecionado para você!`);
  });

  el.grid.addEventListener('click', (event) => {
    const btn = event.target.closest('.num');
    if (!btn || btn.disabled) return;
    const numero = Number(btn.dataset.numero);
    if (state.selecionados.has(numero)) {
      state.selecionados.delete(numero);
    } else {
      if (state.selecionados.size >= state.maxNumerosPorPedido) {
        mostrarFeedbackRapido(
          `Limite de ${state.maxNumerosPorPedido} números por pedido atingido. Finalize este Pix para escolher mais!`
        );
        return;
      }
      state.selecionados.add(numero);
    }
    btn.classList.toggle('selecionado');
    renderTabs();
    renderResumo();
  });

  el.btnLimpar.addEventListener('click', () => {
    state.selecionados.clear();
    renderTabs();
    renderGrid();
    renderResumo();
  });

  el.btnContinuar.addEventListener('click', abrirModalReserva);
  el.btnFecharModal.addEventListener('click', () => fecharModal(false));
  el.btnConcluirPago.addEventListener('click', () => fecharModal(true));
  el.modalBackdrop.addEventListener('click', (event) => {
    if (event.target === el.modalBackdrop && state.etapaModal !== 'pix') {
      fecharModal(true);
    }
  });

  el.btnAbrirMeusNumeros.addEventListener('click', abrirModalConsulta);
  el.btnFecharConsulta.addEventListener('click', fecharModalConsulta);
  el.modalConsultaBackdrop.addEventListener('click', (event) => {
    if (event.target === el.modalConsultaBackdrop) fecharModalConsulta();
  });

  el.btnCopiarPix.addEventListener('click', copiarCodigoPix);
  el.btnVerificarAgora.addEventListener('click', () => checarStatusPagamento(true));

  el.inputWhatsapp.addEventListener('input', () => {
    el.inputWhatsapp.value = formatWhatsappMask(el.inputWhatsapp.value);
  });
  el.inputConsultaWhatsapp.addEventListener('input', () => {
    el.inputConsultaWhatsapp.value = formatWhatsappMask(el.inputConsultaWhatsapp.value);
  });

  el.formConsulta.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.buscandoConsulta) return;

    const digits = el.inputConsultaWhatsapp.value.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) {
      mostrarErroConsulta('Informe um WhatsApp válido com DDD (ex: (11) 99999-9999).');
      el.inputConsultaWhatsapp.focus();
      return;
    }

    mostrarErroConsulta('');
    el.consultaResultado.replaceChildren();
    state.buscandoConsulta = true;
    el.btnBuscarNumeros.disabled = true;
    el.btnBuscarNumeros.textContent = 'Buscando...';

    try {
      const res = await apiConsultarMeusNumeros(digits);
      if (!res || !res.ok) {
        mostrarErroConsulta((res && res.error) || 'Não foi possível consultar agora. Tente novamente.');
        return;
      }
      renderResultadoConsulta(res.pedidos);
    } catch (err) {
      console.error(err);
      mostrarErroConsulta('Erro de conexão ao consultar seus números. Tente novamente.');
    } finally {
      state.buscandoConsulta = false;
      el.btnBuscarNumeros.disabled = false;
      el.btnBuscarNumeros.textContent = 'Buscar meus números';
    }
  });

  el.formReserva.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.enviando) return;

    const numeros = Array.from(state.selecionados).sort((a, b) => a - b);
    const nome = el.inputNome.value.trim();
    const whatsappDigitos = el.inputWhatsapp.value.replace(/\D/g, '');

    if (!numeros.length) {
      mostrarErroModal('Selecione pelo menos um número antes de gerar o Pix.');
      return;
    }
    if (nome.length < 3) {
      mostrarErroModal('Informe seu nome completo (mínimo 3 caracteres).');
      el.inputNome.focus();
      return;
    }
    if (whatsappDigitos.length < 10 || whatsappDigitos.length > 11) {
      mostrarErroModal('Informe um WhatsApp válido com DDD (ex: (11) 99999-9999).');
      el.inputWhatsapp.focus();
      return;
    }

    mostrarErroModal('');
    setEnviando(true);

    try {
      const res = await apiReservar({ numeros, nome, whatsapp: whatsappDigitos });

      if (res && Array.isArray(res.numerosAtualizados)) {
        atualizarListaNumeros(res.numerosAtualizados);
      }

      if (!res || !res.ok) {
        if (res && res.motivo === 'INDISPONIVEL') {
          const listaOcupados = (res.numerosIndisponiveis || []).map(formatNum).join(', ');
          atualizarResumoModal();
          const restaram = state.selecionados.size;
          mostrarErroModal(
            restaram > 0
              ? `Os números ${listaOcupados} acabaram de ser reservados por outra pessoa e foram removidos. Clique novamente para gerar o Pix dos restantes.`
              : `Os números ${listaOcupados} acabaram de ser reservados por outra pessoa. Feche esta janela e escolha outros números.`
          );
          return;
        }
        mostrarErroModal((res && res.error) || 'Não foi possível gerar o Pix. Tente novamente.');
        return;
      }

      state.selecionados.clear();
      renderTudo();
      exibirEtapaPix(res);
    } catch (err) {
      console.error(err);
      mostrarErroModal(err && err.message ? err.message : 'Erro de conexão ao gerar o Pix. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  });

  // Carga inicial
  recarregarGradeDoServidor();
})();
