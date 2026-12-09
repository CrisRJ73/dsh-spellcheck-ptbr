// Metade de Host do corretor.
//
// Duas responsabilidades:
//
// 1. MENU NATIVO (quando existe Electron de verdade no processo):
//    no Desktop, as sugestoes ortograficas vem de `params.dictionarySuggestions` e a
//    substituicao de `webContents.replaceMisspelling()` — so o processo principal tem isso.
//
// 2. DICIONARIO POR HTTP (sempre):
//    serve a lista de palavras em `/dsh-spellcheck/pt-br.txt.gz`. O renderer usa essa lista
//    para montar o proprio menu quando a via nativa nao existe. E o caminho que funciona
//    independente de o Host estar no processo principal ou num processo separado.
//
// Nada aqui derruba o app: qualquer falha vira ausencia de recurso, nao erro.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip);

// `webServer` e a unica dependencia de servico: sem ela nao ha rota do dicionario.
// Forma em lista: o Cordis le um objeto `inject` como mapa de nomes, nao como
// { required, optional }.
export const inject = ['webServer'];

const WORDS_URL =
  'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/pt/pt_50k.txt';
const ROUTE_PING = '/dsh-spellcheck/ping';
const ROUTE_WORDS = '/dsh-spellcheck/pt-br.txt.gz';

function logBeacon(payload) {
  // Deixa rastro para diagnostico sem depender do log do app.
  const file = path.join(os.tmpdir(), 'dsh-spellcheck-host.json');
  fs.writeFile(file, JSON.stringify(payload, null, 2), 'utf8').catch(() => {});
}

async function ensureWordsFile() {
  const override = process.env.DSH_SPELLCHECK_WORDS_FILE;
  if (override) {
    try {
      const st = await fs.stat(override);
      if (st.size > 100000) return override;
    } catch { /* segue */ }
  }

  const dir = path.join(os.homedir(), '.dsh', 'spellcheck');
  const cached = path.join(dir, 'pt-50k.txt');
  try {
    const st = await fs.stat(cached);
    if (st.size > 100000) return cached;
  } catch { /* baixa */ }

  await fs.mkdir(dir, { recursive: true });
  const response = await fetch(WORDS_URL);
  if (!response.ok) throw new Error('download falhou: ' + response.status);
  const text = await response.text();
  if (text.length < 100000) throw new Error('lista baixada suspeita');
  await fs.writeFile(cached, text, 'utf8');
  return cached;
}

function tryLoadElectron() {
  try {
    const require = createRequire(import.meta.url);
    const electron = require('electron');
    if (electron && electron.BrowserWindow && electron.Menu) return electron;
  } catch { /* nao e Electron */ }
  return null;
}

function menuLabels(electron) {
  const locale = String(electron.app.getLocale() || 'en').toLowerCase();
  return locale.startsWith('pt')
    ? { noSuggestions: 'Nenhuma sugestão', learn: 'Adicionar ao dicionário' }
    : { noSuggestions: 'No suggestions', learn: 'Add to dictionary' };
}

function attachWindow(electron, win, labels) {
  const wc = win.webContents;
  if (!wc || wc.__dshSpellcheckMenu) return;
  wc.__dshSpellcheckMenu = true;

  const markHost = () => {
    wc.executeJavaScript('window.__DSH_SPELLCHECK_HOST__ = true;', true).catch(() => {});
  };
  wc.on('dom-ready', markHost);
  wc.on('did-finish-load', markHost);
  markHost();

  wc.on('context-menu', (_event, params) => {
    if (!params || !params.isEditable) return;
    const word = String(params.misspelledWord || '').trim();
    if (!word) return; // sem palavra errada: o menu da aplicacao cuida do resto

    const suggestions = Array.isArray(params.dictionarySuggestions)
      ? params.dictionarySuggestions.filter((s) => typeof s === 'string' && s.length).slice(0, 8)
      : [];

    const template = [];
    if (suggestions.length) {
      for (const suggestion of suggestions) {
        template.push({
          label: suggestion,
          click: () => { try { wc.replaceMisspelling(suggestion); } catch { /* ignorar */ } },
        });
      }
    } else {
      template.push({ label: labels.noSuggestions, enabled: false });
    }
    template.push({ type: 'separator' });
    template.push({
      label: labels.learn,
      click: () => { try { wc.session.addWordToSpellCheckerDictionary(word); } catch { /* ignorar */ } },
    });
    template.push({ type: 'separator' });
    const flags = params.editFlags || {};
    template.push(
      { role: 'cut', enabled: flags.canCut !== false },
      { role: 'copy', enabled: flags.canCopy !== false },
      { role: 'paste', enabled: flags.canPaste !== false },
      { role: 'separator' },
      { role: 'selectAll' },
    );

    try {
      const owner = electron.BrowserWindow.fromWebContents(wc) || win;
      electron.Menu.buildFromTemplate(template).popup({ window: owner });
    } catch { /* ignorar */ }
  });
}

