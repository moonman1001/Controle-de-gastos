// Controle de Gastos (WhatsApp + Telegram) — Cloudflare Worker
// /webhook (WhatsApp), /telegram, /painel, /status (com chave). Cron: reprocessa a fila.

import { assinaturaValida, baixarMidia, enviarTexto, marcarComoLida } from './whatsapp.js';
import { marcarMensagem } from './db.js';
import { testarAgente } from './agente.js';
import { atender, registrarCanal, reprocessarPendentes } from './fila.js';
import { normalizarTelefone } from './util.js';
import { exclusaoDeDados, politicaDePrivacidade } from './paginas.js';
import { configurarTelegram, webhookTelegram } from './telegram.js';
import { chavePainel, rotaPainel } from './painel.js';
import { linkNfce, montarNfce } from './nfce.js';
import { rotaApp } from './app.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/privacidade') return politicaDePrivacidade();
    if (url.pathname === '/exclusao-de-dados') return exclusaoDeDados();
    if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')) return rotaPainel(request, env, url);
    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) return rotaApp(request, env, url);
    // Temporário: testa a conexão com a SEFAZ-RS (só endereços fixos; p só aceita dígitos, | e hexadecimal)
    if (url.pathname === '/diag/nfce') {
      const p = (url.searchParams.get('p') || '').replace(/[^0-9A-Fa-f|]/g, '').slice(0, 120);
      const pp = p || '43240410759400000139650010019031411019086749|2|1|1|0E609F05DCD87A994E53CBF';
      try {
        const { consultarNfce } = await import('./nfce.js');
        const t = await consultarNfce(`https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=${pp}`);
        return new Response('OK, página lida: ' + t.slice(0, 200), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      } catch (e) {
        return new Response('Resultado: ' + e.message, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    }
    if (url.pathname === '/status') {
      const k = url.searchParams.get('k') || '';
      if (!k || k !== (await chavePainel(env))) return new Response('Forbidden', { status: 403 });
      return diagnostico(env);
    }
    if (url.pathname === '/telegram/setup') return configurarTelegram(env, url);
    if (url.pathname === '/telegram' && request.method === 'POST') return webhookTelegram(request, env, ctx);

    if (url.pathname !== '/webhook') {
      return new Response('Controle de Gastos no ar.', { status: 200 });
    }

    // 1) Verificação do webhook (feita uma vez, ao configurar no painel da Meta)
    if (request.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && token === env.VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response('Forbidden', { status: 403 });
    }

    // 2) Eventos (mensagens e status)
    if (request.method === 'POST') {
      const bruto = await request.text();

      const ok = await assinaturaValida(env, bruto, request.headers.get('x-hub-signature-256'));
      if (!ok) return new Response('Assinatura inválida', { status: 401 });

      let corpo;
      try {
        corpo = JSON.parse(bruto);
      } catch {
        return new Response('JSON inválido', { status: 400 });
      }

      // Responde 200 na hora (a Meta reenvia se demorar) e processa em segundo plano
      ctx.waitUntil(tratarEvento(env, corpo).catch((e) => console.error('Erro no evento: ' + (e && e.message ? e.message : String(e)))));
      return new Response('EVENT_RECEIVED', { status: 200 });
    }

    return new Response('Method not allowed', { status: 405 });
  },

  // Cron Trigger (wrangler.toml): tenta de novo as mensagens que ficaram na fila
  async scheduled(event, env, ctx) {
    ctx.waitUntil(reprocessarPendentes(env).catch((e) => console.error('Erro na fila: ' + (e?.message || e))));
  },
};

// Diagnóstico da NFC-e: testa, de dentro do Cloudflare, os endereços da SEFAZ para um parâmetro p
async function diagnosticoNfce(p) {
  const alvos = [
    `https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${p}`,
    `http://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${p}`,
    `https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=${p}`,
    `http://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=${p}`,
  ];
  const linhas = [];
  for (const u of alvos) {
    try {
      const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0' } });
      const t = await r.text();
      linhas.push(`${r.status} ${u.split('?')[0]} → ${r.headers.get('location') || ''} ${t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120)}`);
    } catch (e) {
      linhas.push(`ERRO ${u.split('?')[0]} → ${e.message}`);
    }
  }
  return new Response(linhas.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

// Diagnóstico: testa cada integração e mostra só ✅/❌ (nunca os valores dos segredos)
async function diagnostico(env) {
  const linhas = [];
  const ok = (nome, passou, detalhe = '') => linhas.push(`${passou ? '✅' : '❌'} ${nome}${detalhe ? ' — ' + detalhe : ''}`);

  for (const s of ['WHATSAPP_TOKEN', 'PHONE_NUMBER_ID', 'APP_SECRET', 'VERIFY_TOKEN', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
    const v = env[s] || '';
    const avisos = [];
    if (v && v !== v.trim()) avisos.push('tem espaço no início/fim');
    if (/[#&+%\s]/.test(v.trim())) avisos.push('tem caractere especial ou espaço');
    ok(`${s} cadastrado`, !!v.trim(), avisos.join(', '));
  }

  try {
    const r = await fetch(`https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}/${env.PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,status,name_status,code_verification_status,platform_type,quality_rating`, {
      headers: { Authorization: `Bearer ${(env.WHATSAPP_TOKEN || "").trim()}` },
    });
    const j = await r.json();
    ok("WhatsApp (token + Phone number ID)", r.ok, r.ok ? `${j.display_phone_number} nome=${j.verified_name} status=${j.status} nome_status=${j.name_status} verificacao=${j.code_verification_status} plataforma=${j.platform_type} qualidade=${j.quality_rating}` : j.error?.message);
  } catch (e) {
    ok('WhatsApp', false, String(e.message || e));
  }

  try {
    const chave = env.SUPABASE_SERVICE_KEY || '';
    const h = { apikey: chave };
    if (chave.startsWith('eyJ')) h.Authorization = `Bearer ${chave}`;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/gastos?select=id&limit=1`, { headers: h });
    ok('Supabase (URL + secret key + tabela gastos)', r.ok, r.ok ? 'acesso OK' : `${r.status} ${(await r.text()).slice(0, 150)}`);
  } catch (e) {
    ok('Supabase', false, String(e.message || e));
  }

  try {
    const modelo = (env.GEMINI_MODELOS || env.GEMINI_MODEL || 'gemini-3.8-flash').split(',')[0].trim();
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}`, {
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
    });
    ok(`Gemini (chave + modelo ${modelo})`, r.ok, r.ok ? 'OK' : `${r.status} ${(await r.text()).slice(0, 150)}`);
  } catch (e) {
    ok('Gemini', false, String(e.message || e));
  }

  try {
    const appToken = `1471255211788637|${(env.APP_SECRET || '').trim()}`;
    const r = await fetch(
      `https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}/debug_token?input_token=${encodeURIComponent((env.WHATSAPP_TOKEN || '').trim())}&access_token=${encodeURIComponent(appToken)}`,
    );
    const j = await r.json();
    const d = j.data || {};
    const granular = (d.granular_scopes || []).map((g) => `${g.scope}[${(g.target_ids || []).join(',') || 'todos'}]`).join(' ');
    ok(
      'Token do WhatsApp (debug_token)',
      !!d.is_valid,
      d.is_valid
        ? `tipo=${d.type} app=${d.app_id} expira=${d.expires_at === 0 ? 'nunca' : new Date(d.expires_at * 1000).toISOString()} escopos=${(d.scopes || []).join(',')} | ${granular}`
        : JSON.stringify(j).slice(0, 300),
    );
  } catch (e) {
    ok('Token do WhatsApp (debug_token)', false, String(e.message || e));
  }

  try {
    const resposta = await testarAgente(env);
    ok('Agente (Gemini + ferramentas)', true, resposta.slice(0, 200));
  } catch (e) {
    ok('Agente (Gemini + ferramentas)', false, String(e.message || e).slice(0, 600));
  }

  return new Response(linhas.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function tratarEvento(env, corpo) {
  for (const entry of corpo.entry || []) {
    for (const change of entry.changes || []) {
      const valor = change.value;
      for (const st of valor?.statuses || []) {
        const erro = (st.errors || []).map((e) => `${e.code} ${e.title || ''} ${e.error_data?.details || e.message || ''}`).join(' | ');
        if (st.status === 'failed') console.error(`Falha na entrega: ${erro}`);
      }
      if (!valor?.messages) continue;
      for (const msg of valor.messages) {
        await tratarMensagem(env, msg);
      }
    }
  }
}

function autorizado(env, telefone) {
  const lista = (env.NUMEROS_AUTORIZADOS || '')
    .split(',')
    .map(normalizarTelefone)
    .filter(Boolean);
  return lista.includes(normalizarTelefone(telefone));
}

// Monta as partes para a IA a partir da mensagem do WhatsApp (também usado ao reprocessar a fila)
async function montarWhatsApp(env, msg) {
  switch (msg.type) {
    case 'text': {
      const nfce = linkNfce(msg.text.body);
      if (nfce) return montarNfce(nfce, msg.text.body);
      return { origem: 'texto', partes: [{ text: msg.text.body }] };
    }
    case 'image': {
      const midia = await baixarMidia(env, msg.image.id);
      return {
        origem: 'foto',
        partes: [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          {
            text: msg.image.caption
              ? `Foto enviada com a legenda: "${msg.image.caption}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a legenda.`
              : 'Foto enviada sem legenda. Se for recibo, cupom ou nota fiscal, registre o gasto.',
          },
        ],
      };
    }
    case 'document': {
      const mime = (msg.document.mime_type || '').split(';')[0];
      if (mime !== 'application/pdf' && !mime.startsWith('image/')) return { resposta: 'Só consigo ler documentos em PDF ou imagem.' };
      const midia = await baixarMidia(env, msg.document.id);
      return {
        origem: 'pdf',
        partes: [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          { text: 'Documento enviado. Se for recibo, cupom ou nota fiscal, registre o gasto.' },
        ],
      };
    }
    case 'audio': {
      const midia = await baixarMidia(env, msg.audio.id);
      return {
        origem: 'audio',
        partes: [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          { text: 'Mensagem de voz do usuário. Entenda o pedido e atenda.' },
        ],
      };
    }
    default:
      return { resposta: 'Por enquanto entendo texto, áudio, foto e PDF de recibo. 🙂' };
  }
}

registrarCanal('whatsapp', { montar: montarWhatsApp, enviar: enviarTexto });

async function tratarMensagem(env, msg) {
  const de = msg.from;
  console.log(`WhatsApp recebido: tipo=${msg.type}`);

  if (!autorizado(env, de)) {
    console.log('Mensagem de número não autorizado');
    return;
  }

  // Deduplicação: se já processamos esse ID, sai
  if (!(await marcarMensagem(env, msg.id))) return;

  marcarComoLida(env, msg.id).catch(() => {});
  await atender(env, { canal: 'whatsapp', destino: de, dono: normalizarTelefone(de), mensagem: msg });
}
