-- =====================================================================
-- Controle de Guinchos — estrutura do banco e regras de segurança
-- Regras principais:
--   * Só usuários ativos e com senha já trocada leem ou gravam qualquer coisa.
--   * Atendente edita só os atendimentos que ele criou; gestor edita todos.
--   * Nada é apagado: atendimentos vão para a lixeira; histórico e auditoria
--     não aceitam alteração nem exclusão (nem pelo gestor).
-- =====================================================================

create schema if not exists app;
revoke all on schema app from public, anon, authenticated;
grant usage on schema app to authenticated;

-- ---------------------------------------------------------------------
-- Perfis (um por usuário do Supabase Auth)
-- ---------------------------------------------------------------------
create table public.perfis (
  id            uuid primary key references auth.users(id) on delete restrict,
  usuario       text not null unique check (usuario ~ '^[a-z0-9][a-z0-9._-]{2,29}$'),
  nome          text not null check (char_length(btrim(nome)) between 2 and 60),
  papel         text not null default 'atendente' check (papel in ('atendente', 'gestor')),
  ativo         boolean not null default true,
  trocar_senha  boolean not null default true,
  criado_em     timestamptz not null default now(),
  criado_por    uuid references public.perfis(id),
  ultimo_acesso timestamptz
);
-- Só pode existir um perfil sem criador: o primeiro gestor, criado na instalação.
create unique index um_gestor_inicial on public.perfis ((true)) where criado_por is null;
comment on table public.perfis is 'Usuários do sistema. Criados e alterados só pela função admin-usuarios.';

-- Funções auxiliares usadas nas regras (security definer: leem perfis sem passar pelas próprias regras)
create function app.sou_ativo() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis p where p.id = auth.uid() and p.ativo and not p.trocar_senha)
$$;
create function app.sou_gestor() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis p where p.id = auth.uid() and p.ativo and not p.trocar_senha and p.papel = 'gestor')
$$;
revoke all on function app.sou_ativo(), app.sou_gestor() from public, anon;
grant execute on function app.sou_ativo(), app.sou_gestor() to authenticated;

-- Bloqueia UPDATE/DELETE em tabelas que só podem crescer
create function app.somente_inclusao() returns trigger
language plpgsql as $$
begin
  raise exception 'Registros de % não podem ser alterados nem apagados.', tg_table_name
    using errcode = '42501';
end $$;

-- Ao trocar a senha (pelo próprio usuário) libera o acesso
create function app.senha_alterada() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update public.perfis set trocar_senha = false where id = new.id;
  end if;
  return new;
end $$;
create trigger perfis_senha_alterada after update of encrypted_password on auth.users
  for each row execute function app.senha_alterada();

-- ---------------------------------------------------------------------
-- Guinchos e motoristas (fila)
-- ---------------------------------------------------------------------
create table public.guinchos (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null unique check (char_length(btrim(nome)) between 2 and 60),
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);
create table public.motoristas (
  id         uuid primary key default gen_random_uuid(),
  guincho_id uuid not null references public.guinchos(id),
  nome       text not null check (char_length(btrim(nome)) between 2 and 60),
  ordem      integer not null default 0,
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);
create index motoristas_guincho_idx on public.motoristas (guincho_id, ordem);

create function app.maiusculas_nome() returns trigger language plpgsql as $$
begin new.nome := upper(btrim(new.nome)); return new; end $$;
create trigger guinchos_maiusculas before insert or update on public.guinchos for each row execute function app.maiusculas_nome();
create trigger motoristas_maiusculas before insert or update on public.motoristas for each row execute function app.maiusculas_nome();

