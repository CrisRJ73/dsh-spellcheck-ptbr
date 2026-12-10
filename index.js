// =====================================================================================
// dsh-spellcheck-ptbr — metade de HOST (roda no processo do Host do DSH, junto do app)
// =====================================================================================
//
// O que este arquivo faz: baixa (uma vez) a lista de frequência do português e a serve
// por HTTP para a metade de cliente, em /dsh-spellcheck/pt-br.txt.gz.
//
// POR QUE UM SERVIDOR DE DICIONÁRIO, E NÃO UM DICIONÁRIO EMBUTIDO
// ---------------------------------------------------------------
// A metade de cliente roda no navegador e não lê arquivos do disco. Duas saídas seriam
// possíveis: (a) embutir 650 KB de lista dentro do JavaScript — o bundle ficaria enorme e
// cada atualização exigiria republicar; (b) servir a lista por HTTP, com cache. Escolhemos
// (b): o cliente baixa uma vez, o navegador guarda por um dia, e trocar a fonte de palavras
// vira uma linha.
//
// POR QUE NÃO EXISTE MAIS MENU NATIVO AQUI
// ----------------------------------------
// A primeira versão tentava usar o menu nativo do Electron (`params.dictionarySuggestions`
// + `webContents.replaceMisspelling`), que é o caminho canônico no Desktop. Descobrimos,
// medindo, que o Host do DSH Desktop NÃO roda no processo principal do Electron: a rota de
// diagnóstico responde `electron:false`. Ou seja, `require('electron')` falha e aquele
// caminho é inalcançável por plugin. O código dele ficou aqui, atrás de uma checagem, para
// o dia em que o Host passar a viver no processo principal — mas quem faz o trabalho hoje é
// o menu próprio do cliente.
//
// REGRA DE OURO DESTE ARQUIVO: nada aqui pode derrubar o app. Toda falha (sem rede, sem
// serviço de webServer, sem Electron) vira ausência de recurso, nunca exceção que sobe.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip);

// Dependência de serviço declarada ao Cordis. Precisa ser LISTA: a forma
// `{ required: [...], optional: [...] }` é interpretada pelo Cordis como um mapa de nomes
// de serviço, e o plugin fica eternamente "pending (waiting for services: required, optional)".
// Sem `webServer` não há rota — e sem rota o cliente não recebe a lista.
export const inject = ['webServer'];

const WORDS_URL =
  'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/pt/pt_50k.txt';
const ROUTE_PING = '/dsh-spellcheck/ping';
const ROUTE_WORDS = '/dsh-spellcheck/pt-br.txt.gz';
// Dicionário pessoal: palavras que o usuário aceitou ("adicionar ao dicionário").
// Fica em arquivo, não no navegador, para sobreviver a limpeza de cache e valer em
// qualquer perfil. A lista de frequência continua sendo a base; esta é a camada por cima.
const ROUTE_LEARNED = '/dsh-spellcheck/aprendidas';
const ROUTE_LEARN = '/dsh-spellcheck/aprender';

function learnedPath() {
  return path.join(os.homedir(), '.dsh', 'spellcheck', 'aprendidas.txt');
}

// Aceita letras (com acento), apóstrofo e hífen; recusa o resto. Sem isso, uma chamada
// malformada gravaria lixo no dicionário pessoal e o erro ficaria invisível.
function normalizarPalavra(valor) {
  const palavra = String(valor || '').trim();
  if (palavra.length < 2 || palavra.length > 40) return null;
  if (!/^[\p{L}][\p{L}'’-]*$/u.test(palavra)) return null;
  return palavra;
}

function logBeacon(payload) {
  // Deixa rastro para diagnostico sem depender do log do app.
  const file = path.join(os.tmpdir(), 'dsh-spellcheck-host.json');
  fs.writeFile(file, JSON.stringify(payload, null, 2), 'utf8').catch(() => {});
}

// Resolve a lista de palavras, nesta ordem: variável de ambiente (útil para quem quer
// fixar uma versão ou trabalhar offline), cache local, download. O cache fica em
// ~/.dsh/spellcheck/pt-50k.txt, então o download acontece uma vez por máquina.
// O tamanho mínimo é uma trava simples contra arquivo truncado por download interrompido.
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

// Registra as rotas do dicionário e do diagnóstico.
//
// A API de rota do Host aceita `{ path, handler }` ou `{ path, resource }`; `resource`
// recebe um `Request` e devolve um `Response` (padrão Fetch). Tentamos `exact` e `prefix`
// para a mesma rota porque o formato exato varia entre versões — a segunda tentativa falha
// em silêncio se a primeira já registrou o caminho (rota duplicada lança).
//
// O dicionário vai comprimido em gzip (~200 KB em vez de 650 KB) com `content-encoding`,
// então o próprio navegador descomprime ao receber; o cliente vê texto puro.
function registerRoutes(ctx, state) {
  const server = ctx && ctx.webServer;
  if (!server || typeof server.register !== 'function') return null;

  const disposers = [];

  const json = (dados, status = 200) => new Response(JSON.stringify(dados), {
    status, headers: { 'content-type': 'application/json; charset=utf-8' },
  });

  // Grava a palavra no dicionário pessoal. Responde na hora e só depois toca o disco:
  // a interface não pode esperar I/O para aceitar a palavra, e um disco cheio não deve
  // transformar "adicionar" em erro visível.
  const aprender = (request, estado) => {
    let bruta = '';
    try {
      bruta = new URL(request.url, 'http://127.0.0.1').searchParams.get('w') || '';
    } catch { /* url estranha: cai no invalido */ }

    const palavra = normalizarPalavra(bruta);
    if (!palavra) return json({ ok: false, erro: 'palavra invalida' }, 400);

    const lista = estado.learned || [];
    const chave = palavra.toLowerCase();
    if (!lista.some((w) => w.toLowerCase() === chave)) {
      lista.push(palavra);
      estado.learned = lista;
      fs.mkdir(path.dirname(learnedPath()), { recursive: true })
        .then(() => fs.appendFile(learnedPath(), palavra + '\n', 'utf8'))
        .catch(() => {});
    }
    return json({ ok: true, total: lista.length });
  };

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
    { path: ROUTE_LEARNED, exact: true, resource: () => json({ words: state.learned || [] }) },
    { path: ROUTE_LEARN, exact: true, resource: (request) => aprender(request, state) },
    { path: ROUTE_LEARN, prefix: true, resource: (request) => aprender(request, state) },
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

// Ativação: registra o menu nativo (quando possível) e as rotas HTTP (sempre), depois
// dispara a preparação da lista em segundo plano. A ativação NÃO espera o download: se a
// rede demorar, o app abre normalmente e o cliente simplesmente ainda não tem dicionário —
// nesse intervalo ele não intercepta nada e a interface se comporta como antes do plugin.
export function apply(ctx) {
  const state = {
    electron: false, words: 'loading', wordsBytes: 0, wordsBuffer: null, routes: 0,
    learned: [],
  };

  // Carrega o dicionário pessoal em memoria (uma vez). Se o arquivo nao existir, comeca vazio.
  fs.readFile(learnedPath(), 'utf8')
    .then((texto) => {
      state.learned = texto.split('\n').map((linha) => linha.trim()).filter(Boolean);
    })
    .catch(() => { /* primeira execucao: sem arquivo */ });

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
