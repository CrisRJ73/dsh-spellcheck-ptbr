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
