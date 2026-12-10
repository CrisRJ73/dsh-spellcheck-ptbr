# Histórico

Este projeto nasceu de um pedido simples — "queria corretor ortográfico no compositor" — e
levou cinco versões porque cada tentativa revelou que a camada culpada era outra. O registro
fica aqui porque as tentativas falhas valem mais que o código final.

## 1.1.1 — 10/12/2026 — a palavra aprendida passa a corrigir

Teste real do usuário: aceitou `imobilização` e depois digitou a mesma palavra errada. Duas
falhas apareceram — e as duas eram de projeto, não de digitação.

Medição que explicou o caso: `imobilização` **não existe** na lista de 50 mil palavras
(`mobilização` existe, frequência 153). Por isso a palavra era sublinhada e a única sugestão
era a raiz.

- **Palavra aceita não recebe mais sugestão.** `suggestionsFor()` não consultava o dicionário
  pessoal; ao clicar em `imobilização` recém-aceita, o menu ainda oferecia `mobilização`.
- **Palavra aprendida agora é candidata.** O ranking descartava qualquer candidato ausente da
  lista de frequência, então o que o usuário ensinava nunca servia para corrigir erro de
  digitação da própria palavra. Entra com frequência fictícia 2000.
- **Índice sem acento do dicionário pessoal.** Sem ele, `imobilizacao` (digitado sem acento)
  não recebia `imobilização` — o índice de variantes era construído só a partir da lista.
- **Regra de prefixo para o dicionário pessoal.** Erro de 2–3 edições no fim (`imobilizaa`)
  não é alcançado pela edição única; com prefixo comum ≥ 60%, a palavra aprendida aparece
  com peso menor. Só vale para o vocabulário do usuário — varrer 50 mil palavras a cada tecla
  travaria a digitação.

Verificado com as palavras reais do caso: palavra aceita → nenhuma sugestão; `imobilizacao` →
`imobilização`; `imobilizaa` → `imobilização`; `mobilizacao` → `mobilização`.

## 1.1.0 — 10/12/2026 — dicionário pessoal

O corretor só sabia dizer "não conheço esta palavra". Quando a lista de frequência não cobria
o termo, a única saída era conviver com o sublinhado ou trocar por uma palavra errada.

- **"Adicionar ao dicionário"** no menu de contexto, com o termo entre aspas para não haver
  dúvida sobre o que está sendo aceito. Se a palavra já foi aceita, o item vira
  **"Remover do dicionário"** — aceitar por engano tem volta.
- O item aparece **sempre**, inclusive quando não há sugestão nenhuma. Era exatamente esse o
  caso sem saída: `imobilização` recebia só `mobilização` (a raiz) e o usuário ficava sem
  opção de manter o próprio texto.
- Duas camadas de persistência: `localStorage` (resposta imediata, funciona sem Host) e
  arquivo `~/.dsh/spellcheck/aprendidas.txt` (sobrevive a limpeza de cache e vale em qualquer
  perfil). O Host é opcional — sem as rotas, tudo continua funcionando no navegador.
- Rotas novas: `GET /dsh-spellcheck/aprendidas` (lista) e `POST /dsh-spellcheck/aprender?w=`
  (grava). Entrada validada por expressão regular: 2 a 40 caracteres, letras, apóstrofo e
  hífen; o resto é recusado com 400 — uma chamada malformada não pode encher o dicionário de
  lixo invisível.
- O cache do sublinhado é invalidado só para a palavra mexida, então a linha desaparece na
  hora, sem recarregar a página.

Testado pela metade de Host com `ctx.webServer` falso: lista vazia, inclusão, duplicata
(não duplica), quatro entradas inválidas recusadas e gravação em disco com acento intacto.

## 1.0.0 — 09/12/2026 — primeira versão publicável

- Sublinhado próprio, desenhado em camada fixa a partir de `Range.getClientRects`, sem
  tocar no DOM do Lexical.
- Menu de contexto próprio com até seis sugestões; clique substitui a palavra.
- Motor de sugestão: variante de acento (peso 8) + uma edição de distância (pesos 3/2/1),
  ranqueado por frequência.
- Lista de 50 mil palavras servida pelo Host em `/dsh-spellcheck/pt-br.txt.gz`, com cache
  de um dia no navegador.
- Só sublinha palavra que tem sugestão — nome próprio e termo técnico sem candidato ficam
  limpos.
- Metade de Host sem dependência de Electron; funciona no Desktop e em `dsh web`.

## Linha do tempo das tentativas (o que cada uma ensinou)

### v1.0 — ligar o corretor nativo do Chromium

`spellcheck="true"` + `lang="pt-BR"` no `contenteditable`, e instalar o dicionário `pt-BR`
do Chromium (`pt-br-3-0.bdic`, 3,9 MB) na pasta `Dictionaries` do app.

**Resultado:** o sublinhado apareceu. O menu de sugestões, não.
**Aprendizado:** o app já tinha `spellcheck.dictionaries: ["pt-BR"]` nas preferências, mas
nunca havia baixado o `.bdic`. O arquivo veio de
`redirector.gvt1.com/edgedl/chrome/dict/pt-br-3-0.bdic`.

### v1.1 — menu nativo do Electron

`webContents.on('context-menu')` montando `Menu.buildFromTemplate` com
`params.dictionarySuggestions` e `webContents.replaceMisspelling()`.

**Resultado:** nada aconteceu — e o pior, o menu da aplicação passou a não abrir, deixando o
clique direito morto.
**Aprendizado:** a metade de cliente já bloqueava o menu da aplicação enquanto a de Host
ainda não estava ativa (Host só carrega em reinício). Daí o fail-safe das versões seguintes.

### v1.2 — fail-safe entre as metades

