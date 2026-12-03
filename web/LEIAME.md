# Site do Controle de Guinchos

Site estático (HTML + JS, sem etapa de build), ligado ao Supabase. Pode ser instalado como aplicativo
(Chrome/Edge: ícone "Instalar" na barra de endereço; celular: "Adicionar à tela inicial").

## Publicar
Endereço: https://guinchos-lovat.vercel.app

Hospedado na Vercel (projeto com Root Directory = `web`, sem build; cabeçalhos em `vercel.json`).

### Alternativa: Cloudflare Pages (grátis, uso comercial permitido)
1. dash.cloudflare.com → Workers & Pages → Create → Pages → Connect to Git → repositório GUICHOS.
2. Build command: vazio. Build output directory: `web`. Save and Deploy.
3. Cada `git push` na `main` publica sozinho.

## Rodar localmente
`cd web && python3 -m http.server 8765` e abra http://localhost:8765

## Arquivos
- `js/config.js` — endereço do Supabase e chave publicável (pública por natureza).
- `js/app.js` — telas: login, primeiro gestor, troca de senha, usuários; sessão expira após 3 h sem uso.
- `js/core.js` — regras de cálculo (as mesmas do app anterior).
- `sw.js` — guarda os arquivos do site para abrir sem internet (nunca guarda dados).
- `_headers` — cabeçalhos de segurança usados pela Cloudflare Pages.
