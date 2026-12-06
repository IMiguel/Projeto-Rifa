# Contexto do Projeto: Mega da Miada — Rifa Solidária Automática (Tratamento do Lázaro)

## 1. Objetivo e Público
- **Nome da campanha:** Mega da Miada (Rifa Solidária do Lázaro).
- **Objetivo:** Criar uma plataforma web de rifa online 100% automática, acessível por link direto (Instagram, WhatsApp, Facebook), onde participantes escolhem números disponíveis, pagam via Pix (QR Code / Copia e Cola) e têm seus números confirmados automaticamente sem precisar enviar comprovantes.
- **Propósito:** Arrecadar fundos para custear o tratamento veterinário do gatinho laranja Lázaro.
- **Prêmio e sorteio:** Prêmio de R$ 300,00 (via Pix) com sorteio em **31 de dezembro de 2026**.
- **Quantidade e valor:** 500 números (`001` a `500`) a R$ 5,00 cada (meta de R$ 2.500,00), com possibilidade de seleção de múltiplos números em uma única cobrança.
- **Público:** Apoiadores e doadores acessando principalmente via celular (mobile-first) e o administrador da rifa.

## 2. Stack e Ambiente
- **Frontend e Hospedagem Pública:** HTML5, CSS3 e JavaScript puro (Vanilla JS) na pasta `docs/` (`index.html`, `styles.css`, `app.js` e foto `lazaro.jpeg`), publicado gratuitamente via **GitHub Pages** (`https://imiguel.github.io/mega-da-miada/`), com identidade visual temática de gato laranja e design mobile-first.
- **Backend (API JSON + Webhook):** Google Apps Script (V8, fuso `America/Sao_Paulo`, publicado como Web App com `executeAs: USER_DEPLOYING` e `access: ANYONE_ANONYMOUS`), usando `doGet` (`?action=info`, `?action=status`, `?action=meus-numeros`) e `doPost` (`action: 'reservar'` e webhooks do Mercado Pago).
- **Banco de Dados (Google Sheets):**
  - Aba `Numeros`: colunas `numero, status, pedidoId, reservadoEm, nome, whatsapp` (status: `DISPONIVEL`, `RESERVADO`, `PAGO`).
  - Aba `Pedidos`: colunas `pedidoId, numeros, valorTotal, status, paymentId, nome, whatsapp, criadoEm, pagoEm` (status: `PENDENTE`, `PAGO`, `EXPIRADO`, `CANCELADO`).
  - Aba `Configuracoes`: pares `chave, valor` com padrões `TOTAL_NUMEROS = 500`, `VALOR_NUMERO = 5`, `MINUTOS_EXPIRACAO = 20`.
- **Desenvolvimento e Deploy:** `clasp` com `rootDir: src` (isolando código `.gs`/`.html` e `appsscript.json` da documentação local) e repositório público no GitHub (`IMiguel/mega-da-miada`, sem segredos versionados) com GitHub Pages ativo em `main → /docs`.
- **Gateway de Pagamento:** API Pix do Mercado Pago em **Produção** (Checkout Transparente / API de Payments `/v1/payments`, chave Pix aleatória ativa na conta recebedora) com baixa automática via Webhook.

## 3. Restrições e Regras de Negócio
- **Baixa 100% automática:** Nenhum comprovante manual deve ser exigido do comprador; a confirmação de pagamento ocorre via webhook do Mercado Pago.
- **Prevenção de concorrência e anti-abuso:** Dois usuários não podem reservar o mesmo número ao mesmo tempo (uso obrigatório de `LockService.getScriptLock()` com escrita em lote e `SpreadsheetApp.flush()`), com limite máximo de **50 números por pedido** (validado no backend e no frontend) para impedir travamento abusivo da grade.
- **Expiração de reserva:** Números reservados e não pagos expiram após `MINUTOS_EXPIRACAO` (padrão: 20 minutos), voltando para `DISPONIVEL` e marcando o pedido como `EXPIRADO`.
- **Privacidade e segurança de exposição:**
  - `getRifaInfo()` nunca expõe nome, WhatsApp ou `pedidoId` de outros participantes ao frontend.
  - `consultarMeusNumeros(whatsapp)` exige correspondência exata de WhatsApp com DDD (10–11 dígitos) e retorna apenas `pedidoId`, `status`, `numerosTexto` e `valorTotal` (sem expor nome completo nem dados de terceiros).
  - Funções internas do backend usam sufixo `_` (impedindo chamada direta via `google.script.run`); funções administrativas do menu validam `assertAdmin_()`.
  - `valorTotal` é sempre calculado no backend com base na aba `Configuracoes`.
  - O `Access Token` do Mercado Pago (`MP_ACCESS_TOKEN`) e a URL pública do webhook (`WEBHOOK_URL`) ficam armazenados exclusivamente em `PropertiesService.getScriptProperties()` no backend `.gs`, nunca no código nem no frontend.

