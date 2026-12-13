// Atendimento de mensagens com fila de reprocessamento.
// Se a IA estiver sobrecarregada, a mensagem vai para a tabela "pendentes" e o
// Cron Trigger (a cada 3 min) tenta de novo sozinho, avisando o usuário quando registrar.

import { processar } from './agente.js';

const MAX_TENTATIVAS = 8;

function cabecalhos(env, extra = {}) {
  const chave = (env.SUPABASE_SERVICE_KEY || '').trim();
  const h = { apikey: chave, 'Content-Type': 'application/json', ...extra };
  if (chave.startsWith('eyJ')) h.Authorization = `Bearer ${chave}`;
  return h;
}

async function rest(env, caminho, opcoes = {}) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, { ...opcoes, headers: cabecalhos(env, opcoes.headers) });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export const temporario = (e) => /^Gemini indisponível|Gemini .* (429|5\d\d)|timeout|aborted/i.test(String(e?.message || e));

// Canais registram aqui como montar as partes e como responder
const CANAIS = {};
export function registrarCanal(nome, { montar, enviar }) {
  CANAIS[nome] = { montar, enviar };
}

// Guarda a mensagem para tentar de novo em ~2 min
export async function enfileirar(env, item) {
  await rest(env, 'pendentes', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ canal: item.canal, destino: String(item.destino), dono: item.dono, mensagem: item.mensagem, proxima_em: new Date(Date.now() + 2 * 60000).toISOString() }),
  });
}

// item = { canal, destino, dono, mensagem }
export async function atender(env, item) {
  const canal = CANAIS[item.canal];
  try {
    const montado = await canal.montar(env, item.mensagem);
    if (montado.resposta) return canal.enviar(env, item.destino, montado.resposta);
    const resposta = await processar(env, item.dono, montado.partes, montado.origem, montado.extra);
    await canal.enviar(env, item.destino, resposta);
  } catch (e) {
    console.error(`Erro ao processar (${item.canal}): ${e?.message || e}`);
    if (temporario(e)) {
      try {
        await enfileirar(env, item);
        await canal.enviar(env, item.destino, '⏳ Recebi! A IA está ocupada agora — vou registrar sozinho em alguns minutos e te aviso aqui. Não precisa reenviar.');
        return;
      } catch (e2) {
        console.error('Falha ao enfileirar: ' + (e2?.message || e2));
      }
    }
    await canal.enviar(env, item.destino, '⚠️ Tive um problema para processar essa mensagem. Tente de novo em instantes.').catch(() => {});
  }
}

// Chamado pelo Cron Trigger
export async function reprocessarPendentes(env) {
  const agora = new Date().toISOString();
  const lista = await rest(env, `pendentes?select=*&proxima_em=lte.${encodeURIComponent(agora)}&order=id.asc&limit=5`);
  for (const p of lista || []) {
    const canal = CANAIS[p.canal];
    if (!canal) continue;
    const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(p.criado_em));
    try {
      const montado = await canal.montar(env, p.mensagem);
      const resposta = montado.resposta || (await processar(env, p.dono, montado.partes, montado.origem, montado.extra));
      await rest(env, `pendentes?id=eq.${p.id}`, { method: 'DELETE' });
      await canal.enviar(env, p.destino, `🔁 Sobre a mensagem das ${hora}:\n${resposta}`);
      console.log(`Pendente ${p.id} processado na tentativa ${p.tentativas + 1}`);
    } catch (e) {
      const tentativas = p.tentativas + 1;
      console.error(`Pendente ${p.id} falhou (tentativa ${tentativas}): ${e?.message || e}`);
      if (tentativas >= MAX_TENTATIVAS || !temporario(e)) {
        await rest(env, `pendentes?id=eq.${p.id}`, { method: 'DELETE' });
        await canal.enviar(env, p.destino, `❌ Não consegui processar a mensagem das ${hora}, mesmo tentando várias vezes. Por favor, envie de novo.`).catch(() => {});
      } else {
        const espera = Math.min(2 ** tentativas, 60); // 2, 4, 8, 16, 32, 60 min
        await rest(env, `pendentes?id=eq.${p.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ tentativas, proxima_em: new Date(Date.now() + espera * 60000).toISOString() }),
        });
      }
    }
  }
}
