// Canal Telegram: recebe atualizações do bot e responde usando o mesmo agente.
// Configuração: secret TELEGRAM_BOT_TOKEN (do @BotFather) e variável TELEGRAM_AUTORIZADOS (IDs numéricos).
// Ativação do webhook: abrir /telegram/setup uma vez.

import { marcarMensagem } from './db.js';
import { atender, registrarCanal } from './fila.js';
import { paraBase64 } from './util.js';
import { linkPainel } from './painel.js';
import { linkNfce, montarNfce } from './nfce.js';
import { linkApp } from './app.js';
import { criarConvite, linkConvite, listarConvites, revogarConvite } from './acesso.js';
import { gerarInformativo } from './informativo.js';
import { identidadesDaConta } from './util.js';

const api = (env, metodo) => `https://api.telegram.org/bot${(env.TELEGRAM_BOT_TOKEN || '').trim()}/${metodo}`;

// Segredo do webhook derivado do próprio token (o Telegram o envia no cabeçalho de cada atualização)
async function segredoWebhook(env) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('webhook:' + (env.TELEGRAM_BOT_TOKEN || '').trim()));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

export async function configurarTelegram(env, url) {
  if (!env.TELEGRAM_BOT_TOKEN) return new Response('Cadastre o secret TELEGRAM_BOT_TOKEN primeiro.', { status: 400 });
  const r = await fetch(api(env, 'setWebhook'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: `${url.origin}/telegram`,
      secret_token: await segredoWebhook(env),
      allowed_updates: ['message'],
      drop_pending_updates: false,
    }),
  });
  const info = await fetch(api(env, 'getWebhookInfo'));
  const eu = await fetch(api(env, 'getMe'));
  return new Response(
    `setWebhook: ${await r.text()}\n\ngetWebhookInfo: ${await info.text()}\n\ngetMe: ${await eu.text()}`,
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  );
}

export async function webhookTelegram(request, env, ctx) {
  if (request.headers.get('x-telegram-bot-api-secret-token') !== (await segredoWebhook(env))) {
    return new Response('Forbidden', { status: 403 });
  }
  const update = await request.json().catch(() => null);
  if (update?.message) {
    ctx.waitUntil(
      tratarMensagem(env, update).catch((e) => console.error('Erro no Telegram: ' + (e && e.message ? e.message : String(e)))),
    );
  }
  return new Response('ok');
}

