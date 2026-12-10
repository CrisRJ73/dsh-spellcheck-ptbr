# dsh-spellcheck-ptbr

Brazilian Portuguese spell check for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) composer — and for any other text field in the Web UI.

Wavy underline under words that look wrong, **right-click** for suggestions, **click** to replace. No dependency on the Electron main process, no native spellcheck popup, no dictionary shipped inside the code.

![wavy underline and the suggestion menu at the cursor](docs/preview.png)

## Why this exists

DSH has no spell checker. The composer is a Lexical `contenteditable`, so the browser's native spell check *can* be enabled — but in practice the native suggestion popup does not replace the word, and it fights the application's own context menu. This plugin replaces that whole path instead of patching it:

- the **Host half** serves a 50 000 word Portuguese frequency list over HTTP, at `/dsh-spellcheck/pt-br.txt.gz`;
- the **client half** fetches that list once, draws its own wavy underline, and renders its own context menu with suggestions that replace the clicked word.

Because neither half needs Electron, it works in the Desktop app and in `dsh web` opened in a normal browser.

## Install

From the DSH **Plugins** panel, add this directory (or install the package with `plugin_manager` `install_bundle` and the absolute package directory). Then restart the app once: the Host half only loads at startup.

```powershell
# the CLI route, if you prefer
dsh plugin install ./dsh-spellcheck-ptbr
```

## Use

1. Type. Words with a plausible correction get a red wavy underline (~300 ms after you stop typing).
2. **Right-click** the word. A menu appears at the cursor with up to six suggestions, and the
   dictionary item at the bottom.
3. Click one. The word is replaced and the underline disappears.

Words the dictionary knows stay clean. Words it does not know but cannot correct (proper nouns, product names) also stay clean — the underline only marks what the plugin can actually fix.

## What it corrects

- missing, extra or wrong accent — `voce` → `você`, `nao` → `não`, `tambem` → `também`;
- a duplicated, swapped or missing letter — `mensgaem` → `mensagem`, `auqi` → `aqui`;
- two words glued together or split apart — `pqrque` → `porque`;
- **punctuation typed in place of a letter** — `descri;oes` → `descrições`. The `;` sits where
  the `ç` should be on an ABNT2 keyboard, and the token would otherwise split in two. The
  plugin rebuilds the word by trying every letter in that position and resolving the accent
  variant; it only offers the result when a word in the list matches.

## Personal dictionary

The 50 000 word list is a sample of Portuguese written in subtitles — it does not contain
every legitimate word (`imobilização` is missing, for one). Right-click any word and pick
**Adicionar ao dicionário**:

- the word stops being underlined immediately;
- it becomes a **source of suggestions**: type it without accents or with a typo and the plugin
  offers the form you taught it (accent folding + a prefix rule for errors the one-edit engine
  cannot reach);
- it is stored twice — `localStorage` (instant, works without the Host) and
  `~/.dsh/spellcheck/aprendidas.txt` (survives cache clearing, shared across profiles);
- **Remover do dicionário** undoes it.

The word added is the word as typed. Accepting `imobilizacao` teaches the misspelling; accept
the correct form.

Diagnostics, from the app console:

```js
__dshSpellcheck.aprendidas()            // the personal dictionary
__dshSpellcheck.sugestoes('imobilizacao') // what would be offered
```

## What it does not correct

- grammar, agreement, crase and regency — that needs a grammar engine, not a dictionary;
- an error that produces another valid word (`casa` / `caso`);
- terminology that is not in the list and was not added to the personal dictionary.

An optional idea, not implemented: send the doubtful word to the model itself for a verdict,
as an extra item at the bottom of the menu. It would cover what a frequency list cannot
(neologisms, names, domain terms), at the cost of a request per word — and of sending that
word to the model. Not done on purpose: the plugin's premise today is that nothing leaves the
machine.

## Requirements

None beyond DSH itself. The word list is downloaded by the Host on first run and cached in `~/.dsh/spellcheck/pt-50k.txt`; set `DSH_SPELLCHECK_WORDS_FILE` to use a local file instead.

## Windows: if a second suggestion box appears

That box is not this plugin and not the browser. It is **Windows text prediction**, which draws its own candidate list next to the caret and ignores the page entirely. Turn it off in **Settings → Time & language → Typing → Show text suggestions when typing on a physical keyboard**.

## Data and privacy

No text leaves your machine. The word list is fetched once from a public GitHub repository; the draft is tokenised and checked locally in the page.

## License

MIT. The word list comes from [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (MIT).
