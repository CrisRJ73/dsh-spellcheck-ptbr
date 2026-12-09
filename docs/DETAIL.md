# Corretor ortográfico do compositor

Duas metades que resolvem um problema só: escrever em português no compositor do DSH sem
caçar acento no teclado.

- **Metade de cliente** — liga o corretor nativo do Chromium no campo de texto e declara o
  idioma `pt-BR`. É isso que faz a palavra errada ganhar sublinhado ondulado enquanto você
  digita.
- **Metade de Host** — monta o **menu de contexto nativo** com as sugestões do Chromium, de
  modo que clicar na sugestão **substitui a palavra**. No Desktop, o menu de sugestões só
  existe no processo principal: o renderer não tem `replaceMisspelling`.

## Como usar

1. Escreva. A palavra errada fica sublinhada.
2. **Clique com o botão direito** sobre ela.
3. Escolha a sugestão — a palavra é trocada na hora.
4. `Adicionar ao dicionário` silencia um termo que você usa sempre (nome de projeto, sigla).

O mesmo menu traz cortar, copiar, colar e selecionar tudo, para não perder nada do menu
anterior.

## No Desktop e no navegador

| Onde | Corretor |
|---|---|
| App Desktop (Electron) | sublinhado + menu nativo com substituição |
| `dsh web` aberto num navegador | sublinhado; o menu de contexto continua o da aplicação |

O plugin não substitui o menu da aplicação no navegador: só no Electron, onde o menu nativo
traz as sugestões de verdade.

## O que ele corrige

- acento faltando, sobrando ou trocado — `voce`, `nao`, `tambem`;
- letra trocada ou duplicada que não forma palavra — `mensgaem`, `auqi`;
- palavra colada ou partida.

## O que ele não corrige

- gramática, concordância, crase e regência — exige motor gramatical, não dicionário;
- erro que produz outra palavra válida (`casa`/`caso`);
- termo técnico não dicionarizado: use *Adicionar ao dicionário*.

## Requisito no Desktop

O app precisa do dicionário `pt-BR` do Chromium em
`%APPDATA%\<app>\Dictionaries\pt-BR.bdic`. Se o sublinhado não aparecer, é isso que falta:
o arquivo pode ser obtido em `redirector.gvt1.com/edgedl/chrome/dict/pt-br-3-0.bdic`.

## Como desligar

Painel **Plugins** → desligar *Corretor ortográfico do compositor*. O campo volta ao estado
original, sem o plugin, e o menu da aplicação volta a abrir normalmente.
