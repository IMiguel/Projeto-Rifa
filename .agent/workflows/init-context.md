---
description: Inicializa o PROJECT_CONTEXT.md atraves de uma entrevista rapida de 6 perguntas
---
# Workflow: Inicializar Contexto do Projeto

Quando eu acionar este workflow:
1. Não gere código ainda. Faça uma entrevista rápida em uma única mensagem com estas 6 perguntas objetivas:
   - **Objetivo:** O que este projeto resolve e quem vai usar?
   - **Stack:** Quais linguagens, frameworks e bancos de dados vamos usar?
   - **Ambiente/Deploy:** Onde isso vai rodar?
   - **Restrições:** Existe alguma limitação técnica, de custo ou de integração?
   - **Padrões desejados:** Alguma preferência de arquitetura ou biblioteca obrigatória?
   - **Fora de escopo:** O que NÃO queremos fazer nesta versão?
2. Após minhas respostas, crie o arquivo PROJECT_CONTEXT.md na raiz do projeto com as seções: Objetivo e Público, Stack e Ambiente, Restrições e Regras de Negócio, Decisões Arquiteturais (ADRs) e Histórico de Mudanças de Contexto.
3. Revise comigo se o arquivo ficou fiel ao que eu disse antes de começarmos a codar.