## 4. Decisões Arquiteturais (ADRs)
- **Frontend estático no GitHub Pages (`docs/`) + Apps Script como API JSON (em vez de servir HTML direto no `script.google.com`):**
  - *Motivo:* Links diretos do Google Apps Script sofrem com o bug de múltiplas contas Google em celulares (*"Sorry, unable to open the file at this time"*), derrubando a conversão no WhatsApp/Instagram. Hospedando `docs/` no GitHub Pages e chamando o `/exec` via `fetch(..., { credentials: 'omit' })` (com `Content-Type: text/plain;charset=utf-8` no `POST` para evitar preflight `OPTIONS`), o navegador não envia cookies do Google — eliminando o bug para 100% dos usuários e removendo a barra cinza do Apps Script.
- **Separação Frontend e Backend:**
  - *Frontend público (`docs/`):* `index.html`, `styles.css` e `app.js` (manipulando DOM via `textContent`, sem `innerHTML`, prevenindo XSS). Os arquivos `.html` em `src/` permanecem apenas como fallback interno.
  - *Backend (`src/`):* `Code.gs` (rotas API JSON `doGet`/`doPost`, webhook e menu administrativo `Rifa`), `RifaService.gs` (regras de reserva, expiração e concorrência), `SheetsRepository.gs` (leitura/escrita em lote na planilha) e `MercadoPagoService.gs` (criação de Pix e validação de pagamento).
- **Mercado Pago API Pix em vez de Asaas ou fluxo manual:**
  - *Motivo:* Custo zero de criação de conta (PF), tarifa percentual de ~0,99% (apenas ~R$ 0,05 em um bilhete de R$ 5,00, contra R$ 0,99 fixo do Asaas) e experiência sem atrito para o doador.
- **Google Apps Script + Google Sheets:**
  - *Motivo:* Hospedagem gratuita, HTTPS nativo para receber webhooks (`doPost`) e painel visual na planilha para o administrador acompanhar a arrecadação em tempo real.
- **Reserva atômica no envio do formulário (Nome + WhatsApp) + expiração híbrida:**
  - *Motivo:* Reservar apenas quando o participante confirma Nome e WhatsApp evita que números fiquem travados por quem está apenas explorando a grade. A validação e escrita ocorrem em lote dentro de `LockService.getScriptLock()`, com limpeza oportunista de reservas vencidas dentro do próprio lock + gatilho periódico (`expirarReservas`) a cada 5 minutos.
- **Navegação mobile para 500 números (abas por centena + filtro + sorteio aleatório):**
  - *Motivo:* Dividir 500 números em faixas de 100 (`001–100` até `401–500`), oferecer filtro "Só disponíveis" e botão "Escolher aleatório" reduz rolagem excessiva em celulares sem exigir bibliotecas externas.
- **Integração Pix em 2 fases + Webhook Zero-Trust + `payer.email` técnico:**
  - *Motivo:* A chamada HTTP `POST /v1/payments` roda fora do `LockService` (com rollback automático se falhar) para não travar outros compradores. Como o Apps Script não expõe headers HTTP no `doPost(e)`, toda notificação é confirmada consultando diretamente `GET /v1/payments/{id}` na API oficial (checando `status === 'approved'` e `transaction_amount >= valorTotal`). Para manter zero atrito no celular, o formulário pede apenas Nome e WhatsApp e envia um `payer.email` técnico derivado do `pedidoId` (evitando colisão com o e-mail do vendedor). A planilha aplica 2 minutos de carência além de `MINUTOS_EXPIRACAO` para cobrir pagamentos no último segundo.