-- ---------------------------------------------------------------------
-- Atendimentos
-- ---------------------------------------------------------------------
create table public.atendimentos (
  id               uuid primary key default gen_random_uuid(),  -- o app gera o id (permite reenvio seguro quando volta a internet)
  data             date not null,
  plantonista      text not null default '',
  placa            text not null check (char_length(btrim(placa)) between 1 and 20),
  evento           text not null default '',
  associado        text not null default '',
  origem           text not null default '',
  destino          text not null default '',
  prestador        text not null default '',
  base             text not null default '',
  tipo             text not null default '' check (tipo in ('', 'CARRO', 'MOTO', 'UTILITÁRIO')),
  km_total         numeric(12,3) check (km_total >= 0),
  valor_km         numeric(12,2) check (valor_km >= 0),
  saida            numeric(12,2) check (saida >= 0),
  bruto            numeric(12,2) check (bruto >= 0),
  km_ini           numeric(12,1) check (km_ini >= 0),
  km_fim           numeric(12,1) check (km_fim >= 0),
  litros           numeric(10,3) check (litros > 0),
  preco_litro      numeric(10,3) check (preco_litro >= 0),
  conf_guilherme   boolean not null default false,
  conf_grupo       boolean not null default false,
  conf_planilha    boolean not null default false,
  conf_sga         boolean not null default false,
  guincho_id       uuid references public.guinchos(id),
  motorista_id     uuid references public.motoristas(id),
  motorista_sugerido_id uuid references public.motoristas(id),
  motivo_troca     text not null default '',
  criado_por       uuid not null default auth.uid() references public.perfis(id),
  criado_em        timestamptz not null default now(),
  criado_offline_em timestamptz,                 -- quando foi registrado sem internet, hora do aparelho
  atualizado_por   uuid references public.perfis(id),
  atualizado_em    timestamptz not null default now(),
  versao           integer not null default 1,   -- controle de edição simultânea
  edicoes          integer not null default 0,   -- quantas vezes os dados foram editados
  revisado_edicoes integer,                      -- até qual edição o gestor revisou
  revisado_por     uuid references public.perfis(id),
  revisado_em      timestamptz,
  excluido         boolean not null default false,
  excluido_por     uuid references public.perfis(id),
  excluido_em      timestamptz,
  constraint km_fim_maior check (km_fim is null or km_ini is null or km_fim >= km_ini),
  constraint motorista_requer_guincho check (motorista_id is null or guincho_id is not null)
);
create index atendimentos_data_idx on public.atendimentos (data desc, criado_em desc);
create index atendimentos_criado_por_idx on public.atendimentos (criado_por, criado_em);
create index atendimentos_fila_idx on public.atendimentos (guincho_id, criado_em desc) where motorista_id is not null and not excluido;

-- Campos que, se mudarem, contam como "demanda editada"
create function app.dados_atendimento(a public.atendimentos) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'data', a.data, 'plantonista', a.plantonista, 'placa', a.placa, 'evento', a.evento, 'associado', a.associado,
    'origem', a.origem, 'destino', a.destino, 'prestador', a.prestador, 'base', a.base, 'tipo', a.tipo,
    'km_total', a.km_total, 'valor_km', a.valor_km, 'saida', a.saida, 'bruto', a.bruto,
    'km_ini', a.km_ini, 'km_fim', a.km_fim, 'litros', a.litros, 'preco_litro', a.preco_litro,
    'guincho_id', a.guincho_id, 'motorista_id', a.motorista_id, 'motivo_troca', a.motivo_troca)
$$;
create function app.conf_atendimento(a public.atendimentos) returns jsonb
language sql immutable as $$
  select jsonb_build_object('conf_guilherme', a.conf_guilherme, 'conf_grupo', a.conf_grupo,
                            'conf_planilha', a.conf_planilha, 'conf_sga', a.conf_sga)
$$;
create function app.diferencas(antes jsonb, depois jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('de', antes -> k, 'para', depois -> k)), '{}'::jsonb)
  from jsonb_object_keys(depois) k
  where (antes -> k) is distinct from (depois -> k)
$$;

