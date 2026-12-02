# Controle de Guinchos — app Windows (Electron)

Registro de atendimentos de guincho, substituindo a planilha `PREENCHER.xlsx`.
Começou como página única no claude.ai (`claude.use('db')`); agora é um **app de desktop Windows**
que funciona offline e guarda os dados num arquivo local ou numa **pasta compartilhada** (rede, OneDrive,
Google Drive), permitindo vários computadores ao mesmo tempo.

## Comandos

```bash
npm install
npm start            # abre o app (desenvolvimento)
npm test             # Vitest: regras de negócio + armazenamento
npm run dist:win     # instalador NSIS (precisa Windows ou Linux com Wine funcionando)
npm run dist:win:zip # pasta portátil .zip (funciona no Linux sem Wine; .exe fica com ícone padrão)
```

O workflow `.github/workflows/windows.yml` gera o instalador num runner `windows-latest`
(roda ao criar tag `v*` ou manualmente em Actions → "Instalador Windows").

Para testar com outra pasta de dados: `GUINCHOS_DATA_DIR=/tmp/x npm start` (só vale no primeiro uso,
depois a pasta fica salva no `config.json`).

## Estrutura

| Arquivo | Papel |
|---|---|
| `src/main.js` | Processo principal: janela, menu, IPC, diálogos de salvar/pasta, config local (`%APPDATA%/Controle de Guinchos/config.json` com `uid` e `dataDir`). Monta `hist`, `criadoEm`, etc. e higieniza os documentos antes de gravar. |
| `src/store-file.js` | Armazenamento em `atendimentos.json`: trava `.lock`, gravação atômica, relê o disco antes de cada alteração, backup diário (30 dias) em `backups/`, papéis conferidos aqui. Poll de 1,5 s detecta mudanças de outros computadores. |
| `src/preload.js` | Expõe `window.api` (contextIsolation + sandbox). |
| `src/renderer/core.js` | Regras puras (UMD; usado pela tela, pelo main e pelos testes): `parseBR`, cálculos, `pend`, `validate`, `alerts`, `diff`, filtros, relatório, export CSV, import CSV. |
| `src/renderer/app.js` | Interface. |
| `src/renderer/index.html`, `styles.css`, `fonts/`, `vendor/xlsx.full.min.js` | Tudo local, sem internet. CSP restrita (`script-src 'self'`). |
| `test/` | Vitest. |

## Modelo de dados (`atendimentos.json`)

```js
{ formato: 1,
  atendimentos: { <uuid>: { data, plantonista, placa, evento, associado, origem, destino, prestador, base, tipo,
                            kmTotal, valorKm, saida, bruto, kmIni, kmFim, litros, precoLitro,
                            conf: {guilherme, grupo, planilha, sga},
                            criadoEm, criadoPor, atualizadoEm, atualizadoPor, excluido, excluidoEm, excluidoPor,
                            hist: [{a, u, t, d}] /* últimos 40 */ } },
  membros: { <uid>: { nome, papel: 'leitor'|'colaborador'|'admin', desde } } }
```

- Campos de texto em MAIÚSCULAS; números `null` quando vazios; nunca negativos.
- Derivados nunca são gravados: `total = kmTotal × valorKm + saida`, `dist`, `media`, `l100`, `custo`, `isCol`, `pend`.
- Registros guardam só ids de usuário; nomes ficam em `membros` e são resolvidos na exibição.
- Edição concorrente: `save(id, doc, expectStamp)` compara `atualizadoEm` dentro da trava; se diferente, devolve `code: 'conflito'` com a versão atual e a tela pergunta (cancelar / carregar a dela / sobrescrever).
- `toggleConf` lê a versão atual dentro da trava e mescla `conf` campo a campo (no app original o `update({conf:{k:v}})` podia apagar as outras confirmações).

## Papéis

Cada instalação gera um `uid` aleatório. O primeiro computador a abrir uma pasta de dados vira **admin**;
os seguintes entram como **colaborador**. Admin muda papéis e nomes no menu **Usuários**; cada um pode mudar o próprio nome.
Leitor: só vê. Colaborador: cria/edita/lixeira/restaura/importa. Admin: + apagar definitivo.
**Limite:** quem tem acesso de escrita à pasta pode editar o JSON à mão — a proteção real é a permissão da pasta no Windows/rede.

## Regra de números (`parseBR`)

| Entrada | Resultado |
|---|---|
| `12,5` / `1.250,50` / `1250` | 12,5 / 1250,5 / 1250 |
| `1.250` | 1250 + aviso "confira" |
| `12.5` | 12,5 + aviso "confira" |
| `abc`, `1,2,3`, `-3`, `1.2345` | erro — bloqueia salvar |

Importação: CSV separado por `;` usa `parseBR`; separado por `,` usa ponto decimal (`parseDot`), para `250.000`
não virar duzentos e cinquenta mil. Duplicados (`data|placa|kmTotal|origem`, incluindo lixeira) são ignorados;
linhas com problema são listadas com número e motivo antes de gravar.

## Convenções

- Interface e mensagens em português do Brasil.
- Moeda com `toLocaleString('pt-BR', {style:'currency', currency:'BRL'})`.
- Todo dado vindo do arquivo passa por `esc()` antes de virar HTML.
- Nunca guardar nomes de pessoas nos atendimentos — só ids.

## Próximos passos possíveis

1. Testar a importação com um CSV real do Lovable e ajustar `MAP` em `core.js` se alguma coluna não casar.
2. Assinatura de código (certificado) para o Windows SmartScreen não avisar "editor desconhecido".
3. Atualização automática (`electron-updater` + GitHub Releases).
4. Se o número de computadores crescer ou precisar de acesso pela internet: trocar `store-file.js` por Supabase
   mantendo a mesma interface (`get/create/set/update/remove/snapshot` + `onChange`).
5. Envio automático para o grupo (WhatsApp Business API / Telegram) marcando `conf.grupo` só se der certo.
