// Corretor ortografico do compositor.
//
// Duas camadas, nesta ordem:
//
//   1. NATIVA (Desktop com Electron no Host): liga o spellcheck do Chromium e deixa o menu
//      nativo do processo principal cuidar das sugestoes. Detectada por
//      window.__DSH_SPELLCHECK_HOST__.
//   2. PROPRIA (sem Electron): baixa a lista de palavras servida pelo Host em
//      /dsh-spellcheck/pt-br.txt.gz e monta o proprio menu de contexto â€” sugestoes que
//      substituem a palavra clicada.
//
// Se nenhuma das duas estiver disponivel, o plugin nao intercepta nada: o menu da aplicacao
// continua exatamente como era.

window.__ModuleLoader__.load({
  id: 'dsh-spellcheck-ptbr',
  factory() {
    const LANG = 'pt-BR';
    const WORDS_URL = '/dsh-spellcheck/pt-br.txt.gz';
    const MAX_SUGGESTIONS = 6;
    const IS_ELECTRON = /Electron\/\d/.test(navigator.userAgent || '');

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

    const WORDS = new Map(); // palavra -> frequencia
    const FOLDED = new Map(); // palavra sem acento -> [palavras] (top por frequencia)
    const ALPHABET = new Set();
    let dictReady = false;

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

    function suggestionsFor(word) {
      const lower = word.toLowerCase();
      if (!dictReady || lower.length < 2) return [];

      const knownFreq = WORDS.get(lower) || 0;
      const scored = new Map();
      const push = (candidate, weight) => {
        if (candidate === lower) return;
        const freq = WORDS.get(candidate);
        if (!freq) return;
        const score = freq * weight;
        if (score > (scored.get(candidate) || 0)) scored.set(candidate, score);
      };

      // 1. variantes de acento. Vale mesmo quando a forma sem acento esta no dicionario
      //    (a lista de legendas tem "voce"; o portugues e "vocÃª"), desde que a variante
      //    acentuada seja esmagadoramente mais frequente.
      const sameStem = FOLDED.get(fold(lower));
      if (sameStem) {
        for (const candidate of sameStem) {
          const freq = WORDS.get(candidate) || 0;
          if (!knownFreq || freq >= knownFreq * 5) push(candidate, 8);
        }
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

      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return { word: text.slice(start, end), range };
    }

    // ---------------------------------------------------------------- substituicao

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
            const value = WORDS.has(key) ? [] : suggestionsFor(word);
            if (cache.size > 4000) cache = new Map();
            cache.set(key, value);
            return value;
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
                if (WORDS.has(word.toLowerCase())) continue;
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

          return { refreshNow, schedule, dispose, count: () => lastCount };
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
          if (!options.length) {
            report({
              ev: 'ctx-sem-sugestao', v: '2.1.0', word: found.word,
              dict: dictReady, words: WORDS.size,
              spellcheck: editable.getAttribute('spellcheck'),
              marks: underlinerRef ? underlinerRef.count() : -1,
            });
            return;
          }

          report({
            ev: 'ctx', v: '2.1.0', word: found.word, options: options.length,
            dict: dictReady, words: WORDS.size,
            spellcheck: editable.getAttribute('spellcheck'),
            editableTag: editable.tagName, isCE: editable.isContentEditable,
            marks: underlinerRef ? underlinerRef.count() : -1,
            ua: navigator.userAgent.slice(0, 120),
          });

          event.preventDefault();
          event.stopPropagation();

          menu.open(
            options.map((option) => ({
              label: option,
              run: () => {
                replaceRange(editable, found.range, option);
                if (underlinerRef) underlinerRef.schedule();
              },
            })),
            event.clientX,
            event.clientY,
          );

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
            underliner.refreshNow();
            report({
              ev: 'load', v: '2.1.0', dict: dictReady, words: WORDS.size,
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