create function app.atendimento_antes_gravar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  gestor boolean := app.sou_gestor();
begin
  -- normalização de texto
  new.plantonista := upper(btrim(new.plantonista)); new.placa := upper(btrim(new.placa));
  new.evento := upper(btrim(new.evento)); new.associado := upper(btrim(new.associado));
  new.origem := upper(btrim(new.origem)); new.destino := upper(btrim(new.destino));
  new.prestador := upper(btrim(new.prestador)); new.base := upper(btrim(new.base));
  new.motivo_troca := btrim(new.motivo_troca);

  if new.motorista_id is not null and not exists (
       select 1 from public.motoristas m where m.id = new.motorista_id and m.guincho_id = new.guincho_id) then
    raise exception 'O motorista escolhido não pertence a esse guincho.' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    new.criado_por := coalesce(auth.uid(), new.criado_por);
    new.criado_em := now();
    if new.criado_offline_em is not null and (new.criado_offline_em > now() + interval '5 minutes'
                                              or new.criado_offline_em < now() - interval '30 days') then
      new.criado_offline_em := null;  -- hora do aparelho absurda: ignora
    end if;
    new.atualizado_por := new.criado_por; new.atualizado_em := now();
    new.versao := 1; new.edicoes := 0;
    new.revisado_edicoes := null; new.revisado_por := null; new.revisado_em := null;
    new.excluido := false; new.excluido_por := null; new.excluido_em := null;
    return new;
  end if;

  -- UPDATE: campos de controle não podem ser forjados pelo app
  new.id := old.id; new.criado_por := old.criado_por; new.criado_em := old.criado_em;
  new.criado_offline_em := old.criado_offline_em;
  new.atualizado_por := coalesce(auth.uid(), old.atualizado_por);
  new.atualizado_em := now();
  new.versao := old.versao + 1;
  new.edicoes := old.edicoes + case when app.dados_atendimento(new) is distinct from app.dados_atendimento(old) then 1 else 0 end;

  if gestor and new.revisado_em is distinct from old.revisado_em and new.revisado_em is not null then
    new.revisado_edicoes := new.edicoes; new.revisado_por := auth.uid(); new.revisado_em := now();
  else
    new.revisado_edicoes := old.revisado_edicoes; new.revisado_por := old.revisado_por; new.revisado_em := old.revisado_em;
  end if;

  if new.excluido and not old.excluido then
    new.excluido_por := auth.uid(); new.excluido_em := now();
  elsif not new.excluido then
    new.excluido_por := null; new.excluido_em := null;
  else
    new.excluido_por := old.excluido_por; new.excluido_em := old.excluido_em;
  end if;
  return new;
end $$;
create trigger atendimentos_antes_gravar before insert or update on public.atendimentos
  for each row execute function app.atendimento_antes_gravar();
create trigger atendimentos_sem_delete before delete or truncate on public.atendimentos
  for each statement execute function app.somente_inclusao();

-- ---------------------------------------------------------------------
-- Histórico de cada atendimento (só cresce)
-- ---------------------------------------------------------------------
create table public.atendimento_historico (
  id             bigint generated always as identity primary key,
  atendimento_id uuid not null references public.atendimentos(id),
  acao           text not null check (acao in ('criou','editou','confirmou','excluiu','restaurou','revisou')),
  usuario_id     uuid references public.perfis(id),
  em             timestamptz not null default now(),
  mudancas       jsonb not null default '{}'::jsonb,  -- {campo: {de, para}}
  antes          jsonb                                -- cópia completa antes de uma edição
);
create index atendimento_historico_idx on public.atendimento_historico (atendimento_id, em);
create trigger atendimento_historico_imutavel before update or delete or truncate on public.atendimento_historico
  for each statement execute function app.somente_inclusao();

