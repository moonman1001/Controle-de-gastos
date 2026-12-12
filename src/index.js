// Controle de Gastos via WhatsApp — Cloudflare Worker
// Rota única: /webhook (GET = verificação da Meta, POST = mensagens recebidas)

import { assinaturaValida, baixarMidia, enviarTexto, marcarComoLida } from './whatsapp.js';
import { marcarMensagem } from './db.js';
import { processar, testarAgente } from './agente.js';
import { normalizarTelefone } from './util.js';
import { exclusaoDeDados, politicaDePrivacidade } from './paginas.js';
import { configurarTelegram, webhookTelegram } from './telegram.js';
import { rotaPainel } from './painel.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/privacidade') return politicaDePrivacidade();
    if (url.pathname === '/exclusao-de-dados') return exclusaoDeDados();
    if (url.pathname === '/admin/webhook') return configurarWebhook(env, url);
    if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')) return rotaPainel(request, env, url);
    if (url.pathname === '/status') return diagnostico(env);
    if (url.pathname === '/teste-envio') return testeEnvio(env);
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
};

// Envia uma mensagem de teste para o(s) número(s) autorizado(s) e mostra a resposta da API
async function testeEnvio(env) {
  const { telefoneParaEnvio } = await import('./util.js');
  const numeros = (env.NUMEROS_AUTORIZADOS || '').split(',').map((n) => n.trim()).filter(Boolean);
  const saida = [];
  for (const n of numeros) {
    const r = await fetch(`https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}/${env.PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${(env.WHATSAPP_TOKEN || '').trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: telefoneParaEnvio(n),
        type: 'text',
        text: { body: '✅ Teste de envio do Controle de Gastos' },
      }),
    });
    saida.push(`para ${telefoneParaEnvio(n)} → ${r.status} ${await r.text()}`);
  }
  return new Response(saida.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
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

// Rota de manutenção: aponta o webhook da conta do WhatsApp e do número para este Worker.
// Uso: /admin/webhook?chave=<VERIFY_TOKEN>&waba=<ID da conta do WhatsApp>
// Sem &aplicar=1 só mostra a configuração atual.
async function configurarWebhook(env, url) {
  const chave = (url.searchParams.get('chave') || '').trim();
  if (!chave) {
    // Formulário simples: o navegador cuida da codificação de caracteres especiais
    return new Response(
      `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Manutenção do webhook</title><style>body{font-family:system-ui;max-width:480px;margin:40px auto;padding:0 16px}input,button{font-size:1rem;padding:8px;width:100%;margin:6px 0 14px;box-sizing:border-box}</style></head>
<body><h2>Apontar webhook para este Worker</h2>
<form method="get">
<label>VERIFY_TOKEN</label><input type="password" name="chave" required autofocus>
<label>ID da conta do WhatsApp</label><input name="waba" value="${(url.searchParams.get('waba') || '').replace(/\D/g, '')}">
<input type="hidden" name="aplicar" value="1">
<button type="submit">Aplicar</button></form></body></html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
  if (!env.VERIFY_TOKEN || chave !== env.VERIFY_TOKEN.trim()) {
    return new Response('Forbidden', { status: 403 });
  }
  const waba = url.searchParams.get('waba') || '';
  if (!/^\d+$/.test(waba)) return new Response('Informe &waba=<ID numérico>', { status: 400 });

  const g = `https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}`;
  const auth = { Authorization: `Bearer ${(env.WHATSAPP_TOKEN || "").trim()}`, 'Content-Type': 'application/json' };
  const callback = `${url.origin}/webhook`;
  const ler = async (r) => ({ status: r.status, corpo: await r.text() });
  const resultado = {};

  if (url.searchParams.get('aplicar') === '1') {
    resultado.assinar_waba = await ler(
      await fetch(`${g}/${waba}/subscribed_apps`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ override_callback_uri: callback, verify_token: env.VERIFY_TOKEN }),
      }),
    );
    resultado.override_numero = await ler(
      await fetch(`${g}/${env.PHONE_NUMBER_ID}`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          webhook_configuration: { override_callback_uri: callback, verify_token: env.VERIFY_TOKEN },
        }),
      }),
    );
  }

  resultado.apps_assinados = await ler(await fetch(`${g}/${waba}/subscribed_apps`, { headers: auth }));
  resultado.numero = await ler(
    await fetch(`${g}/${env.PHONE_NUMBER_ID}?fields=display_phone_number,webhook_configuration`, { headers: auth }),
  );

  return new Response(JSON.stringify(resultado, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function tratarEvento(env, corpo) {
  for (const entry of corpo.entry || []) {
    for (const change of entry.changes || []) {
      const valor = change.value;
      for (const st of valor?.statuses || []) {
        const erro = (st.errors || []).map((e) => `${e.code} ${e.title || ''} ${e.error_data?.details || e.message || ''}`).join(' | ');
        (st.status === 'failed' ? console.error : console.log)(`Status ${st.status} para ${st.recipient_id}${erro ? ' — ' + erro : ''}`);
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

async function tratarMensagem(env, msg) {
  const de = msg.from;
  console.log(`Mensagem recebida: tipo=${msg.type} de=${de} id=${msg.id}`);

  if (!autorizado(env, de)) {
    console.log('Mensagem de número não autorizado:', de);
    return;
  }

  // Deduplicação: se já processamos esse ID, sai
  if (!(await marcarMensagem(env, msg.id))) return;

  marcarComoLida(env, msg.id).catch(() => {});

  try {
    let partes;
    let origem;

    switch (msg.type) {
      case 'text':
        partes = [{ text: msg.text.body }];
        origem = 'texto';
        break;

      case 'image': {
        const midia = await baixarMidia(env, msg.image.id);
        partes = [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          {
            text: msg.image.caption
              ? `Foto enviada com a legenda: "${msg.image.caption}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a legenda.`
              : 'Foto enviada sem legenda. Se for recibo, cupom ou nota fiscal, registre o gasto.',
          },
        ];
        origem = 'foto';
        break;
      }

      case 'document': {
        const mime = (msg.document.mime_type || '').split(';')[0];
        if (mime !== 'application/pdf' && !mime.startsWith('image/')) {
          await enviarTexto(env, de, 'Só consigo ler documentos em PDF ou imagem.');
          return;
        }
        const midia = await baixarMidia(env, msg.document.id);
        partes = [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          { text: 'Documento enviado. Se for recibo, cupom ou nota fiscal, registre o gasto.' },
        ];
        origem = 'pdf';
        break;
      }

      case 'audio': {
        const midia = await baixarMidia(env, msg.audio.id);
        partes = [
          { inlineData: { mimeType: midia.mimeType, data: midia.base64 } },
          { text: 'Mensagem de voz do usuário. Entenda o pedido e atenda.' },
        ];
        origem = 'audio';
        break;
      }

      default:
        await enviarTexto(env, de, 'Por enquanto entendo texto, áudio, foto e PDF de recibo. 🙂');
        return;
    }

    const resposta = await processar(env, normalizarTelefone(de), partes, origem);
    await enviarTexto(env, de, resposta);
  } catch (e) {
    console.error('Erro ao processar mensagem: ' + (e && e.message ? e.message : String(e)));
    await enviarTexto(env, de, String(e.message || '').startsWith('Gemini indisponível') ? '⏳ A IA está sobrecarregada agora. Tente de novo em 1 minuto.' : '⚠️ Tive um problema para processar essa mensagem. Tente de novo em instantes.').catch(() => {});
  }
}
