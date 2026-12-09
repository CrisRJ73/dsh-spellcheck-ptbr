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
2. **Right-click** the word. A menu appears at the cursor with up to six suggestions.
3. Click one. The word is replaced and the underline disappears.

Words the dictionary knows stay clean. Words it does not know but cannot correct (proper nouns, product names) also stay clean — the underline only marks what the plugin can actually fix.

## What it corrects

- missing, extra or wrong accent — `voce` → `você`, `nao` → `não`, `tambem` → `também`;
- a duplicated, swapped or missing letter — `mensgaem` → `mensagem`, `auqi` → `aqui`;
- two words glued together or split apart — `pqrque` → `porque`.

## What it does not correct

- grammar, agreement, crase and regency — that needs a grammar engine, not a dictionary;
- an error that produces another valid word (`casa` / `caso`);
- terminology that is not in the list.

## Requirements

None beyond DSH itself. The word list is downloaded by the Host on first run and cached in `~/.dsh/spellcheck/pt-50k.txt`; set `DSH_SPELLCHECK_WORDS_FILE` to use a local file instead.

## Windows: if a second suggestion box appears

That box is not this plugin and not the browser. It is **Windows text prediction**, which draws its own candidate list next to the caret and ignores the page entirely. Turn it off in **Settings → Time & language → Typing → Show text suggestions when typing on a physical keyboard**.

## Data and privacy

No text leaves your machine. The word list is fetched once from a public GitHub repository; the draft is tokenised and checked locally in the page.

## License

MIT. The word list comes from [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (MIT).