create function app.atendimento_registrar_historico() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  dados jsonb; confs jsonb; acao text;
begin
  if tg_op = 'INSERT' then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id, mudancas)
    values (new.id, 'criou', new.criado_por, '{}'::jsonb);
    return null;
  end if;
  dados := app.diferencas(app.dados_atendimento(old), app.dados_atendimento(new));
  confs := app.diferencas(app.conf_atendimento(old), app.conf_atendimento(new));
  if new.excluido and not old.excluido then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id) values (new.id, 'excluiu', new.atualizado_por);
  elsif old.excluido and not new.excluido then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id) values (new.id, 'restaurou', new.atualizado_por);
  end if;
  if dados <> '{}'::jsonb then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id, mudancas, antes)
    values (new.id, 'editou', new.atualizado_por, dados, to_jsonb(old));
  end if;
  if confs <> '{}'::jsonb then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id, mudancas)
    values (new.id, 'confirmou', new.atualizado_por, confs);
  end if;
  if new.revisado_em is distinct from old.revisado_em then
    insert into public.atendimento_historico (atendimento_id, acao, usuario_id, mudancas)
    values (new.id, 'revisou', new.revisado_por, jsonb_build_object('edicoes', new.edicoes));
  end if;
  return null;
end $$;
create trigger atendimentos_historico after insert or update on public.atendimentos
  for each row execute function app.atendimento_registrar_historico();

-- ---------------------------------------------------------------------
-- Acessos por dia (dias trabalhados) e auditoria geral
-- ---------------------------------------------------------------------
create table public.acessos (
  usuario_id uuid not null references public.perfis(id),
  dia        date not null,
  primeiro_em timestamptz not null default now(),
  ultimo_em   timestamptz not null default now(),
  primary key (usuario_id, dia)
);

create table public.auditoria (
  id         bigint generated always as identity primary key,
  em         timestamptz not null default now(),
  usuario_id uuid references public.perfis(id),
  acao       text not null,
  alvo_id    uuid,
  detalhe    jsonb not null default '{}'::jsonb
);
create index auditoria_em_idx on public.auditoria (em desc);
create trigger auditoria_imutavel before update or delete or truncate on public.auditoria
  for each statement execute function app.somente_inclusao();

-- Chamada pelo app ao entrar e periodicamente enquanto está em uso
create function public.registrar_acesso() returns void
language plpgsql security definer set search_path = '' as $$
declare
  hoje date := (now() at time zone 'America/Bahia')::date;
  novo boolean;
begin
  if not exists (select 1 from public.perfis where id = auth.uid() and ativo) then
    raise exception 'Usuário inativo.' using errcode = '42501';
  end if;
  insert into public.acessos (usuario_id, dia) values (auth.uid(), hoje)
  on conflict (usuario_id, dia) do update set ultimo_em = now()
  returning (xmax = 0) into novo;
  update public.perfis set ultimo_acesso = now() where id = auth.uid();
  if novo then
    insert into public.auditoria (usuario_id, acao) values (auth.uid(), 'primeiro_acesso_do_dia');
  end if;
end $$;

