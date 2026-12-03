-- Bloqueio após senhas erradas: 5 erros em 15 minutos bloqueiam o usuário por 15 minutos.
-- Funciona como "Password Verification Hook" do Supabase Auth
-- (Authentication → Hooks → Password verification → função public.hook_verificacao_senha).

create table public.tentativas_login (
  id         bigint generated always as identity primary key,
  usuario_id uuid not null,
  em         timestamptz not null default now(),
  valida     boolean not null
);
create index tentativas_login_idx on public.tentativas_login (usuario_id, em desc);
alter table public.tentativas_login enable row level security;  -- sem políticas: ninguém do app lê ou grava
revoke all on public.tentativas_login from anon, authenticated;

create function public.hook_verificacao_senha(event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (event ->> 'user_id')::uuid;
  valida boolean := coalesce((event ->> 'valid')::boolean, false);
  erros int;
begin
  select count(*) into erros from public.tentativas_login t
   where t.usuario_id = uid and not t.valida and t.em > now() - interval '15 minutes'
     and t.em > coalesce((select max(em) from public.tentativas_login s
                           where s.usuario_id = uid and s.valida), '-infinity');
  if erros >= 5 then
    insert into public.auditoria (usuario_id, acao, detalhe)
    select uid, 'login_bloqueado', jsonb_build_object('senha_correta', valida)
    where exists (select 1 from public.perfis where id = uid);
    return jsonb_build_object('decision', 'reject',
      'message', 'Muitas tentativas com senha errada. Aguarde 15 minutos ou peça ao gestor para redefinir a senha.',
      'should_logout_user', false);
  end if;

  insert into public.tentativas_login (usuario_id, valida) values (uid, valida);
  if not valida then
    insert into public.auditoria (usuario_id, acao)
    select uid, 'senha_errada' where exists (select 1 from public.perfis where id = uid);
  end if;
  if exists (select 1 from public.perfis where id = uid and not ativo) then
    return jsonb_build_object('decision', 'reject', 'message', 'Usuário bloqueado. Fale com o gestor.', 'should_logout_user', true);
  end if;
  return jsonb_build_object('decision', 'continue');
end $$;

revoke all on function public.hook_verificacao_senha(jsonb) from public, anon, authenticated;
grant execute on function public.hook_verificacao_senha(jsonb) to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
grant insert, select on public.tentativas_login to supabase_auth_admin;
