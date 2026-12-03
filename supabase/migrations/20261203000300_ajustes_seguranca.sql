-- Ajustes apontados pelo verificador de segurança do Supabase.
alter function app.somente_inclusao() set search_path = '';
alter function app.maiusculas_nome() set search_path = '';
alter function app.dados_atendimento(public.atendimentos) set search_path = '';
alter function app.conf_atendimento(public.atendimentos) set search_path = '';
alter function app.diferencas(jsonb, jsonb) set search_path = '';
-- Função do próprio Supabase (liga RLS em tabelas novas); não deve ser chamada pela API.
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
comment on table public.tentativas_login is 'Uso interno do bloqueio de login (hook). Sem políticas de propósito: o app não lê nem grava.';