-- Eventos que o próprio app pode registrar (lista fechada)
create function public.registrar_evento(acao text, detalhe jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.sou_ativo() and acao <> 'entrou' then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if acao not in ('entrou', 'saiu', 'sessao_expirada', 'exportou', 'backup_baixado', 'importou') then
    raise exception 'Evento inválido.' using errcode = '22023';
  end if;
  if auth.uid() is null then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  insert into public.auditoria (usuario_id, acao, detalhe)
  values (auth.uid(), acao, coalesce(detalhe, '{}'::jsonb) - 'senha' - 'password');
end $$;

-- ---------------------------------------------------------------------
-- Configurações gerais
-- ---------------------------------------------------------------------
create table public.config (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid references public.perfis(id)
);
insert into public.config (chave, valor) values
  ('valor_km_padrao', '4'), ('saida_padrao', '250'), ('sessao_inatividade_horas', '3');

-- ---------------------------------------------------------------------
-- Fila de motoristas: próximo de cada guincho
-- ---------------------------------------------------------------------
create view public.fila_proximos with (security_invoker = true) as
select g.id as guincho_id, g.nome as guincho,
       ult.motorista_id as ultimo_motorista_id, um.nome as ultimo_motorista, ult.criado_em as ultimo_em,
       prox.id as proximo_motorista_id, prox.nome as proximo_motorista
from public.guinchos g
left join lateral (
  select a.motorista_id, a.criado_em from public.atendimentos a
  where a.guincho_id = g.id and a.motorista_id is not null and not a.excluido
  order by a.criado_em desc limit 1) ult on true
left join public.motoristas um on um.id = ult.motorista_id
left join lateral (
  select m.id, m.nome from public.motoristas m
  where m.guincho_id = g.id and m.ativo
  order by (um.id is not null and (m.ordem, m.id) <= (um.ordem, um.id)), m.ordem, m.id
  limit 1) prox on true
where g.ativo;

-- Dias trabalhados: acessos + atendimentos registrados no dia
create view public.dias_trabalhados with (security_invoker = true) as
select ac.usuario_id, p.nome, p.usuario, ac.dia, ac.primeiro_em, ac.ultimo_em,
       (select count(*) from public.atendimentos a
         where a.criado_por = ac.usuario_id
           and (a.criado_em at time zone 'America/Bahia')::date = ac.dia) as atendimentos
from public.acessos ac join public.perfis p on p.id = ac.usuario_id;

-- =====================================================================
-- Permissões (grants) e regras por linha (RLS)
-- =====================================================================
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon, public;

revoke all on public.perfis, public.guinchos, public.motoristas, public.atendimentos,
              public.atendimento_historico, public.acessos, public.auditoria, public.config from authenticated;
grant select on public.perfis to authenticated;
grant select, insert, update on public.guinchos, public.motoristas to authenticated;
grant select, insert, update on public.atendimentos to authenticated;
grant select on public.atendimento_historico, public.acessos, public.auditoria to authenticated;
grant select, update on public.config to authenticated;
grant select on public.fila_proximos, public.dias_trabalhados to authenticated;
grant execute on function public.registrar_acesso(), public.registrar_evento(text, jsonb) to authenticated;

alter table public.perfis enable row level security;
alter table public.guinchos enable row level security;
alter table public.motoristas enable row level security;
alter table public.atendimentos enable row level security;
alter table public.atendimento_historico enable row level security;
alter table public.acessos enable row level security;
alter table public.auditoria enable row level security;
alter table public.config enable row level security;

create policy perfis_ler on public.perfis for select to authenticated
  using (id = (select auth.uid()) or (select app.sou_ativo()));

create policy guinchos_ler on public.guinchos for select to authenticated using ((select app.sou_ativo()));
create policy guinchos_incluir on public.guinchos for insert to authenticated with check ((select app.sou_gestor()));
create policy guinchos_alterar on public.guinchos for update to authenticated using ((select app.sou_gestor())) with check ((select app.sou_gestor()));
create policy motoristas_ler on public.motoristas for select to authenticated using ((select app.sou_ativo()));
create policy motoristas_incluir on public.motoristas for insert to authenticated with check ((select app.sou_gestor()));
create policy motoristas_alterar on public.motoristas for update to authenticated using ((select app.sou_gestor())) with check ((select app.sou_gestor()));

create policy atendimentos_ler on public.atendimentos for select to authenticated using ((select app.sou_ativo()));
create policy atendimentos_incluir on public.atendimentos for insert to authenticated
  with check ((select app.sou_ativo()) and criado_por = (select auth.uid()));
create policy atendimentos_alterar on public.atendimentos for update to authenticated
  using ((select app.sou_ativo()) and (criado_por = (select auth.uid()) or (select app.sou_gestor())))
  with check ((select app.sou_ativo()) and (criado_por = (select auth.uid()) or (select app.sou_gestor())));

create policy historico_ler on public.atendimento_historico for select to authenticated using ((select app.sou_ativo()));
create policy acessos_ler on public.acessos for select to authenticated
  using ((select app.sou_gestor()) or (usuario_id = (select auth.uid()) and (select app.sou_ativo())));
create policy auditoria_ler on public.auditoria for select to authenticated using ((select app.sou_gestor()));
create policy config_ler on public.config for select to authenticated using ((select app.sou_ativo()));
create policy config_alterar on public.config for update to authenticated using ((select app.sou_gestor())) with check ((select app.sou_gestor()));

-- Atualização ao vivo
alter publication supabase_realtime add table public.atendimentos, public.motoristas, public.guinchos;
