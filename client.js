// =====================================================================================
// dsh-spellcheck-ptbr — metade de CLIENTE (roda no navegador/renderer)
// =====================================================================================
//
// O que este arquivo faz, em uma frase: sublinha as palavras que ele sabe corrigir e, no
// botão direito, abre um menu próprio cujas opções substituem a palavra clicada.
//
// POR QUE NÃO USAR O CORRETOR DO NAVEGADOR
// ----------------------------------------
// O compositor do DSH é um `contenteditable` (Lexical). O Chromium consegue verificar
// ortografia nele, e chega a desenhar o sublinhado — mas a caixa de sugestões do Chromium
// NÃO substitui a palavra: ela é desenhada pelo processo do navegador, fora do DOM, e o
// clique não tem para onde ir. Além disso ela disputa o mesmo botão direito com o menu da
// aplicação. Testamos esse caminho a fundo: o atributo `spellcheck="true"` foi ligado, o
// dicionário pt-BR foi instalado na pasta do app, e o resultado continuou sendo uma caixa
// inerte. Por isso o plugin desliga o corretor nativo e faz o trabalho sozinho.
//
// FLUXO
// -----
//   1. o Host (index.js) baixa uma lista de 50 mil palavras e serve em
//      /dsh-spellcheck/pt-br.txt.gz;
//   2. este módulo baixa a lista UMA vez e monta dois índices em memória:
//        WORDS  — palavra -> frequência (para saber o que é palavra válida)
//        FOLDED — palavra sem acento -> variantes (para achar "você" a partir de "voce")
//   3. a cada pausa na digitação (~280 ms) uma camada invisível desenha a linha ondulada
//      embaixo das palavras reprovadas que TENHAM sugestão;
//   4. no botão direito sobre uma palavra reprovada, um menu é aberto no cursor;
//   5. ao clicar numa opção, o texto é substituído e o sublinhado é recalculado.
//
// DECISÃO DE PROJETO: só sublinhamos o que sabemos corrigir. Nome próprio, sigla e termo
// técnico que o dicionário não conhece e para o qual não há candidato ficam limpos. É o
// oposto do corretor tradicional, que pinta tudo de vermelho e não oferece saída.
//
// Nada aqui depende de Electron; o mesmo código roda no app Desktop e em `dsh web`.