function registerRoutes(ctx, state) {
  const server = ctx && ctx.webServer;
  if (!server || typeof server.register !== 'function') return null;

  const disposers = [];

  const ping = () =>
    new Response(JSON.stringify({
      ok: true,
      electron: state.electron,
      words: state.words === 'ready' ? 'ready' : state.words,
      wordsBytes: state.wordsBytes || 0,
    }), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });

  const words = () => {
    if (!state.wordsBuffer) {
      return new Response('dicionario ainda nao pronto', { status: 503 });
    }
    return new Response(state.wordsBuffer, {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-encoding': 'gzip',
        'cache-control': 'public, max-age=86400',
      },
    });
  };

  const attempts = [
    { path: ROUTE_PING, exact: true, resource: ping },
    { path: ROUTE_PING, prefix: true, resource: ping },
    { path: '/dsh-spellcheck/report', exact: true, resource: (request) => {
      try {
        const url = new URL(request.url, 'http://127.0.0.1');
        const raw = url.searchParams.get('d');
        if (raw) state.report = JSON.parse(raw);
      } catch { /* relatorio invalido: ignora */ }
      return new Response('{"ok":true}', {
        status: 200, headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    } },
    { path: '/dsh-spellcheck/report/last', exact: true, resource: () => new Response(
      JSON.stringify(state.report || { report: 'nenhum' }, null, 2),
      { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } }) },
    { path: ROUTE_WORDS, exact: true, resource: words },
    { path: ROUTE_WORDS, prefix: true, resource: words },
  ];

  for (const route of attempts) {
    try {
      const dispose = server.register(route);
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch { /* formato nao aceito: tenta o proximo */ }
  }

  state.routes = disposers.length;
  return () => { for (const dispose of disposers) { try { dispose(); } catch { /* ignorar */ } } };
}

export function apply(ctx) {
  const state = { electron: false, words: 'loading', wordsBytes: 0, wordsBuffer: null, routes: 0 };

  // --- menu nativo, se este processo for o Electron ---
  const disposeMenu = (() => {
    const electron = tryLoadElectron();
    if (!electron) return null;
    state.electron = true;
    const labels = menuLabels(electron);
    const attachAll = () => {
      for (const win of electron.BrowserWindow.getAllWindows()) attachWindow(electron, win, labels);
    };
    const onCreated = (_event, win) => attachWindow(electron, win, labels);
    try {
      electron.app.on('browser-window-created', onCreated);
      if (electron.app.isReady()) attachAll();
      else electron.app.whenReady().then(attachAll, () => {});
    } catch { return null; }
    return () => { try { electron.app.off('browser-window-created', onCreated); } catch { /* ignorar */ } };
  })();

  // --- dicionario por HTTP, sempre ---
  const disposeRoutes = registerRoutes(ctx, state);

  ensureWordsFile()
    .then(async (file) => {
      const raw = await fs.readFile(file, 'utf8');
      state.wordsBuffer = await gzip(Buffer.from(raw, 'utf8'));
      state.wordsBytes = raw.length;
      state.words = 'ready';
      logBeacon({
        ok: true, electron: state.electron, routes: state.routes,
        words: 'ready', wordsBytes: raw.length, file,
        webServer: Boolean(ctx && ctx.webServer),
      });
    })
    .catch((error) => {
      state.words = 'error';
      logBeacon({
        ok: false, electron: state.electron, routes: state.routes,
        error: String(error && error.message),
        webServer: Boolean(ctx && ctx.webServer),
      });
    });

  return ctx.effect(() => () => {
    if (disposeMenu) disposeMenu();
    if (disposeRoutes) disposeRoutes();
  });
}