## 5. Status das Etapas
- ✅ Estrutura inicial com `clasp` (`rootDir: src`), GitHub e configuração automática da planilha (500 números).
- ✅ Navegação mobile (abas por centena, filtro, sorteio aleatório), modal de reserva (Nome + WhatsApp), `LockService` e expiração automática (testado).
- ✅ Integração completa com API Pix do Mercado Pago (`POST /v1/payments`, QR Code + Copia e Cola, polling no modal, baixa automática no `doPost(e)` e ferramentas de teste/reconciliação no menu `Rifa`) — testada em produção com R$ 5,00.
- ✅ Frontend estático em `docs/` publicado no GitHub Pages + API JSON no `Code.gs` — validado no celular de terceiro (janela normal via WhatsApp).
- ✅ Identidade visual "Mega da Miada" (tema gato laranja, foto `docs/lazaro.jpeg` + `og:image`, prêmio R$ 300,00, sorteio 31/12/2026, barra de progresso) + consulta "Meus Números" publicados em `https://imiguel.github.io/mega-da-miada/`.
- ⏳ **Checklist final de lançamento:** confirmar atualização da implantação no Apps Script (para ativar `?action=meus-numeros`), limpar registros de teste na planilha (`Numeros` e `Pedidos`) e divulgar `https://imiguel.github.io/mega-da-miada/`.

## 6. Fora de Escopo (MVP)
- Pagamento por cartão de crédito ou boleto (apenas Pix).
- Sistema de login/senha para participantes (identificação por Nome e WhatsApp na reserva).
- Múltiplas rifas simultâneas no mesmo sistema.

## 7. Histórico de Mudanças de Contexto
- **03/12/2026 (v1):** Criação inicial do contexto com stack em Google Apps Script, HTML/CSS/JS e fluxo sem API bancária.
- **03/12/2026 (v2):** Alteração da estratégia de pagamento para integração 100% automática via API Pix do Mercado Pago (bilhetes a R$ 5,00) usando webhook no `doPost(e)` do Apps Script, eliminando a necessidade de envio manual de comprovantes.
- **05/12/2026 (v3):** Definido total de 500 números (001 a 500) a R$ 5,00 cada, padronizado nome da aba para `Pedidos`, formalizado fluxo local com `clasp` (`rootDir: src`) + GitHub, e definida estratégia de reserva atômica ao confirmar dados + expiração híbrida + navegação por centenas com filtro e sorteio aleatório.
- **05/12/2026 (v4 — `/sync-context`):** Documentado o schema exato das 3 abas e seus estados válidos, fuso/configuração do Web App (`America/Sao_Paulo`), regras de privacidade e visibilidade (`_` e `assertAdmin_`), menu administrativo `Rifa` e status atual das etapas após validação da reserva e expiração.
- **05/12/2026 (v5):** Implementada integração Pix com Mercado Pago em 2 fases (com rollback), validação ativa Zero-Trust de webhook no `doPost(e)`, `payer.email` técnico automático, margem de 2 min na expiração, tela de QR Code + Copia e Cola + polling no modal e menu de teste/reconciliação.
- **05/12/2026 (v6):** Migrado frontend público para pasta `docs/` (GitHub Pages) consumindo o Google Apps Script como API JSON (`doGet`/`doPost` com `credentials: 'omit'` e `text/plain` no `POST`), resolvendo definitivamente o bug de múltiplas contas Google em celulares.
- **05/12/2026 (v7 — `/sync-context`):** Registrada ativação oficial do GitHub Pages (`main → /docs`, repo público sem segredos), validação ponta a ponta no celular de terceiro em janela normal (`GET` + `POST` gerando QR Code Pix em produção) e checklist final de pré-lançamento para a próxima sessão.
- **05/12/2026 (v8):** Definida identidade oficial **Mega da Miada** (URL `mega-da-miada`, prêmio R$ 300,00, sorteio 31/12/2026), aplicada paleta temática de gato laranja com espaço para foto `docs/lazaro.jpg` + barra de progresso e implementada consulta privada **Meus Números** (`?action=meus-numeros`).
- **05/12/2026 (v9 — `/sync-context`):** Registrados renomeação concluída do repositório para `IMiguel/mega-da-miada`, inclusão da foto real `docs/lazaro.jpeg` (corrigida extensão `.jpg` → `.jpeg` no `docs/index.html` e adicionada `og:image` para prévia no WhatsApp) e atualização do checklist final.
- **05/12/2026 (v10):** Adicionado limite anti-abuso de 50 números por pedido (`MAX_NUMEROS_POR_PEDIDO_` no backend + trava no frontend), refinamentos finais de responsividade mobile (`safe-area-inset-bottom`, `92dvh`, `touch-action: manipulation`, cards sem quebra em telas 320–360px) e ajustes de textos no topo e botão de consulta.
- **05/12/2026 (v11):** Ajustada comunicação da campanha de "cirurgia" para "tratamento do Lázaro" (*"Nos ajude com os custos do tratamento do laranjinha!"*) e adicionado cache-busting `?v=2` em `lazaro.jpeg` para substituição da foto.