window.__ModuleLoader__.load({
  id: 'dsh-spellcheck-ptbr',
  factory() {
    const LANG = 'pt-BR';
    const WORDS_URL = '/dsh-spellcheck/pt-br.txt.gz'; // rota servida pela metade de Host
    const MAX_SUGGESTIONS = 6; // mais que isso o menu fica maior que o interesse
    const IS_ELECTRON = /Electron\/\d/.test(navigator.userAgent || '');

    // Campos em que o plugin atua. `contenteditable` cobre o compositor (Lexical) e
    // textarea/input cobrem os campos simples da interface.
    const EDITABLE_SELECTOR = [
      '[contenteditable=""]',
      '[contenteditable="true"]',
      '[contenteditable="plaintext-only"]',
      'textarea',
      'input[type="text"]',
      'input[type="search"]',
      'input:not([type])',
    ].join(',');

    // ---------------------------------------------------------------- dicionario

    // -------------------------------------------------------------------------------
    // ÍNDICES DO DICIONÁRIO
    // -------------------------------------------------------------------------------
    // WORDS  — a lista de frequência do português (50 mil formas, incluindo plurais e
    //          conjugações, porque é derivada de legenda, não de dicionário formal).
    //          Mapa palavra -> frequência. Serve só para responder "isto é palavra?".
    // FOLDED — a mesma lista sem acentos. É o que permite corrigir o erro mais comum de
    //          quem digita em teclado que não é ABNT2: a palavra certa existe, só falta
    //          o acento. "voce" e "você" caem no mesmo balde.
    // ALPHABET — as letras que aparecem na lista; o gerador de candidatos usa só elas,
    //          o que reduz o espaço de busca e evita sugerir coisa que não existe.
    const WORDS = new Map(); // palavra -> frequência
    const FOLDED = new Map(); // palavra sem acento -> [até 4 variantes]
    const ALPHABET = new Set();
    let dictReady = false;

    // -------------------------------------------------------------------------------
    // DICIONÁRIO PESSOAL
    // -------------------------------------------------------------------------------
    // Existe porque a lista de frequência não cobre tudo: "imobilização" recebia apenas
    // "mobilização" como sugestão e um termo legítimo ficava eternamente sublinhado, sem
    // saída. Agora a palavra aceita entra num conjunto que vale como "conhecida".
    //
    // Duas camadas: localStorage (resposta imediata, funciona sem Host) e arquivo do Host
    // (sobrevive a limpeza de cache do navegador e vale em qualquer perfil). O Host é
    // opcional — se a rota não existir, tudo continua funcionando só no navegador.
    const LEARNED_KEY = 'dsh-spellcheck-aprendidas';
    const ROTA_LISTA = '/dsh-spellcheck/aprendidas';
    const ROTA_APRENDER = '/dsh-spellcheck/aprender';
    const LEARNED = new Set();
    // Índice sem acento das palavras aprendidas. Sem ele, "imobilizacao" (digitado sem
    // acento) nunca receberia "imobilização" como sugestão — o índice FOLDED é construído
    // só a partir da lista de frequência.
    const LEARNED_FOLDED = new Map();
    // Frequência fictícia de uma palavra aprendida. Entra no ranking sem dominar a lista.
    const LEARNED_FREQ = 2000;

    function reindexarAprendidas() {
      LEARNED_FOLDED.clear();
      for (const palavra of LEARNED) {
        const chave = fold(palavra);
        const balde = LEARNED_FOLDED.get(chave);
        if (!balde) LEARNED_FOLDED.set(chave, [palavra]);
        else if (!balde.includes(palavra) && balde.length < 8) balde.push(palavra);
      }
    }

    function carregarAprendidas() {
      try {
        const bruto = window.localStorage.getItem(LEARNED_KEY);
        if (!bruto) return;
        for (const palavra of JSON.parse(bruto)) {
          if (typeof palavra === 'string' && palavra) LEARNED.add(palavra.toLowerCase());
        }
      } catch { /* localStorage bloqueado: segue sem camada local */ }
      reindexarAprendidas();
    }

    function salvarAprendidas() {
      try {
        window.localStorage.setItem(LEARNED_KEY, JSON.stringify([...LEARNED]));
      } catch { /* cota estourada ou bloqueio: ignora */ }
    }

    // Fonte única da verdade sobre "esta palavra está correta?".
    function isKnown(palavra) {
      const chave = String(palavra || '').toLowerCase();
      return WORDS.has(chave) || LEARNED.has(chave);
    }

    function aprender(palavra) {
      LEARNED.add(palavra.toLowerCase());
      reindexarAprendidas();
      salvarAprendidas();
      try {
        fetch(ROTA_APRENDER + '?w=' + encodeURIComponent(palavra), { method: 'POST' })
          .catch(() => { /* Host sem rota: fica só no navegador */ });
      } catch { /* idem */ }
    }

    function esquecer(palavra) {
      LEARNED.delete(palavra.toLowerCase());
      reindexarAprendidas();
      salvarAprendidas();
    }

    // Traz o que já foi aprendido em outra sessão/perfil e mescla com o local.
    function sincronizarAprendidas() {
      try {
        fetch(ROTA_LISTA)
          .then((resposta) => (resposta.ok ? resposta.json() : null))
          .then((dados) => {
            const palavras = dados && Array.isArray(dados.words) ? dados.words : [];
            let mudou = false;
            for (const palavra of palavras) {
              if (typeof palavra !== 'string' || !palavra) continue;
              const chave = palavra.toLowerCase();
              if (!LEARNED.has(chave)) { LEARNED.add(chave); mudou = true; }
            }
            if (mudou) { reindexarAprendidas(); salvarAprendidas(); }
          })
          .catch(() => {});
      } catch { /* sem Host: ignora */ }
    }

    carregarAprendidas();

    // Confirmação visual: sem ela, clicar em "Adicionar" não produz nenhum sinal e o
    // usuário não tem como saber se funcionou — foi exatamente a dúvida que apareceu no
    // primeiro teste real.
    let avisoTimer = null;
    function avisar(texto) {
      try {
        let caixa = document.getElementById('dsh-spellcheck-aviso');
        if (!caixa) {
          caixa = document.createElement('div');
          caixa.id = 'dsh-spellcheck-aviso';
          caixa.setAttribute('role', 'status');
          caixa.style.cssText = [
            'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483000',
            'max-width:320px', 'padding:10px 14px', 'border-radius:8px',
            'background:rgba(30,30,34,.96)', 'color:#f2f2f4', 'font:13px/1.35 system-ui,sans-serif',
            'box-shadow:0 6px 24px rgba(0,0,0,.35)', 'pointer-events:none',
            'opacity:0', 'transition:opacity .18s ease', 'border:1px solid rgba(255,255,255,.12)',
          ].join(';');
          document.body.appendChild(caixa);
        }
        caixa.textContent = texto;
        caixa.style.opacity = '1';
        if (avisoTimer) clearTimeout(avisoTimer);
        avisoTimer = setTimeout(() => { if (caixa) caixa.style.opacity = '0'; }, 2200);
      } catch { /* interface indisponivel: segue sem aviso */ }
    }

    // Diagnóstico acessível pelo console do app: permite responder "a palavra entrou no
    // dicionário?" sem adivinhação. Somente leitura.
    try {
      window.__dshSpellcheck = {
        versao: '1.1.1',
        aprendidas: () => [...LEARNED],
        conhecida: (palavra) => isKnown(palavra),
        sugestoes: (palavra) => suggestionsFor(palavra),
      };
    } catch { /* ambiente sem window */ }

    function fold(word) {
      return word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }

    function parseDictionary(text) {
      const lines = text.split('\n');
      for (const line of lines) {
        if (!line) continue;
        const space = line.lastIndexOf(' ');
        if (space <= 0) continue;
        const word = line.slice(0, space).trim().toLowerCase();
        const freq = Number(line.slice(space + 1)) || 0;
        if (!word || word.length > 30) continue;
        WORDS.set(word, freq);
        for (const ch of word) ALPHABET.add(ch);
        const f = fold(word);
        const bucket = FOLDED.get(f);
        if (!bucket) FOLDED.set(f, [word]);
        else if (bucket.length < 4) bucket.push(word);
      }
      dictReady = WORDS.size > 5000;
    }

    async function loadDictionary() {
      try {
        const response = await fetch(WORDS_URL, { credentials: 'same-origin' });
        if (!response.ok) return;
        const text = await response.text();
        if (text.length < 50000) return;
        parseDictionary(text);
      } catch {
        // sem dicionario: cai no comportamento nativo
      }
    }

    // -------------------------------------------------------------------------------
    // MOTOR DE SUGESTÃO
    // -------------------------------------------------------------------------------
    // Duas famílias de candidato, nesta ordem de confiança:
    //
    //   1. VARIANTE DE ACENTO (peso 8) — a mesma palavra com outro acento. Vale inclusive
    //      quando a forma sem acento está na lista: "voce" aparece na lista de legendas
    //      (frequência 7.917), mas "você" aparece 495.201 vezes. A regra é aceitar a
    //      variante acentuada quando ela é pelo menos 5x mais frequente — assim não
    //      sugerimos acento para palavra que já está certa.
    //
    //   2. UMA EDIÇÃO DE DISTÂNCIA (pesos 3/2/1) — letra removida, trocada, substituída ou
    //      inserida. É a correção clássica de erro de digitação e cobre "mensgaem",
    //      "auqi", "tete". Só roda para palavra DESCONHECIDA: aplicar isso a palavra
    //      válida encheria o menu de lixo ("casa" -> "caso", "causa").
    //
    // O ranking final é frequência x peso, cortado em MAX_SUGGESTIONS.
    function suggestionsFor(word) {
      const lower = word.toLowerCase();
      if (!dictReady || lower.length < 2) return [];

      // Palavra já aceita NÃO recebe sugestão de correção. Era o defeito visível: ao
      // clicar em "imobilização" recém-adicionada, o menu ainda oferecia "mobilização".
      if (isKnown(lower)) return [];

      const knownFreq = WORDS.get(lower) || 0;
      const scored = new Map();
      const push = (candidate, weight) => {
        if (candidate === lower) return;
        // Candidata do dicionário pessoal entra com frequência fictícia: sem isso ela era
        // descartada por não existir na lista de frequência, e a palavra ensinada nunca
        // servia para corrigir um erro de digitação dela mesma.
        const freq = WORDS.get(candidate) || (LEARNED.has(candidate) ? LEARNED_FREQ : 0);
        if (!freq) return;
        const score = freq * weight;
        if (score > (scored.get(candidate) || 0)) scored.set(candidate, score);
      };

      // 1. variantes de acento. Vale mesmo quando a forma sem acento esta no dicionario
      //    (a lista de legendas tem "voce"; o portugues e "vocÃª"), desde que a variante
      //    acentuada seja esmagadoramente mais frequente.
      const sameStem = FOLDED.get(fold(lower)) || [];
      const aprendidasStem = LEARNED_FOLDED.get(fold(lower)) || [];
      for (const candidate of [...sameStem, ...aprendidasStem]) {
        const freq = WORDS.get(candidate) || LEARNED_FREQ;
        if (!knownFreq || freq >= knownFreq * 5) push(candidate, 8);
      }

      // 2. uma edicao de distancia, so para palavra desconhecida: letra trocada,
      //    duplicada ou faltando. Aplicar isso a palavra valida encheria o menu de lixo.
      if (!knownFreq) {
        const letters = [...ALPHABET];
        const n = lower.length;
        for (let i = 0; i < n; i += 1) {
          push(lower.slice(0, i) + lower.slice(i + 1), 3); // removeu
          if (i + 1 < n) {
            push(lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2), 2); // trocou
          }
          for (const ch of letters) {
            push(lower.slice(0, i) + ch + lower.slice(i + 1), 1); // substituiu
            push(lower.slice(0, i) + ch + lower.slice(i), 1); // inseriu
          }
        }
        for (const ch of letters) push(lower + ch, 1);
      }

      // 3. Prefixo parecido com uma palavra aprendida. Cobre erro de 2 ou 3 edições no
      //    fim da palavra ("imobilizaa" -> "imobilização"), que a edição única não alcança.
      //    Aplica-se SÓ ao dicionário pessoal: varrer 50 mil palavras a cada tecla travaria
      //    a digitação, e o vocabulário do usuário é pequeno por definição.
      if (scored.size < MAX_SUGGESTIONS) {
        const minimo = Math.max(4, Math.ceil(lower.length * 0.6));
        for (const aprendida of LEARNED) {
          if (aprendida === lower) continue;
          let comum = 0;
          while (comum < aprendida.length && comum < lower.length
            && aprendida[comum] === lower[comum]) comum += 1;
          if (comum >= minimo) push(aprendida, 2);
        }
      }

      return [...scored.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_SUGGESTIONS)
        .map(([candidate]) => candidate);
    }

    // ---------------------------------------------------------------- campos

    function isTextInput(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.isContentEditable) return true;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName === 'INPUT') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        return type === 'text' || type === 'search';
      }
      return false;
    }

    function enable(el) {
      if (!isTextInput(el)) return;
      try {
        // Corretor do Chromium DESLIGADO: ele desenha a caixa nativa de sugestoes que nao
        // conseguimos remover por DOM. O sublinhado passa a ser nosso.
        if (el.getAttribute('spellcheck') !== 'false') el.setAttribute('spellcheck', 'false');
        if (el.getAttribute('autocorrect') !== 'off') el.setAttribute('autocorrect', 'off');
      } catch { /* elemento removido */ }
    }

    function resolveEditable(node) {
      if (!node || node.nodeType !== 1) return null;
      const el = node instanceof Element ? node : null;
      if (!el) return null;
      const closest = el.closest ? el.closest(EDITABLE_SELECTOR) : null;
      if (closest) return closest;
      return isTextInput(el) ? el : null;
    }

    // ---------------------------------------------------------------- palavra sob o cursor

    const WORD_CHAR = /[\p{L}\p{M}'-]/u;
    // Pontuação que, no teclado ABNT2, fica no lugar de uma letra: ';' no lugar de 'ç' é o
    // erro clássico ("descri;oes" por "descrições"). O tokenizador corta no ';' e o plugin
    // passaria a ver apenas "descri" e "oes", sem chance de corrigir.
    const PUNCT_COMO_LETRA = /[;:]/;

    // Devolve a forma correta de uma palavra: ela mesma se estiver na lista, ou a variante
    // acentuada mais frequente se o que está escrito só erra os acentos.
    // Existe porque "descriçoes" (com ';' trocado por 'ç') não está na lista, mas
    // "descrições" está — e as duas caem no mesmo balde sem acento.
    function melhorForma(palavra) {
      const lower = String(palavra || '').toLowerCase();
      if (isKnown(lower)) return lower;
      const balde = FOLDED.get(fold(lower));
      if (!balde || !balde.length) return null;
      let melhor = null;
      for (const variante of balde) {
        const freq = WORDS.get(variante) || 0;
        if (!melhor || freq > melhor.freq) melhor = { variante, freq };
      }
      return melhor ? melhor.variante : null;
    }

    // Tenta reconstruir a palavra quando a pontuação substituiu uma letra.
    // Devolve { range, corrigir } ou null. Só aceita quando alguma letra do alfabeto forma
    // uma palavra CONHECIDA — ou seja, nunca inventa: ou existe, ou não oferece nada.
    function tentarJuncao(node, text, start, end) {
      const inicioLimpo = start === 0 || !WORD_CHAR.test(text[start - 1]);

      // caso A: pontuação DEPOIS do token ("descri;oes", cursor em "descri")
      if (inicioLimpo && end < text.length && PUNCT_COMO_LETRA.test(text[end])) {
        let fimCauda = end + 1;
        while (fimCauda < text.length && WORD_CHAR.test(text[fimCauda])) fimCauda += 1;
        const cauda = text.slice(end + 1, fimCauda);
        if (cauda.length >= 2) {
          const comeco = text.slice(start, end);
          for (const letra of ALPHABET) {
            const corrigida = melhorForma(comeco + letra + cauda);
            if (corrigida) {
              const range = document.createRange();
              range.setStart(node, start);
              range.setEnd(node, fimCauda);
              return { range, corrigir: corrigida, palavra: text.slice(start, fimCauda) };
            }
          }
        }
      }

      // caso B: pontuação ANTES do token (cursor em "oes", de "descri;oes")
      if (start > 0 && PUNCT_COMO_LETRA.test(text[start - 1])) {
        let inicioCauda = start - 1;
        while (inicioCauda > 0 && WORD_CHAR.test(text[inicioCauda - 1])) inicioCauda -= 1;
        const comeco = text.slice(inicioCauda, start - 1);
        const cauda = text.slice(start, end);
        if (comeco.length >= 2 && cauda.length >= 2) {
          for (const letra of ALPHABET) {
            const corrigida = melhorForma(comeco + letra + cauda);
            if (corrigida) {
              const range = document.createRange();
              range.setStart(node, inicioCauda);
              range.setEnd(node, end);
              return { range, corrigir: corrigida, palavra: text.slice(inicioCauda, end) };
            }
          }
        }
      }

      return null;
    }

    function wordAtPoint(x, y) {
      let caret = null;
      if (document.caretRangeFromPoint) {
        caret = document.caretRangeFromPoint(x, y);
      } else if (document.caretPositionFromPoint) {
        const position = document.caretPositionFromPoint(x, y);
        if (position && position.offsetNode) {
          caret = document.createRange();
          caret.setStart(position.offsetNode, position.offset);
          caret.collapse(true);
        }
      }
      if (!caret || !caret.startContainer || caret.startContainer.nodeType !== 3) return null;

      const node = caret.startContainer;
      const text = node.data;
      let start = caret.startOffset;
      let end = caret.startOffset;
      while (start > 0 && WORD_CHAR.test(text[start - 1])) start -= 1;
      while (end < text.length && WORD_CHAR.test(text[end])) end += 1;
      if (start === end) return null;

      const juncao = tentarJuncao(node, text, start, end);
      if (juncao) {
        return { word: juncao.palavra, range: juncao.range, corrigir: juncao.corrigir };
      }

      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return { word: text.slice(start, end), range };
    }

    // ---------------------------------------------------------------- substituicao

    // -------------------------------------------------------------------------------
    // SUBSTITUIÇÃO DO TEXTO
    // -------------------------------------------------------------------------------
    // No compositor (Lexical) a substituição passa por `execCommand('insertText')` com a
    // seleção posta sobre a palavra: isso dispara `beforeinput`/`input`, que o editor
    // interpreta como digitação normal e reconcilia o estado interno dele.
    //
    // Se o comando falhar (editor rejeitou, seleção inválida), o plano B é editar o nó de
    // texto direto. O Lexical observa mutações externas e reconcilia — pode gerar um passo
    // de histórico estranho, mas não corrompe o documento.
    //
    // Em textarea/input a via é outra: `setRangeText`, que preserva o cursor.
    function replaceRange(editable, range, replacement) {
      try {
        if (editable.tagName === 'TEXTAREA' || editable.tagName === 'INPUT') {
          const start = range.startOffset;
          const end = range.endOffset;
          editable.setSelectionRange(start, end);
          editable.setRangeText(replacement, start, end, 'end');
          editable.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: replacement }));
          return true;
        }

        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const ok = document.execCommand('insertText', false, replacement);
        if (ok) return true;

        // Plano B: edicao direta do no de texto. O Lexical reconcilia por MutationObserver.
        const node = range.startContainer;
        if (!node || node.nodeType !== 3) return false;
        const start = range.startOffset;
        const end = range.endOffset;
        node.data = node.data.slice(0, start) + replacement + node.data.slice(end);
        const caret = document.createRange();
        caret.setStart(node, start + replacement.length);
        caret.collapse(true);
        selection.removeAllRanges();
        selection.addRange(caret);
        return true;
      } catch {
        return false;
      }
    }

    // ---------------------------------------------------------------- diagnostico

    function report(payload) {
      try {
        const body = JSON.stringify(payload);
        if (body.length > 1800) return;
        fetch('/dsh-spellcheck/report?d=' + encodeURIComponent(body), { credentials: 'same-origin' })
          .catch(() => {});
      } catch { /* diagnostico nunca quebra o plugin */ }
    }

    // ---------------------------------------------------------------- menu proprio

    // -------------------------------------------------------------------------------
    // MENU DE CONTEXTO PRÓPRIO
    // -------------------------------------------------------------------------------
    // Não usamos o serviço de menu da aplicação por dois motivos: (a) o alvo dele é uma
    // família tipada de contexto, que não cobre "palavra sob o cursor dentro do editor";
    // (b) queremos o menu colado no ponteiro, com uma responsabilidade só — trocar a
    // palavra. O menu é um nó solto em `document.body`, posicionado em coordenadas de
    // viewport, com fechamento por clique fora, Escape, rolagem e remoção do plugin.
    function createMenu(labels) {
      let root = null;
      let cleanup = null;

      function close() {
        if (root && root.parentNode) root.parentNode.removeChild(root);
        root = null;
        if (cleanup) { cleanup(); cleanup = null; }
      }

      function open(items, x, y, onPick) {
        close();
        root = document.createElement('div');
        root.setAttribute('role', 'menu');
        root.setAttribute('data-dsh-spell-menu', '1');
        root.style.cssText = [
          'position:fixed', 'z-index:2147483000', 'min-width:180px', 'padding:4px',
          'border-radius:8px', 'background:var(--dsw-color-surface, #fff)',
          'color:var(--dsw-color-text, #111)', 'border:1px solid rgba(0,0,0,.14)',
          'box-shadow:0 8px 28px rgba(0,0,0,.22)', 'font:13px/1.35 system-ui,sans-serif',
        ].join(';');

        for (const item of items) {
          const row = document.createElement('button');
          row.type = 'button';
          row.textContent = item.label;
          row.style.cssText = [
            'display:block', 'width:100%', 'text-align:left', 'padding:6px 10px',
            'border:0', 'border-radius:5px', 'background:transparent', 'color:inherit',
            'font:inherit', 'cursor:pointer',
          ].join(';');
          row.addEventListener('mouseenter', () => { row.style.background = 'rgba(127,127,127,.16)'; });
          row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
          row.addEventListener('mousedown', (event) => { event.preventDefault(); });
          row.addEventListener('click', () => {
            close();
            item.run();
          });
          root.appendChild(row);
        }

        document.body.appendChild(root);

        const rect = root.getBoundingClientRect();
        const left = Math.min(x, window.innerWidth - rect.width - 8);
        const top = Math.min(y, window.innerHeight - rect.height - 8);
        root.style.left = Math.max(8, left) + 'px';
        root.style.top = Math.max(8, top) + 'px';

        const onPointerDown = (event) => { if (root && !root.contains(event.target)) close(); };
        const onKeyDown = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
        const onScroll = () => close();
        window.addEventListener('mousedown', onPointerDown, true);
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('scroll', onScroll, true);
        cleanup = () => {
          window.removeEventListener('mousedown', onPointerDown, true);
          window.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('scroll', onScroll, true);
        };
        return root;
      }


      return { open, close, get isOpen() { return Boolean(root); } };
    }

    // ---------------------------------------------------------------- plugin

    return {
      apply(ctx) {
        // Duas metades do mesmo recurso, registradas juntas:
        //   1. o sublinhado (camada visual);
        //   2. o menu (interação de botão direito).
        // Tudo que é registrado aqui devolve função de limpeza: desligar o plugin no
        // painel Plugins desfaz listeners, observador, camada e menu sem deixar resíduo.
        const pt = /^pt/i.test(navigator.language || '');
        const labels = pt
          ? { noSuggestions: 'Nenhuma sugestÃ£o' }
          : { noSuggestions: 'No suggestions' };
        const menu = createMenu(labels);
        let underlinerRef = null;

        function nativeAvailable() {
          return IS_ELECTRON && window.__DSH_SPELLCHECK_HOST__ === true;
        }

        // Sublinhado proprio: o Chromium nao desenha mais nada. Marcamos apenas as palavras
        // que TEMOS sugestao para oferecer â€” assim nome proprio e termo tecnico sem
        // candidato ficam limpos, em vez de virar vermelho sem correcao possivel.
        const WAVE = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' "
          + "width='6' height='3'><path d='M0 2 Q1.5 0.4 3 2 T6 2' fill='none' "
          + "stroke='%23e5484d' stroke-width='1'/></svg>\") repeat-x";

        // ---------------------------------------------------------------------------
        // SUBLINHADO PRÓPRIO
        // ---------------------------------------------------------------------------
        // Camada fixa, transparente a cliques, sobre a página inteira. Para cada palavra
        // reprovada pedimos as posições reais do texto ao navegador (`Range.getClientRects`)
        // e desenhamos um traço ondulado (SVG em data URI) logo abaixo de cada pedaço —
        // uma palavra que quebra de linha gera dois ou três traços e fica certo.
        //
        // Detalhes que importam:
        //  - não tocamos no DOM do Lexical; só lemos. Nada de embrulhar texto em <span>,
        //    que quebraria o editor;
        //  - o desenho é refeito ~280 ms depois da última tecla, e também em rolagem e
        //    redimensionamento (as coordenadas são de viewport, envelhecem rápido);
        //  - há um orçamento de 80 palavras por passada: um texto enorme com muitos termos
        //    desconhecidos não pode travar a digitação;
        //  - cache por palavra evita recalcular o mesmo erro a cada tecla.
        function createUnderliner() {
          let layer = null;
          let timer = null;
          let cache = new Map();
          let lastCount = 0;

          function ensureLayer() {
            if (layer && layer.isConnected) return layer;
            layer = document.createElement('div');
            layer.setAttribute('aria-hidden', 'true');
            layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;'
              + 'z-index:2147482000;overflow:hidden';
            document.body.appendChild(layer);
            return layer;
          }

          function clear() {
            if (layer) layer.textContent = '';
          }

          function cachedSuggestions(word) {
            const key = word.toLowerCase();
            if (cache.has(key)) return cache.get(key);
            const value = isKnown(key) ? [] : suggestionsFor(word);
            if (cache.size > 4000) cache = new Map();
            cache.set(key, value);
            return value;
          }

          // Depois de aceitar/remover uma palavra, o cache guardaria a decisão antiga e o
          // sublinhado continuaria na tela. Esta função derruba só a entrada afetada.
          function invalidar(palavra) {
            cache.delete(String(palavra || '').toLowerCase());
          }

          function draw(editable) {
            if (!dictReady) { clear(); return; }
            const root = ensureLayer();
            root.textContent = '';
            if (!editable || !editable.isConnected) return;
            if (editable.tagName === 'TEXTAREA' || editable.tagName === 'INPUT') return;

            const walker = document.createTreeWalker(editable, NodeFilter.SHOW_TEXT);
            let node;
            let budget = 80;
            let added = 0;
            while ((node = walker.nextNode()) && budget > 0) {
              const text = node.data;
              if (!text || text.length < 3) continue;
              const regex = /[\p{L}\p{M}'-]{3,}/gu;
              let match;
              while ((match = regex.exec(text)) && budget > 0) {
                const word = match[0];
                if (isKnown(word)) continue;
                const options = cachedSuggestions(word);
                if (!options.length) continue;
                budget -= 1;
                const range = document.createRange();
                range.setStart(node, match.index);
                range.setEnd(node, match.index + word.length);
                for (const rect of range.getClientRects()) {
                  if (rect.width < 2 || rect.height < 2) continue;
                  const mark = document.createElement('span');
                  mark.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.bottom - 4}px;`
                    + `width:${rect.width}px;height:3px;background:${WAVE};`;
                  root.appendChild(mark);
                  added += 1;
                }
              }
            }
            lastCount = added;
          }

          function refreshNow() {
            draw(resolveEditable(document.activeElement));
          }

          function schedule() {
            if (timer) clearTimeout(timer);
            timer = setTimeout(refreshNow, 280);
          }

          function dispose() {
            if (timer) clearTimeout(timer);
            if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
            layer = null;
            cache = new Map();
          }

          return { refreshNow, schedule, dispose, invalidar, count: () => lastCount };
        }

        function onContextMenu(event) {
          const editable = resolveEditable(event.target);
          if (!editable) return;

          // Com o menu nativo do Electron ativo, ele cuida de tudo.
          if (nativeAvailable()) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }

          if (!dictReady) return; // sem dicionario: menu da aplicacao, como antes

          const found = wordAtPoint(event.clientX, event.clientY);
          if (!found || found.word.length < 2) return;

          const options = suggestionsFor(found.word);
          // Resgate de "pontuação no lugar de letra": a sugestão vem pronta do extrator
          // ("descri;oes" -> "descrições") e o range cobre a pontuação também.
          if (found.corrigir && !options.includes(found.corrigir)) options.unshift(found.corrigir);
          const jaAprendida = LEARNED.has(found.word.toLowerCase());

          // A opção de dicionário existe SEMPRE — inclusive quando não há sugestão nenhuma.
          // É justamente o caso que motivou o recurso: a lista só oferecia a raiz da palavra
          // ("mobilização" para "imobilização"), e o usuário ficava sem saída.
          const itens = options.map((option) => ({
            label: option,
            run: () => {
              replaceRange(editable, found.range, option);
              if (underlinerRef) underlinerRef.schedule();
            },
          }));

          itens.push(jaAprendida
            ? {
              label: `Remover "${found.word}" do dicionário`,
              run: () => {
                esquecer(found.word);
                avisar(`"${found.word}" removida do dicionário`);
                if (underlinerRef) { underlinerRef.invalidar(found.word); underlinerRef.schedule(); }
                report({ ev: 'esquecer', v: '2.2.0', word: found.word, total: LEARNED.size });
              },
            }
            : {
              label: `Adicionar "${found.word}" ao dicionário`,
              run: () => {
                aprender(found.word);
                avisar(`"${found.word}" adicionada — agora ela corrige os próprios erros`);
                if (underlinerRef) { underlinerRef.invalidar(found.word); underlinerRef.schedule(); }
                report({ ev: 'aprender', v: '2.2.0', word: found.word, total: LEARNED.size });
              },
            });

          report({
            ev: options.length ? 'ctx' : 'ctx-sem-sugestao', word: found.word,
            v: '2.2.0', options: options.length,
            dict: dictReady, words: WORDS.size, learned: LEARNED.size,
            spellcheck: editable.getAttribute('spellcheck'),
            editableTag: editable.tagName, isCE: editable.isContentEditable,
            marks: underlinerRef ? underlinerRef.count() : -1,
            ua: navigator.userAgent.slice(0, 120),
          });

          event.preventDefault();
          event.stopPropagation();

          menu.open(itens, event.clientX, event.clientY);

        }

        function onFocusIn(event) {
          const editable = resolveEditable(event.target);
          if (editable) enable(editable);
        }

        function onActiveChanged() {
          if (document.activeElement) enable(resolveEditable(document.activeElement));
        }

        ctx.effect(() => {
          const underliner = createUnderliner();
          underlinerRef = underliner;

          function onInput() { underliner.schedule(); }
          function onScrollOrResize() { underliner.refreshNow(); }

          document.addEventListener('contextmenu', onContextMenu, true);
          document.addEventListener('focusin', onFocusIn, true);
          document.addEventListener('click', onActiveChanged, true);
          document.addEventListener('keydown', onFocusIn, true);
          document.addEventListener('input', onInput, true);
          document.addEventListener('scroll', onScrollOrResize, true);
          window.addEventListener('resize', onScrollOrResize);

          let observer = null;
          if (typeof MutationObserver === 'function') {
            observer = new MutationObserver((records) => {
              for (const record of records) {
                if (record.type !== 'attributes') continue;
                const el = record.target;
                if (el && isTextInput(el) && el.getAttribute('spellcheck') !== 'false') enable(el);
              }
            });
            observer.observe(document.body, {
              subtree: true, attributes: true, attributeFilter: ['spellcheck'],
            });
          }

          onActiveChanged();
          loadDictionary().then(() => {
            sincronizarAprendidas();
            underliner.refreshNow();
            report({
              ev: 'load', v: '2.2.0', dict: dictReady, words: WORDS.size,
              learned: LEARNED.size,
              marks: underliner.count(), ua: navigator.userAgent.slice(0, 120),
            });
          });

          return () => {
            document.removeEventListener('contextmenu', onContextMenu, true);
            document.removeEventListener('focusin', onFocusIn, true);
            document.removeEventListener('click', onActiveChanged, true);
            document.removeEventListener('keydown', onFocusIn, true);
            document.removeEventListener('input', onInput, true);
            document.removeEventListener('scroll', onScrollOrResize, true);
            window.removeEventListener('resize', onScrollOrResize);
            if (observer) observer.disconnect();
            underliner.dispose();
            menu.close();
          };
        });
      },
    };
  },
});
