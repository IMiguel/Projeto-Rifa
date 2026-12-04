# Contexto do Projeto: Rifa Solidária Automática (Cirurgia do Lázaro)

## 1. Objetivo e Público
- **Objetivo:** Criar uma plataforma web de rifa online 100% automática, acessível por link direto (Instagram, WhatsApp, Facebook), onde participantes escolhem números disponíveis, pagam via Pix (QR Code / Copia e Cola) e têm seus números confirmados automaticamente sem precisar enviar comprovantes.
- **Propósito:** Arrecadar fundos para custear a cirurgia do gatinho Lázaro.
- **Valor por número:** R$ 5,00 (com possibilidade de seleção de múltiplos números em uma única cobrança).
- **Público:** Apoiadores e doadores acessando principalmente via celular (mobile-first) e o administrador da rifa.

## 2. Stack e Ambiente
- **Frontend:** HTML5, CSS3 e JavaScript puro (Vanilla JS), responsivo (mobile-first) para funcionar bem dentro dos navegadores internos do Instagram e WhatsApp.
- **Backend e Hospedagem:** Google Apps Script (publicado como Web App público, usando `doGet` para servir a interface e `doPost` para receber webhooks).
- **Banco de Dados:** Google Sheets (abas para `Numeros`, `Pedidos/Transacoes` e `Configuracoes`).
- **Gateway de Pagamento:** API Pix do Mercado Pago (Checkout Transparente / endpoint `/v1/payments`) com baixa automática via Webhook.

## 3. Restrições e Regras de Negócio
- **Baixa 100% automática:** Nenhum comprovante manual deve ser exigido do comprador; a confirmação de pagamento ocorre via webhook do Mercado Pago.
- **Prevenção de concorrência:** Dois usuários não podem reservar o mesmo número ao mesmo tempo (uso obrigatório de `LockService.getScriptLock()` no Apps Script).
- **Expiração de reserva:** Números reservados e não pagos devem expirar automaticamente após um tempo limite (ex: 15 a 30 minutos) via gatilho (Trigger) do Apps Script, voltando a ficar disponíveis.
- **Segurança de credenciais:** O `Access Token` do Mercado Pago deve ficar armazenado exclusivamente em `PropertiesService.getScriptProperties()` no backend `.gs`, nunca exposto no frontend.

## 4. Decisões Arquiteturais (ADRs)
- **Separação Frontend e Backend no Apps Script:**
  - *Arquivos `.gs` (Backend):* `Code.gs` (rotas `doGet`/`doPost`), `RifaService.gs` (regras de reserva, expiração e concorrência), `SheetsRepository.gs` (leitura/escrita na planilha) e `MercadoPagoService.gs` (criação de Pix e validação de pagamento).
  - *Arquivos `.html` (Frontend):* `Index.html`, `Styles.html` e `ClientScript.html`, comunicando-se com o backend via `google.script.run`.
  - *Motivo:* Mantém responsabilidade única, facilita manutenção e isola a lógica financeira da interface.
- **Mercado Pago API Pix em vez de Asaas ou fluxo manual:**
  - *Motivo:* Custo zero de criação de conta (PF), tarifa percentual de ~0,99% (apenas ~R$ 0,05 em um bilhete de R$ 5,00, contra R$ 0,99 fixo do Asaas) e experiência sem atrito para o doador.
- **Google Apps Script + Google Sheets:**
  - *Motivo:* Hospedagem gratuita, HTTPS nativo para receber webhooks (`doPost`) e painel visual na planilha para o administrador acompanhar a arrecadação em tempo real.

## 5. Fora de Escopo (MVP)
- Pagamento por cartão de crédito ou boleto (apenas Pix).
- Sistema de login/senha para participantes (identificação por Nome e WhatsApp na reserva).
- Múltiplas rifas simultâneas no mesmo sistema.

## 6. Histórico de Mudanças de Contexto
- **03/12/2026 (v1):** Criação inicial do contexto com stack em Google Apps Script, HTML/CSS/JS e fluxo sem API bancária.
- **03/12/2026 (v2):** Alteração da estratégia de pagamento para integração 100% automática via API Pix do Mercado Pago (bilhetes a R$ 5,00) usando webhook no `doPost(e)` do Apps Script, eliminando a necessidade de envio manual de comprovantes.