O Host injeta `window.__DSH_SPELLCHECK_HOST__ = true`; o cliente só bloqueia o menu da
aplicação quando encontra essa flag. Sem Host, o clique direito volta ao normal.

**Resultado:** o clique direito voltou ao normal, mas o menu continuava sendo o da aplicação.

### v1.3 — dicionário por HTTP + menu próprio

Rota `/dsh-spellcheck/pt-br.txt.gz` no Host, lista baixada no renderer, menu próprio com
substituição via `execCommand('insertText')`.

**Resultado:** funcionou. **Aprendizado:** `export const inject` precisa ser lista — a forma
`{ required, optional }` deixa o plugin em `pending (waiting for services: required,
optional)`. E a rota de diagnóstico provou `electron:false`: o Host não está no processo
principal do Electron, então `replaceMisspelling` é inalcançável por plugin.

### v1.4 — correção de acento em palavra "válida"

A lista tem `voce` (7.917 ocorrências) e `você` (495.201). A primeira versão desistia da
palavra conhecida; passou a aceitar a variante acentuada quando ela é 5x mais frequente.

### v1.5 — tentativa de calar a caixa nativa no `mousedown`

Desligar `spellcheck` por 650 ms no botão direito, para o Chromium não montar a caixa dele.

**Resultado:** a caixa continuou. **Aprendizado:** ela não era do Chromium.

### v2.0 — inverter o modelo

Corretor do Chromium desligado de vez; sublinhado e menu passam a ser nossos.

**Resultado:** ficou correto, mas a caixa branca continuava aparecendo junto.

### v2.1 — instrumentar em vez de adivinhar

Cliente passa a reportar ao Host o que vê no DOM
(`/dsh-spellcheck/report/last`). O relatório devolveu `spellcheck:"false"`, `marks:1`,
`options:6` — prova de que o corretor do Chromium estava fora e a caixa vinha de outro lugar.

### v2.2 / 1.0.0 — achar o culpado

`HKCU\Software\Microsoft\Input\Settings` com `EnableHwkbTextPrediction = 1`: a **previsão de
texto do Windows**, que desenha candidatos ao lado do cursor e ignora a página inteira. Com
ela desligada, sobrou apenas o menu do plugin.

**Lição que virou seção do README:** quando a caixa aparece e o plugin está comprovadamente
correto, o próximo lugar a olhar não é o app — é o sistema operacional.

## Equivalência de versões

A série local (`@local/dsh-spellcheck-composer` 1.0 a 2.2) e esta publicação (`1.0.0`) são
o mesmo código, exceto por duas coisas: o nome do pacote e a remoção da sonda de diagnóstico
que existia só para a investigação.

## 1.1.2 — 10/12/2026 — o clique passa a ser visível

Teste real mostrou que a dúvida não era sobre a regra: era sobre **não haver sinal nenhum** de
que a palavra entrou. O item do menu mudava de "Adicionar" para "Remover" apenas na próxima
abertura, então quem clicasse ficava sem confirmação e sem saber se a ação tinha valido.

- **Aviso na tela** ao adicionar e ao remover, com o texto do que aconteceu. Some em 2,2 s.
- **`window.__dshSpellcheck`** (diagnóstico, somente leitura): `aprendidas()` lista o
  dicionário pessoal, `conhecida(p)` e `sugestoes(p)` respondem na hora. Permite verificar
  no console se a palavra realmente entrou, em vez de deduzir pelo menu.

Nenhuma regra de aprovação existe: a palavra é aceita no clique. O que não havia era retorno.

## 1.2.0 — 10/12/2026 — pontuação no lugar de letra

Caso levantado pelo usuário: `descri;oes`, digitado de propósito, não recebia `descrições`.
A causa é de tokenização — o `;` não é caractere de palavra, então o plugin via `descri` e
`oes`, nunca a palavra inteira. Nenhum ajuste de ranking resolveria.

Medição que definiu a solução: o erro tem **duas** falhas ao mesmo tempo — `;` no lugar de `ç`
**e** falta do `ã`. Uma substituição simples não alcança; foi preciso combinar com o balde de
variantes sem acento (`descriçoes` e `descrições` caem no mesmo `descricoes`).

- Reconstrução por junção: quando há `;` ou `:` colado ao token (antes **ou** depois dele), o
  plugin tenta cada letra do alfabeto naquela posição e resolve a forma correta pelo índice sem
  acento. Só oferece quando existe palavra correspondente na lista.
- A sugestão reconstruída entra **no topo** do menu e o intervalo de substituição cobre a
  pontuação.
- Dois-pontos legítimos não geram falso positivo (`fim:teste`, `horas:minutos` testados).

Verificado com a lista real: `descri;oes` → `descrições` nos três pontos de cursor; sem
falso positivo nos dois-pontos.

Fica documentado como **ideia não implementada**: submeter a palavra duvidosa ao próprio
modelo, como item extra no fim do menu. Cobre o que uma lista de frequência não cobre, mas
gasta uma requisição por palavra e envia o texto para fora — contra a premissa atual do plugin.

## 1.2.1 — 10/12/2026 — versão reportada de verdade

O diagnóstico remoto (`/dsh-spellcheck/report/last`) reportava `2.1.0` e `2.2.0` em pontos
diferentes do mesmo arquivo, então não havia como saber qual build estava rodando no navegador
— e foi exatamente isso que confundiu o teste do resgate de sugestões: o dicionário tinha a
palavra (`learned: 1`), mas a versão carregada podia ser anterior ao índice sem acento.

- Constante `VERSAO` única (`1.2.1`), usada em todos os eventos de diagnóstico.
- O evento de carga passa a informar `learned`, permitindo conferir pelo servidor se o
  dicionário pessoal do navegador está populado sem abrir o console.
