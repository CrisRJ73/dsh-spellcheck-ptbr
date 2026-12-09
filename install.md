# Instalação

Este plugin é um **bundle** do DeepSeek Harness: um pacote que declara
`dsh.bundle.patch` no `package.json` e insere uma linha no Loader do perfil.

## Requisitos

- DeepSeek Harness 0.2.2 ou mais novo, perfil `desktop` ou `web`;
- acesso à rede **uma vez** (o Host baixa a lista de palavras e guarda em
  `~/.dsh/spellcheck/pt-50k.txt`);
- nenhum dicionário do sistema é necessário. O plugin não usa o corretor do Chromium.

## Instalar pelo painel

1. Copie esta pasta para um lugar estável (não apague depois — a instalação usa link para
   o diretório, não cópia).
2. Abra **Plug-ins** no DSH → **Adicionar plugin** → aponte para a pasta.
3. **Feche e abra o app.** A metade de Host só carrega na inicialização; recarregar a
   página não basta.

## Instalar pela CLI / agente

```powershell
# o caminho precisa ser absoluto
dsh plugin install D:\caminho\para\dsh-spellcheck-ptbr
```

Se estiver instalando por um agente com a ferramenta `plugin_manager`:

```
plugin_manager { action: "install_bundle", target: "D:\\caminho\\para\\dsh-spellcheck-ptbr" }
```

Ao trocar de versão, o instalador exige remover antes:

```
plugin_manager { action: "remove_bundle", target: "dsh-spellcheck-ptbr" }
plugin_manager { action: "install_bundle", target: "..." }
```

## Verificar que está no ar

Com o app aberto:

```powershell
Invoke-WebRequest http://127.0.0.1:<porta>/dsh-spellcheck/ping -UseBasicParsing
# esperado: {"ok":true,"electron":false,"words":"ready","wordsBytes":643531}
```

A porta é a do GUI do DSH (a mesma que aparece ao abrir `dsh web`). `words:"ready"` significa
que a lista carregou; `"loading"` que ainda está baixando; `"error"` que o download falhou.

Depois, no compositor: digite `voce` e clique com o botão direito — deve aparecer `você`.

## Desinstalar

**Plug-ins** → desligar ou remover o bundle. O efeito é imediato: a camada de sublinhado, o
menu e os listeners são desfeitos pela função de limpeza do plugin.

## Problemas conhecidos

| Sintoma | Causa | Solução |
|---|---|---|
| Duas caixas de sugestão | previsão de texto do Windows, não é o plugin | Configurações → Hora e idioma → Digitação → desligar "Mostrar sugestões de texto ao digitar em teclado físico" |
| Nada é sublinhado | lista não chegou ao renderer | conferir `/dsh-spellcheck/ping`; recarregar a página |
| Tudo sublinhado | lista truncada | apagar `~/.dsh/spellcheck/pt-50k.txt` e reiniciar |
| Menu não abre | clique fora do nó de texto (ex.: sobre espaço vazio) | clicar sobre a palavra |
| `pending (waiting for services: required, optional)` | `inject` escrito como objeto | usar `export const inject = ['webServer']` |

## Desenvolvimento

O bundle é JavaScript puro, sem build:

- `client.js` — metade de navegador, carregada pelo `__ModuleLoader__`;
- `index.js` — metade de Host, ESM, roda no processo do Host;
- alterações em `index.js` exigem reiniciar o app; alterações em `client.js` aparecem ao
  recarregar a página.

Não há dependências npm. `node --check` nos dois arquivos é a verificação de sintaxe.
