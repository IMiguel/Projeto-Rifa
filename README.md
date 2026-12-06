# 🐱 Mega da Miada — Rifa Solidária do Lázaro

Plataforma web de rifa solidária 100% automática criada para arrecadar fundos para o tratamento do gatinho laranja **Lázaro**.

🔗 **Acesse a rifa:** https://imiguel.github.io/mega-da-miada/

---

## Sobre a Campanha
- **Propósito:** Custear o tratamento veterinário do Lázaro 🧡
- **Números:** 500 números (`001` a `500`) a **R$ 5,00** cada
- **Prêmio:** **R$ 300,00** via Pix
- **Data do sorteio:** **31 de dezembro de 2026**
- **Pagamento:** Pix automático (QR Code e Copia e Cola) com confirmação sem necessidade de enviar comprovante

---

## Arquitetura

O projeto foi desenhado para operar com **custo zero de hospedagem**, compatibilidade com navegadores internos de celular (Instagram e WhatsApp) e prevenção de concorrência:

| Camada | Tecnologia | Papel |
|---|---|---|
| **Frontend público** (`docs/`) | HTML5, CSS3, Vanilla JS + GitHub Pages | Interface mobile-first (abas por centena, filtro, sorteio aleatório, modal Pix e consulta *Meus Números*). Comunica-se com o backend via `fetch(..., { credentials: 'omit' })` |
| **Backend / API / Webhook** (`src/`) | Google Apps Script (V8, `America/Sao_Paulo`) | Endpoints JSON (`doGet`/`doPost`), reserva atômica com `LockService`, expiração automática por gatilho e recepção de webhooks do Mercado Pago |
| **Banco de Dados** | Google Sheets (privada) | Abas `Numeros`, `Pedidos` e `Configuracoes`, servindo também como painel administrativo em tempo real |
| **Pagamentos** | Mercado Pago API Pix (`/v1/payments`) | Geração de QR Code dinâmico com validade controlada (`date_of_expiration`) e baixa automática |

---

## Estrutura do Projeto

```text
.
├── docs/                   # Frontend estático publicado no GitHub Pages (main -> /docs)
│   ├── index.html          # Página principal e modais (Reserva/Pix e Meus Números)
│   ├── styles.css          # Tema "Gato Laranja" (mobile-first)
│   ├── app.js              # Lógica de UI, chamadas fetch sem cookies e polling de status
│   └── lazaro.jpeg         # Foto do Lázaro (também usada como og:image)
├── src/                    # Backend sincronizado com Google Apps Script via clasp
│   ├── appsscript.json     # Manifesto (fuso America/Sao_Paulo, V8, Web App)
│   ├── Code.gs             # Rotas doGet/doPost (API JSON + Webhook) e menu admin "Rifa"
│   ├── RifaService.gs      # Regras de reserva em 2 fases, LockService, expiração e consulta
│   ├── SheetsRepository.gs # Leitura/escrita em lote nas abas Numeros, Pedidos e Configuracoes
│   ├── MercadoPagoService.gs # Integração /v1/payments, consulta oficial e extração de webhook
│   └── *.html              # Fallback interno do Apps Script
├── .clasp.json             # Vínculo local do clasp (rootDir: src)
├── .gitignore              # Bloqueia credenciais, segredos e exportações de planilhas
└── PROJECT_CONTEXT.md      # Contexto vivo e histórico de decisões arquiteturais (ADRs)
```

---

## Segurança e Privacidade

- **Nenhum segredo no repositório:** o `Access Token` do Mercado Pago (`MP_ACCESS_TOKEN`) e a URL de webhook (`WEBHOOK_URL`) ficam armazenados exclusivamente em `PropertiesService.getScriptProperties()` no Google Apps Script.
- **Planilha privada:** nomes, WhatsApps e histórico financeiro permanecem apenas na planilha privada do administrador. A rota pública `?action=info` expõe somente `{ numero, disponivel }`.
- **Consulta privada (`?action=meus-numeros`):** exige o WhatsApp exato com DDD e retorna apenas código do pedido, status, números e valor (sem expor nome completo ou dados de terceiros).
- **Webhook Zero-Trust:** como o Apps Script não expõe headers HTTP no `doPost(e)`, toda notificação recebida é validada diretamente via `GET /v1/payments/{id}` na API oficial do Mercado Pago (conferindo `status === 'approved'` e `transaction_amount >= valorTotal`).
- **Prevenção de concorrência:** a reserva é atômica dentro de `LockService.getScriptLock()` (escrita em lote + `SpreadsheetApp.flush()`), enquanto a chamada externa ao Mercado Pago roda fora do lock com rollback automático em caso de falha.
- **Funções administrativas protegidas:** funções internas usam sufixo `_` e ações do menu da planilha exigem `assertAdmin_()`.

---

## Desenvolvimento e Deploy (para manutenção)

### Pré-requisitos
- Node.js LTS e [`@google/clasp`](https://github.com/google/clasp) instalados globalmente (`npm install -g @google/clasp`)
- Conta Google com [Google Apps Script API](https://script.google.com/home/usersettings) ativada (`clasp login`)
- Conta Mercado Pago com pelo menos uma chave Pix cadastrada (pode ser chave aleatória)

### Configuração no Google Apps Script
1. Envie o backend para o Apps Script:
   ```bash
   clasp push
   ```
2. Publique como **App da Web** (**Executar como:** `Eu` | **Quem pode acessar:** `Qualquer pessoa`) e copie a URL `/exec`.
3. Em **Configurações do projeto → Propriedades do script**, configure:
   - `MP_ACCESS_TOKEN`: Access Token de produção do Mercado Pago (`APP_USR-...`)
   - `WEBHOOK_URL`: URL `/exec` do Web App
4. Na planilha vinculada, use o menu **Rifa**:
   - **Configurar planilha:** cria as abas `Numeros` (500 números), `Pedidos` e `Configuracoes`
   - **Ativar expiração automática (5 min):** instala o acionador periódico de `expirarReservas`
   - **Testar conexão Mercado Pago:** valida o token e a URL de webhook

### Publicação do Frontend
- Qualquer atualização em `docs/` enviada via `git push` para `main` é publicada automaticamente pelo **GitHub Pages** (`Settings → Pages → main /docs`).
