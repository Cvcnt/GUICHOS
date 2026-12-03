-- Testes das regras de segurança. Rodar num banco com stub_supabase.sql + migrações.
\set ON_ERROR_STOP 1
-- usuários: G = gestor, A = atendente Ana, B = atendente Bia, N = novo (ainda não trocou senha), X = bloqueado
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a','ana@x'),('00000000-0000-0000-0000-00000000000b','bia@x'),
 ('00000000-0000-0000-0000-00000000000c','gestor@x'),('00000000-0000-0000-0000-00000000000d','novo@x'),
 ('00000000-0000-0000-0000-00000000000e','bloq@x');
insert into public.perfis (id, usuario, nome, papel, trocar_senha, ativo) values
 ('00000000-0000-0000-0000-00000000000c','gestor','GESTOR','gestor',false,true);
insert into public.perfis (id, usuario, nome, papel, trocar_senha, ativo, criado_por) select v.column1::uuid, v.column2, v.column3, v.column4, v.column5, v.column6, '00000000-0000-0000-0000-00000000000c'::uuid from (values
 ('00000000-0000-0000-0000-00000000000a','ana','ANA','atendente',false,true),
 ('00000000-0000-0000-0000-00000000000b','bia','BIA','atendente',false,true),
 ('00000000-0000-0000-0000-00000000000d','novo','NOVO','atendente',true,true),
 ('00000000-0000-0000-0000-00000000000e','bloq','BLOQ','atendente',false,false)) v;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000f','intruso@x');

create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
end $$;
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not c then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create or replace function pg_temp.falha(sql text, msg text) returns void language plpgsql as $$
declare n int;
begin
  begin execute sql; get diagnostics n = row_count;
  exception when others then raise notice 'ok: % (recusado: %)', msg, sqlerrm; return; end;
  if n = 0 then raise notice 'ok: % (0 linhas)', msg; return; end if;
  raise exception 'FALHOU: % — deveria ter sido recusado', msg;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
select pg_temp.falha($$insert into public.perfis (id, usuario, nome, papel, trocar_senha) values ('00000000-0000-0000-0000-00000000000f','intruso','INTRUSO','gestor',false)$$, 'só pode existir um gestor inicial (sem criador)');

-- ===== como gestor: cadastra guincho e motoristas
select pg_temp.como('00000000-0000-0000-0000-00000000000c');
set role authenticated;
insert into public.guinchos (id, nome) values ('10000000-0000-0000-0000-000000000001','alagoinhas');
insert into public.motoristas (id, guincho_id, nome, ordem) values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','pedro',1),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','antônio',2),
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','thiago',3);
select pg_temp.ok((select proximo_motorista from public.fila_proximos) = 'PEDRO', 'fila começa pelo primeiro (PEDRO)');
reset role;

-- ===== Ana registra (com motorista Antônio)
select pg_temp.como('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.falha($$insert into public.guinchos (nome) values ('outro')$$, 'atendente não cadastra guincho');
insert into public.atendimentos (id, data, placa, evento, km_total, valor_km, saida, guincho_id, motorista_id, criado_por, versao, edicoes)
values ('30000000-0000-0000-0000-000000000001','2026-12-04','abc1d23','pane',10,4,250,
        '10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-00000000000b', 99, 99);  -- tenta forjar criado_por/versão
select pg_temp.ok((select criado_por from public.atendimentos where id='30000000-0000-0000-0000-000000000001')='00000000-0000-0000-0000-00000000000a', 'criado_por não pode ser forjado');
select pg_temp.ok((select versao=1 and edicoes=0 and placa='ABC1D23' from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'versão/edições iniciais e placa em maiúsculas');
select pg_temp.ok((select proximo_motorista from public.fila_proximos) = 'THIAGO', 'depois de ANTÔNIO vem THIAGO');
-- confirmação não conta como edição
update public.atendimentos set conf_grupo = true where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select edicoes=0 and versao=2 from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'confirmação não marca como editada');
update public.atendimentos set valor_km = 40 where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select edicoes=1 from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'edição de valor marca como editada');
update public.atendimentos set revisado_em = now() where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select revisado_em is null and edicoes=1 from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'atendente não consegue marcar revisado');
select pg_temp.falha($$delete from public.atendimentos$$, 'ninguém apaga atendimento');
select pg_temp.falha($$update public.atendimento_historico set acao='criou'$$, 'histórico não pode ser alterado');
select pg_temp.falha($$delete from public.atendimento_historico$$, 'histórico não pode ser apagado');
select pg_temp.falha($$insert into public.atendimento_historico (atendimento_id, acao) values ('30000000-0000-0000-0000-000000000001','criou')$$, 'histórico não aceita inclusão manual');
select pg_temp.falha($$select * from public.auditoria$$, 'atendente não lê auditoria') where exists (select 1 from public.auditoria);
select pg_temp.ok((select count(*) from public.auditoria)=0, 'atendente vê 0 linhas de auditoria');
select pg_temp.falha($$update public.perfis set papel='gestor' where id='00000000-0000-0000-0000-00000000000a'$$, 'atendente não se promove');
select pg_temp.falha($$update public.config set valor='10' where chave='valor_km_padrao'$$, 'atendente não muda configuração');
select public.registrar_acesso(); select public.registrar_acesso();
select pg_temp.ok((select count(*) from public.acessos)=1, 'um registro de acesso por dia');
select pg_temp.falha($$select public.registrar_evento('apagou_tudo')$$, 'evento fora da lista é recusado');
reset role;

