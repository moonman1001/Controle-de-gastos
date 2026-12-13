// Quem está acessando: você (dono) ou um testador convidado.
// Cada testador tem chave própria, conta própria ("conv:<id>"), pasta própria de comprovantes
// e um limite diário de registros com IA (para não esgotar a cota gratuita).

import { requisicao } from './db.js';
import { URL_PADRAO, chavePainel } from './painel.js';
import { hojeISO, identidadesDaConta } from './util.js';

function iguais(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Devolve { tipo, nome, dono, conta, id?, limite? } ou null se a chave não vale
export async function resolverAcesso(env, k) {
  if (!k) return null;
  const chaveDono = await chavePainel(env);
  if (chaveDono && iguais(k, chaveDono)) return { tipo: 'dono', nome: 'Você', dono: 'app', conta: identidadesDaConta(env) };
  if (!/^[a-f0-9]{32}$/.test(k)) return null;
  const [c] = await requisicao(env, `convidados?select=id,nome,ativo,limite_dia,uso_dia,uso_qtd&chave=eq.${k}&limit=1`);
  if (!c || !c.ativo) return null;
  const dono = `conv:${c.id}`;
  return { tipo: 'convidado', id: c.id, nome: c.nome, dono, conta: [dono], limite: c.limite_dia, uso: c };
}

// Conta um registro do testador; false = limite do dia atingido. Você (dono) não tem limite.
export async function consumirCota(env, acesso) {
  if (acesso.tipo === 'dono') return true;
  const hoje = hojeISO();
  const usados = acesso.uso.uso_dia === hoje ? acesso.uso.uso_qtd : 0;
  if (usados >= acesso.limite) return false;
  await requisicao(env, `convidados?id=eq.${acesso.id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ uso_dia: hoje, uso_qtd: usados + 1 }),
  });
  return true;
}

// Pasta dos comprovantes no Storage: "pessoal" (você) ou "testadores/<id>"
export function pastaDe(dono) {
  const m = String(dono || '').match(/^conv:(\d+)$/);
  return m ? `testadores/${m[1]}` : 'pessoal';
}

function novaChave() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const linkDe = (chave) => `${URL_PADRAO}/app?k=${chave}`;

// ---- Comandos de administração (só você, pelo Telegram) ----

export async function criarConvite(env, nome) {
  nome = String(nome || '').trim().slice(0, 40);
  if (!nome) return 'Use assim: /convidar Nome da pessoa';
  const [existe] = await requisicao(env, `convidados?select=id,ativo&nome=ilike.${encodeURIComponent(nome)}&limit=1`);
  if (existe) return `Já existe um testador chamado "${nome}". Use outro nome ou /reativar ${nome}.`;
  const chave = novaChave();
  await requisicao(env, 'convidados', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ nome, chave }) });
  return (
    `✅ Convite criado para *${nome}*.\n\nEnvie este link para a pessoa (é o acesso dela, não compartilhe com outros):\n${linkDe(chave)}\n\n` +
    'No iPhone: abrir no Safari → Compartilhar → Adicionar à Tela de Início.\nOs dados dela ficam separados dos seus. Limite: 30 registros com IA por dia.'
  );
}

export async function listarConvites(env) {
  const lista = await requisicao(env, 'convidados?select=id,nome,ativo,uso_dia,uso_qtd,limite_dia,criado_em&order=id.asc');
  if (!lista.length) return 'Nenhum testador ainda. Crie com /convidar Nome';
  const hoje = hojeISO();
  const linhas = await Promise.all(
    lista.map(async (c) => {
      const gastos = await requisicao(env, `gastos?select=id&telefone=eq.conv:${c.id}`);
      const usoHoje = c.uso_dia === hoje ? c.uso_qtd : 0;
      return `${c.ativo ? '🟢' : '⚪️'} *${c.nome}* — ${gastos.length} gastos • hoje ${usoHoje}/${c.limite_dia}${c.ativo ? '' : ' • revogado'}`;
    }),
  );
  return `👥 Testadores (${lista.length}):\n${linhas.join('\n')}\n\nComandos: /convidar Nome • /revogar Nome • /reativar Nome • /link Nome`;
}

async function porNome(env, nome) {
  const [c] = await requisicao(env, `convidados?select=id,nome,chave,ativo&nome=ilike.${encodeURIComponent(String(nome || '').trim())}&limit=1`);
  return c || null;
}

export async function revogarConvite(env, nome, ativo = false) {
  const c = await porNome(env, nome);
  if (!c) return `Não encontrei o testador "${nome}". Veja a lista com /convidados`;
  await requisicao(env, `convidados?id=eq.${c.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ativo }) });
  return ativo ? `🟢 Acesso de *${c.nome}* reativado (mesmo link de antes).` : `⚪️ Acesso de *${c.nome}* revogado. O link dele(a) parou de funcionar; os dados continuam guardados.`;
}

export async function linkConvite(env, nome) {
  const c = await porNome(env, nome);
  if (!c) return `Não encontrei o testador "${nome}". Veja a lista com /convidados`;
  return `🔗 Link de *${c.nome}*${c.ativo ? '' : ' (revogado — use /reativar)'}:\n${linkDe(c.chave)}`;
}