async function enviar(env, chatId, texto) {
  const corpo = { chat_id: chatId, text: String(texto).slice(0, 4000), parse_mode: 'Markdown' };
  let r = await fetch(api(env, 'sendMessage'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  if (!r.ok) {
    // Se a formatação Markdown falhar, reenvia como texto simples
    delete corpo.parse_mode;
    r = await fetch(api(env, 'sendMessage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    });
  }
  if (!r.ok) throw new Error(`Telegram envio ${r.status}: ${await r.text()}`);
}

async function baixarArquivo(env, fileId) {
  const info = await (await fetch(`${api(env, 'getFile')}?file_id=${encodeURIComponent(fileId)}`)).json();
  if (!info.ok) throw new Error('Telegram getFile: ' + JSON.stringify(info));
  const r = await fetch(`https://api.telegram.org/file/bot${(env.TELEGRAM_BOT_TOKEN || '').trim()}/${info.result.file_path}`);
  if (!r.ok) throw new Error(`Telegram download ${r.status}`);
  return paraBase64(await r.arrayBuffer());
}

// Monta as partes para a IA a partir da mensagem do Telegram (também usado ao reprocessar a fila)
async function montar(env, msg) {
  if (msg.photo?.length) {
    const foto = msg.photo[msg.photo.length - 1]; // maior resolução
    return {
      origem: 'foto',
      partes: [
        { inlineData: { mimeType: 'image/jpeg', data: await baixarArquivo(env, foto.file_id) } },
        {
          text: msg.caption
            ? `Foto enviada com a legenda: "${msg.caption}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a legenda.`
            : 'Foto enviada sem legenda. Se for recibo, cupom ou nota fiscal, registre o gasto.',
        },
      ],
    };
  }
  if (msg.voice || msg.audio) {
    const a = msg.voice || msg.audio;
    return {
      origem: 'audio',
      partes: [
        { inlineData: { mimeType: (a.mime_type || 'audio/ogg').split(';')[0], data: await baixarArquivo(env, a.file_id) } },
        { text: 'Mensagem de voz do usuário. Entenda o pedido e atenda.' },
      ],
    };
  }
  if (msg.document) {
    const mime = (msg.document.mime_type || '').split(';')[0];
    if (mime !== 'application/pdf' && !mime.startsWith('image/')) return { resposta: 'Só consigo ler documentos em PDF ou imagem.' };
    return {
      origem: 'pdf',
      partes: [
        { inlineData: { mimeType: mime, data: await baixarArquivo(env, msg.document.file_id) } },
        {
          text: msg.caption
            ? `Documento enviado com a legenda: "${msg.caption}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a legenda.`
            : 'Documento enviado. Se for recibo, cupom ou nota fiscal, registre o gasto.',
        },
      ],
    };
  }
  if (msg.text) {
    if (/^\/?painel\b/i.test(msg.text.trim())) {
      return { resposta: `📊 Seu painel (privado, não compartilhe):\n${await linkPainel(env)}` };
    }
    // Administração dos testadores (só você usa este bot)
    const cmd = msg.text.trim().match(/^\/(convidar|convidados|revogar|reativar|link)(?:@\w+)?\s*(.*)$/i);
    if (cmd) {
      const [, acao, arg] = cmd;
      const a = acao.toLowerCase();
      if (a === 'convidar') return { resposta: await criarConvite(env, arg) };
      if (a === 'convidados') return { resposta: await listarConvites(env) };
      if (a === 'revogar') return { resposta: await revogarConvite(env, arg, false) };
      if (a === 'reativar') return { resposta: await revogarConvite(env, arg, true) };
      if (a === 'link') return { resposta: await linkConvite(env, arg) };
    }
    if (/^\/(hoje|semana)\b/i.test(msg.text.trim())) {
      const periodo = /semana/i.test(msg.text) ? 'semana' : 'dia';
      return { resposta: (await gerarInformativo(env, identidadesDaConta(env), periodo)).texto };
    }
    if (/^\/?app\b/i.test(msg.text.trim())) {
      return {
        resposta:
          `📱 Seu app de gastos (privado, não compartilhe):\n${await linkApp(env)}\n\n` +
          'No iPhone: abra no Safari → Compartilhar → Adicionar à Tela de Início.',
      };
    }
    const nfce = linkNfce(msg.text);
    if (nfce) return montarNfce(nfce, msg.text);
    return { origem: 'texto', partes: [{ text: msg.text === '/start' ? 'oi' : msg.text }] };
  }
  return { resposta: 'Por enquanto entendo texto, áudio, foto e PDF de recibo. 🙂' };
}

registrarCanal('telegram', { montar, enviar });

async function tratarMensagem(env, update) {
  const msg = update.message;
  const chatId = msg.chat.id;
  const usuario = String(msg.from?.id || '');
  console.log(`Telegram recebido: chat=${chatId}`);

  const autorizados = (env.TELEGRAM_AUTORIZADOS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!autorizados.includes(usuario)) {
    await enviar(env, chatId, `Olá! Este bot é privado. Seu ID do Telegram é ${usuario} — peça ao responsável para autorizá-lo.`);
    return;
  }

  if (!(await marcarMensagem(env, `tg:${update.update_id}`))) return;

  // Mesmo identificador de usuário para os gastos, independente do canal
  await atender(env, { canal: 'telegram', destino: chatId, dono: `tg:${usuario}`, mensagem: msg });
}

// Informativo automático para você (Cron): diário às 21h e semanal no domingo às 20h (horário de Brasília)
export async function enviarInformativos(env, periodo) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  const inf = await gerarInformativo(env, identidadesDaConta(env), periodo);
  const destinos = (env.TELEGRAM_AUTORIZADOS || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const chat of destinos) await enviar(env, chat, inf.texto);
}
