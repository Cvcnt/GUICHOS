// Função protegida para administrar usuários. Só ela usa a chave de serviço do Supabase.
// Ações:
//   situacao                 (público)  -> { precisa_primeiro_gestor }
//   primeiro_gestor          (público, exige o código de instalação; só funciona enquanto não houver gestor)
//   criar | redefinir_senha | bloquear | alterar   (só gestor)
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

// Domínio reservado (.example, RFC 2606): nenhum e-mail pode ser entregue, então ninguém recebe link de redefinição.
// (.invalid seria o ideal, mas o Supabase Auth recusa.)
const DOMINIO = "usuarios.guinchos.example";
const USUARIO_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const PAPEIS = ["atendente", "gestor"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const erro = (status: number, mensagem: string) => resp(status, { erro: mensagem });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function igualSeguro(a: string, b: string) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let d = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) d |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return d === 0;
}
// Sequências (1234, abcd, 4321) ou repetições (1111, aaaa) de 4 ou mais caracteres, e senhas muito comuns
function senhaFraca(senha: string): boolean {
  const s = senha.toLowerCase();
  const comuns = ["senha", "password", "qwerty", "guincho", "admin", "mudar", "trocar"];
  if (comuns.some((c) => s.includes(c))) return true;
  let seq = 1, rep = 1;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    seq = Math.abs(d) === 1 && (i < 2 || s.charCodeAt(i - 1) - s.charCodeAt(i - 2) === d) ? seq + 1 : (Math.abs(d) === 1 ? 2 : 1);
    rep = d === 0 ? rep + 1 : 1;
    if (seq >= 4 || rep >= 4) return true;
  }
  return false;
}
function validarSenha(senha: unknown, usuario?: string): string | null {
  if (typeof senha !== "string" || senha.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (senha.length > 72) return "A senha pode ter no máximo 72 caracteres.";
  if (usuario && senha.toLowerCase().includes(usuario)) return "A senha não pode conter o nome de usuário.";
  if (!/[a-z]/i.test(senha) || !/\d/.test(senha)) return "A senha precisa ter letras e números.";
  if (senhaFraca(senha)) return "Senha fácil de adivinhar (sequência ou repetição). Escolha outra.";
  return null;
}
function validarNome(nome: unknown): string | null {
  return typeof nome === "string" && nome.trim().length >= 2 && nome.trim().length <= 60 ? null : "Informe um nome com 2 a 60 letras.";
}
const normUsuario = (u: unknown) => String(u ?? "").trim().toLowerCase();

async function existeGestor() {
  const { count, error } = await admin.from("perfis").select("id", { count: "exact", head: true }).eq("papel", "gestor");
  if (error) throw error;
  return (count ?? 0) > 0;
}
async function auditar(usuario_id: string | null, acao: string, alvo_id: string | null, detalhe: Record<string, unknown> = {}) {
  await admin.from("auditoria").insert({ usuario_id, acao, alvo_id, detalhe });
}
async function criarConta(usuario: string, nome: string, papel: string, senha: string, criado_por: string | null, trocar_senha: boolean) {
  const { data: existente } = await admin.from("perfis").select("id").eq("usuario", usuario).maybeSingle();
  if (existente) return { erro: "Esse nome de usuário já existe." };
  const { data, error } = await admin.auth.admin.createUser({
    email: `${usuario}@${DOMINIO}`, password: senha, email_confirm: true,
    app_metadata: { usuario },
  });
  if (error || !data.user) { console.error("createUser", error); return { erro: "Não foi possível criar o usuário. Tente de novo." }; }
  const { error: e2 } = await admin.from("perfis").insert({
    id: data.user.id, usuario, nome: nome.trim().toUpperCase(), papel, trocar_senha, criado_por,
  });
  if (e2) {
    await admin.auth.admin.deleteUser(data.user.id); // desfaz: perfil não pôde ser criado
    console.error("perfil", e2);
    return { erro: e2.message.includes("um_gestor_inicial") ? "um_gestor_inicial" : "Não foi possível criar o usuário. Tente de novo." };
  }
  return { id: data.user.id };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return erro(405, "Método não permitido.");
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return erro(400, "Requisição inválida."); }
  const acao = String(body.acao ?? "");

  try {
    // ---------- ações públicas ----------
    if (acao === "situacao") return resp(200, { precisa_primeiro_gestor: !(await existeGestor()) });

    if (acao === "primeiro_gestor") {
      if (await existeGestor()) return erro(409, "O primeiro gestor já foi criado.");
      const codigo = (Deno.env.get("CODIGO_INSTALACAO") ?? "").trim();
      if (!codigo) return erro(503, "A instalação ainda não foi liberada no servidor.");
      // limita tentativas: 5 códigos errados em 15 minutos bloqueiam a instalação por 15 minutos
      const desde = new Date(Date.now() - 15 * 60000).toISOString();
      const { count: erros } = await admin.from("auditoria").select("id", { count: "exact", head: true })
        .eq("acao", "codigo_instalacao_incorreto").gte("em", desde);
      if ((erros ?? 0) >= 5) return erro(429, "Muitas tentativas. Aguarde 15 minutos.");
      if (!igualSeguro(String(body.codigo ?? "").trim(), codigo)) {
        await auditar(null, "codigo_instalacao_incorreto", null, {});
        await new Promise((r) => setTimeout(r, 800));
        return erro(403, "Código de instalação incorreto.");
      }
      const usuario = normUsuario(body.usuario);
      if (!USUARIO_RE.test(usuario)) return erro(400, "Usuário: 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.");
      const e = validarNome(body.nome) ?? validarSenha(body.senha, usuario);
      if (e) return erro(400, e);
      // o índice "um_gestor_inicial" garante que só um perfil sem criador existe (corrida entre duas instalações)
      const r = await criarConta(usuario, String(body.nome), "gestor", String(body.senha), null, false);
      if (r.erro) return erro(400, r.erro === "um_gestor_inicial" ? "O primeiro gestor já foi criado." : r.erro);
      await auditar(r.id!, "primeiro_gestor_criado", r.id!, { usuario });
      return resp(200, { ok: true, usuario });
    }

    // ---------- daqui para baixo: só gestor ----------
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return erro(401, "Faça login.");
    const { data: u, error: eu } = await admin.auth.getUser(token);
    if (eu || !u.user) return erro(401, "Sessão inválida. Entre novamente.");
    const { data: eu2 } = await admin.from("perfis").select("id, papel, ativo, trocar_senha").eq("id", u.user.id).maybeSingle();
    if (!eu2 || eu2.papel !== "gestor" || !eu2.ativo || eu2.trocar_senha) return erro(403, "Apenas gestores podem fazer isso.");
    const gestorId = eu2.id as string;

    if (acao === "criar") {
      const usuario = normUsuario(body.usuario), papel = String(body.papel ?? "atendente");
      if (!USUARIO_RE.test(usuario)) return erro(400, "Usuário: 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.");
      if (!PAPEIS.includes(papel)) return erro(400, "Papel inválido.");
      const e = validarNome(body.nome) ?? validarSenha(body.senha, usuario);
      if (e) return erro(400, e);
      const r = await criarConta(usuario, String(body.nome), papel, String(body.senha), gestorId, true);
      if (r.erro) return erro(400, r.erro);
      await auditar(gestorId, "usuario_criado", r.id!, { usuario, papel });
      return resp(200, { ok: true, id: r.id });
    }

    const alvo = String(body.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(alvo)) return erro(400, "Usuário inválido.");
    const { data: perfil } = await admin.from("perfis").select("id, usuario, papel, ativo").eq("id", alvo).maybeSingle();
    if (!perfil) return erro(404, "Usuário não encontrado.");

    const ultimoGestor = async () => {
      const { count } = await admin.from("perfis").select("id", { count: "exact", head: true })
        .eq("papel", "gestor").eq("ativo", true);
      return perfil.papel === "gestor" && perfil.ativo && (count ?? 0) <= 1;
    };

    if (acao === "redefinir_senha") {
      const e = validarSenha(body.senha, perfil.usuario);
      if (e) return erro(400, e);
      const { error } = await admin.auth.admin.updateUserById(alvo, { password: String(body.senha) });
      if (error) { console.error("redefinir", error); return erro(400, "Não foi possível redefinir a senha. Tente de novo."); }
      // a troca de senha libera o acesso (gatilho); como foi o gestor, exige nova troca no próximo login
      await admin.from("perfis").update({ trocar_senha: true }).eq("id", alvo);
      await auditar(gestorId, "senha_redefinida", alvo, { usuario: perfil.usuario });
      return resp(200, { ok: true });
    }

    if (acao === "bloquear") {
      const ativo = !!body.ativo;
      if (!ativo && alvo === gestorId) return erro(400, "Você não pode bloquear a si mesmo.");
      if (!ativo && await ultimoGestor()) return erro(400, "É preciso ter pelo menos um gestor ativo.");
      await admin.from("perfis").update({ ativo }).eq("id", alvo);
      await admin.auth.admin.updateUserById(alvo, { ban_duration: ativo ? "none" : "876000h" });
      await auditar(gestorId, ativo ? "usuario_desbloqueado" : "usuario_bloqueado", alvo, { usuario: perfil.usuario });
      return resp(200, { ok: true });
    }

    if (acao === "alterar") {
      const mud: Record<string, unknown> = {};
      if (body.nome != null) { const e = validarNome(body.nome); if (e) return erro(400, e); mud.nome = String(body.nome).trim().toUpperCase(); }
      if (body.papel != null) {
        const papel = String(body.papel);
        if (!PAPEIS.includes(papel)) return erro(400, "Papel inválido.");
        if (papel !== "gestor" && await ultimoGestor()) return erro(400, "É preciso ter pelo menos um gestor ativo.");
        mud.papel = papel;
      }
      if (!Object.keys(mud).length) return erro(400, "Nada para alterar.");
      await admin.from("perfis").update(mud).eq("id", alvo);
      await auditar(gestorId, "usuario_alterado", alvo, { usuario: perfil.usuario, ...mud });
      return resp(200, { ok: true });
    }

    return erro(400, "Ação desconhecida.");
  } catch (e) {
    console.error(e);
    return erro(500, "Erro interno. Tente de novo.");
  }
});
