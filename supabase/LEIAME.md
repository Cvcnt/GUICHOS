# Supabase — banco do Controle de Guinchos

Projeto: `llpbtxqcgaoqyosgdrkj` (https://llpbtxqcgaoqyosgdrkj.supabase.co)

## O que tem aqui
- `migrations/` — estrutura do banco e regras de segurança (já aplicadas no projeto).
- `functions/admin-usuarios/` — função que cria e administra usuários (única que usa a chave de serviço).
- `tests/rodar.sh` — recria um Postgres local, aplica tudo e roda 45 verificações de segurança.
  Uso: `su postgres -c supabase/tests/rodar.sh` (precisa de Postgres 15+ local).

## Regras de segurança (conferidas no banco, não só na tela)
- Sem login, nada é lido nem gravado.
- Usuário novo só vê o próprio perfil até trocar a senha provisória.
- Usuário bloqueado perde o acesso na hora (e não consegue mais renovar a sessão).
- Atendente edita/exclui só o que ele criou; gestor edita todos.
- Ninguém apaga atendimento (só lixeira); histórico e auditoria não aceitam alteração nem exclusão.
- Campos de controle (quem criou, versão, nº de edições, revisão) são preenchidos pelo banco e não podem ser forjados.
- Só o gestor marca "revisado"; uma nova edição volta a deixar a demanda pendente de revisão.
- Login: usuário vira e-mail interno `usuario@usuarios.guinchos.example` (domínio reservado, nunca recebe e-mail).

## Configurações feitas no painel (não ficam em arquivo)
1. Edge Functions → Secrets: `CODIGO_INSTALACAO` (pedido uma única vez, para criar o primeiro gestor).
2. Authentication → Sign In / Providers: "Allow new users to sign up" desligado.
3. Authentication → Hooks: Password Verification → `public.hook_verificacao_senha` (5 erros = 15 min bloqueado).
