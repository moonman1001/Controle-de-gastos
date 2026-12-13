// Acesso ao Supabase via REST (PostgREST), sem SDK

// Aceita a Secret key nova (sb_secret_...) ou a service_role antiga (JWT, começa com "eyJ").
// A chave nova vai só no cabeçalho apikey; a antiga também precisa do Authorization.
function cabecalhos(env, extra = {}) {
  const chave = (env.SUPABASE_SERVICE_KEY || "").trim();
  const h = { apikey: chave, 'Content-Type': 'application/json', ...extra };
  if (chave && chave.startsWith('eyJ')) h.Authorization = `Bearer ${chave}`;
  return h;
}

// Um identificador ("eq.") ou vários ("in.(...)"), entre aspas por causa do ":" em "tg:..."
function filtroDono(dono) {
  const lista = Array.isArray(dono) ? dono : [dono];
  return lista.length === 1 ? `eq.${lista[0]}` : `in.(${lista.map((v) => `"${String(v).replace(/"/g, '')}"`).join(',')})`;
}

export async function requisicao(env, caminho, opcoes = {}) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, {
    ...opcoes,
    headers: cabecalhos(env, opcoes.headers),
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  const texto = await r.text();
  return texto ? JSON.parse(texto) : null;
}

// Retorna true se a mensagem é nova; false se já foi processada
export async function marcarMensagem(env, messageId) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/mensagens_processadas`, {
    method: 'POST',
    headers: cabecalhos(env, { Prefer: 'return=minimal' }),
    body: JSON.stringify({ message_id: messageId }),
  });
  if (r.status === 409) return false;
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  return true;
}

export async function inserirGasto(env, gasto) {
  const linhas = await requisicao(env, 'gastos', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(gasto),
  });
  return linhas[0];
}

export async function buscarGastos(env, telefone, { inicio, fim, categoria, limite = 1000 } = {}) {
  const p = new URLSearchParams();
  p.append('select', 'id,data,estabelecimento,descricao,categoria,valor,forma_pagamento,origem,telefone,criado_em,comprovante');
  p.append('telefone', filtroDono(telefone));
  if (inicio) p.append('data', `gte.${inicio}`);
  if (fim) p.append('data', `lte.${fim}`);
  if (categoria) p.append('categoria', `eq.${categoria}`);
  p.append('order', 'data.desc,id.desc');
  p.append('limit', String(limite));
  return requisicao(env, `gastos?${p.toString()}`);
}

export async function gastoPorId(env, telefone, id) {
  const p = new URLSearchParams({ select: 'id,estabelecimento,valor,data,comprovante', id: `eq.${id}`, telefone: filtroDono(telefone) });
  const linhas = await requisicao(env, `gastos?${p.toString()}`);
  return linhas[0] || null;
}

// Possíveis repetidos: mesmo arquivo (hash) ou mesmo valor na mesma data
export async function gastoPorHash(env, telefone, hash) {
  const p = new URLSearchParams({ select: 'id,data,estabelecimento,valor', hash_arquivo: `eq.${hash}`, telefone: filtroDono(telefone), limit: '1' });
  return (await requisicao(env, `gastos?${p.toString()}`))[0] || null;
}

export async function gastosParecidos(env, telefone, valor, data) {
  const p = new URLSearchParams({ select: 'id,data,estabelecimento,valor', valor: `eq.${valor}`, data: `eq.${data}`, telefone: filtroDono(telefone), limit: '5' });
  return requisicao(env, `gastos?${p.toString()}`);
}

export async function ultimoGasto(env, telefone) {
  const p = new URLSearchParams({
    select: 'id,data,estabelecimento,valor,categoria',
    telefone: filtroDono(telefone),
    order: 'id.desc',
    limit: '1',
  });
  const linhas = await requisicao(env, `gastos?${p.toString()}`);
  return linhas[0] || null;
}

export async function apagarGasto(env, telefone, id) {
  const p = new URLSearchParams({ id: `eq.${id}`, telefone: filtroDono(telefone) });
  const linhas = await requisicao(env, `gastos?${p.toString()}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=representation' },
  });
  return linhas[0] || null;
}

export async function atualizarGasto(env, telefone, id, campos) {
  const p = new URLSearchParams({ id: `eq.${id}`, telefone: filtroDono(telefone) });
  const linhas = await requisicao(env, `gastos?${p.toString()}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(campos),
  });
  return linhas[0] || null;
}
