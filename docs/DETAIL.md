# Corretor ortográfico do compositor (pt-BR)

Sublinhado ondulado nas palavras que o plugin sabe corrigir, menu de sugestões no botão
direito e substituição com um clique — dentro do compositor do DSH e em qualquer outro campo
de texto da interface.

## Como funciona

O plugin é um bundle com duas metades:

- **Host** (`index.js`) baixa uma lista de 50 mil palavras do português e a serve em
  `/dsh-spellcheck/pt-br.txt.gz`, com cache de um dia no navegador;
- **Cliente** (`client.js`) baixa essa lista uma vez, verifica o texto localmente, desenha o
  sublinhado numa camada própria e monta o menu de contexto.

O corretor nativo do Chromium fica **desligado** (`spellcheck="false"`). Ele foi testado
primeiro e não serve: a caixa de sugestões que ele desenha é do processo do navegador, não
substitui a palavra e disputa o botão direito com o menu da aplicação.

## O que ele corrige

- acento faltando, sobrando ou trocado — `voce`, `nao`, `tambem`;
- letra duplicada, trocada ou faltando — `mensgaem`, `auqi`;
- palavra colada ou partida — `pqrque`.

## O que ele não corrige

- gramática, concordância, crase e regência;
- erro que gera outra palavra válida (`casa` / `caso`);
- termo que não está na lista — nomes próprios, siglas, jargão.

Regra de projeto: **só é sublinhado o que tem sugestão**. Uma palavra desconhecida sem
candidato plausível fica limpa, em vez de virar vermelho sem correção possível.

## Limitação de plataforma que não é do plugin

Se você vir **duas** caixas de sugestão, a segunda é a previsão de texto do Windows, que
desenha candidatos ao lado do cursor e ignora a página. Desligue em **Configurações → Hora e
idioma → Digitação → Mostrar sugestões de texto ao digitar em teclado físico**.

## Privacidade

Nada do que você digita sai da máquina. A lista é baixada uma vez de um repositório público;
a verificação acontece dentro da página.

## Desligar

**Plug-ins** → desligar *Corretor ortográfico do compositor*. A camada de sublinhado, o menu
e os listeners são desfeitos; o campo e o menu da aplicação voltam ao estado original.

## Dicionário pessoal e resgate de pontuação (1.1.x / 1.2.0)

Três mecanismos, todos no cliente, cada um com uma razão medida:

**1. Dicionário pessoal.** A lista de 50 mil palavras é uma amostra de legenda, não um
dicionário formal: `imobilização` não está nela. O item "Adicionar ao dicionário" guarda a
palavra em `localStorage` (resposta imediata) e em `~/.dsh/spellcheck/aprendidas.txt` (via
rotas do Host: `GET /dsh-spellcheck/aprendidas`, `POST /dsh-spellcheck/aprender?w=`). O Host é
opcional — sem ele, o recurso continua valendo só no navegador.

**2. A palavra aprendida vira sugestão.** Índice sem acento próprio (`LEARNED_FOLDED`) para
achar a forma acentuada quando o texto vem sem acento, mais uma regra de prefixo (≥ 60%) que
cobre erros de 2–3 letras no fim — fora do alcance do motor de uma edição. Palavra já aceita
**não** recebe sugestão: `suggestionsFor()` consulta o dicionário antes de tudo.

**3. Pontuação no lugar de letra.** `descri;oes` → `descrições`. O `;` não é caractere de
palavra, então o tokenizador corta e o plugin vê `descri` e `oes`. A reconstrução tenta cada
letra do alfabeto na posição da pontuação (antes **ou** depois do token) e resolve a forma
correta pelo balde sem acento — porque esse erro específico tem duas falhas ao mesmo tempo
(`;` por `ç`, e falta o `ã`). Só oferece quando existe palavra na lista; dois-pontos legítimos
são testados e não geram falso positivo.

**Diagnóstico:** `window.__dshSpellcheck` com `aprendidas()`, `conhecida(p)` e `sugestoes(p)`.
Existe para responder "a palavra entrou?" sem deduzir pelo menu — a primeira dúvida real do
usuário foi justamente essa.

**Não implementado, por decisão:** submeter a palavra duvidosa ao modelo como item extra de
menu. Cobre neologismo e nome próprio, mas gasta uma requisição por palavra e envia o texto
para fora; a premissa atual do plugin é que nada sai da máquina.