-- ===== Bia não edita o de Ana
select pg_temp.como('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select pg_temp.ok((select count(*) from public.atendimentos)=1, 'Bia vê atendimentos de todos');
select pg_temp.falha($$update public.atendimentos set placa='XXX' where id='30000000-0000-0000-0000-000000000001'$$, 'Bia não edita atendimento da Ana');
select pg_temp.falha($$update public.atendimentos set excluido=true where id='30000000-0000-0000-0000-000000000001'$$, 'Bia não exclui atendimento da Ana');
select pg_temp.falha($$select public.registrar_evento('exportou') from public.acessos where false; update public.acessos set dia=dia$$, 'acessos não podem ser alterados');
select pg_temp.ok((select count(*) from public.acessos)=0, 'Bia não vê acessos da Ana');
reset role;

-- ===== Novo usuário (ainda não trocou a senha) e bloqueado não veem nada
select pg_temp.como('00000000-0000-0000-0000-00000000000d');
set role authenticated;
select pg_temp.ok((select count(*) from public.atendimentos)=0, 'quem não trocou a senha não vê atendimentos');
select pg_temp.ok((select count(*) from public.perfis)=1, 'quem não trocou a senha só vê o próprio perfil');
select pg_temp.falha($$insert into public.atendimentos (data, placa) values ('2026-12-04','X')$$, 'quem não trocou a senha não registra');
reset role;
update auth.users set encrypted_password = 'novo-hash' where id = '00000000-0000-0000-0000-00000000000d';
select pg_temp.ok((select not trocar_senha from public.perfis where id='00000000-0000-0000-0000-00000000000d'), 'trocar a senha libera o acesso');
select pg_temp.como('00000000-0000-0000-0000-00000000000e');
set role authenticated;
select pg_temp.ok((select count(*) from public.atendimentos)=0, 'bloqueado não vê atendimentos');
select pg_temp.falha($$insert into public.atendimentos (data, placa) values ('2026-12-04','X')$$, 'bloqueado não registra');
reset role;

-- ===== anon não acessa nada
set role anon;
select pg_temp.falha($$select * from public.atendimentos$$, 'anônimo não lê atendimentos');
select pg_temp.falha($$select public.registrar_acesso()$$, 'anônimo não registra acesso');
reset role;

-- ===== Gestor edita, revisa e exclui; ninguém apaga
select pg_temp.como('00000000-0000-0000-0000-00000000000c');
set role authenticated;
update public.atendimentos set revisado_em = now() where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select revisado_edicoes=1 and revisado_por='00000000-0000-0000-0000-00000000000c' from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'gestor marca revisado');
update public.atendimentos set bruto = 500 where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select edicoes=2 and revisado_edicoes=1 from public.atendimentos where id='30000000-0000-0000-0000-000000000001'), 'nova edição volta a ficar pendente de revisão');
update public.atendimentos set excluido = true where id='30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select proximo_motorista from public.fila_proximos) = 'PEDRO', 'atendimento na lixeira não conta na fila');
select pg_temp.falha($$delete from public.atendimentos$$, 'nem o gestor apaga atendimento');
select pg_temp.falha($$delete from public.auditoria$$, 'nem o gestor apaga auditoria');
select pg_temp.ok((select string_agg(acao, ',' order by id) from public.atendimento_historico) = 'criou,confirmou,editou,revisou,editou,excluiu', 'histórico completo: ' || (select string_agg(acao, ',' order by id) from public.atendimento_historico));
select pg_temp.ok((select (mudancas->'valor_km'->>'para')::numeric = 40 and antes is not null from public.atendimento_historico where acao='editou' order by id limit 1), 'histórico guarda de/para e versão anterior');
select pg_temp.ok((select count(*) from public.auditoria) >= 1, 'gestor lê auditoria');
select pg_temp.ok((select count(*) from public.dias_trabalhados where usuario='ana' and atendimentos=1)=1, 'dias trabalhados: Ana, 1 atendimento');
-- motorista de outro guincho é recusado
insert into public.guinchos (id, nome) values ('10000000-0000-0000-0000-000000000002','catu');
select pg_temp.falha($$insert into public.atendimentos (data, placa, guincho_id, motorista_id) values ('2026-12-04','Y','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001')$$, 'motorista de outro guincho é recusado');
reset role;

-- ===== bloqueio de senha (hook)
select pg_temp.ok((select public.hook_verificacao_senha('{"user_id":"00000000-0000-0000-0000-00000000000a","valid":false}')->>'decision')='continue', 'senha errada 1 continua') ;
select public.hook_verificacao_senha('{"user_id":"00000000-0000-0000-0000-00000000000a","valid":false}') from generate_series(1,4);
select pg_temp.ok((select public.hook_verificacao_senha('{"user_id":"00000000-0000-0000-0000-00000000000a","valid":true}')->>'decision')='reject', 'após 5 erros, até a senha certa é recusada por 15 min');
select pg_temp.ok((select public.hook_verificacao_senha('{"user_id":"00000000-0000-0000-0000-00000000000b","valid":true}')->>'decision')='continue', 'outro usuário não é afetado');
select pg_temp.ok((select public.hook_verificacao_senha('{"user_id":"00000000-0000-0000-0000-00000000000e","valid":true}')->>'decision')='reject', 'usuário bloqueado pelo gestor não entra');
\echo TODOS OS TESTES PASSARAM
