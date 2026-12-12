// Canal Telegram: recebe atualizações do bot e responde usando o mesmo agente.
// Configuração: secret TELEGRAM_BOT_TOKEN (do @BotFather) e variável TELEGRAM_AUTORIZADOS (IDs numéricos).
// Ativação do webhook: abrir /telegram/setup uma vez.

import { marcarMensagem } from './db.js';
import { processar } from './agente.js';
import { paraBase64 } from './util.js';
import { linkPainel } from './painel.js';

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
      drop_pending_updates: true,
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

async function tratarMensagem(env, update) {
  const msg = update.message;
  const chatId = msg.chat.id;
  const usuario = String(msg.from?.id || '');
  console.log(`Telegram recebido: de=${usuario} chat=${chatId}`);

  const autorizados = (env.TELEGRAM_AUTORIZADOS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!autorizados.includes(usuario)) {
    await enviar(env, chatId, `Olá! Este bot é privado. Seu ID do Telegram é ${usuario} — peça ao responsável para autorizá-lo.`);
    return;
  }

  if (!(await marcarMensagem(env, `tg:${update.update_id}`))) return;

  try {
    let partes;
    let origem;

    if (msg.photo?.length) {
      const foto = msg.photo[msg.photo.length - 1]; // maior resolução
      partes = [
        { inlineData: { mimeType: 'image/jpeg', data: await baixarArquivo(env, foto.file_id) } },
        {
          text: msg.caption
            ? `Foto enviada com a legenda: "${msg.caption}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a legenda.`
            : 'Foto enviada sem legenda. Se for recibo, cupom ou nota fiscal, registre o gasto.',
        },
      ];
      origem = 'foto';
    } else if (msg.voice || msg.audio) {
      const a = msg.voice || msg.audio;
      partes = [
        { inlineData: { mimeType: (a.mime_type || 'audio/ogg').split(';')[0], data: await baixarArquivo(env, a.file_id) } },
        { text: 'Mensagem de voz do usuário. Entenda o pedido e atenda.' },
      ];
      origem = 'audio';
    } else if (msg.document) {
      const mime = (msg.document.mime_type || '').split(';')[0];
      if (mime !== 'application/pdf' && !mime.startsWith('image/')) {
        await enviar(env, chatId, 'Só consigo ler documentos em PDF ou imagem.');
        return;
      }
      partes = [
        { inlineData: { mimeType: mime, data: await baixarArquivo(env, msg.document.file_id) } },
        { text: 'Documento enviado. Se for recibo, cupom ou nota fiscal, registre o gasto.' },
      ];
      origem = 'pdf';
    } else if (msg.text) {
      if (/^\/?painel\b/i.test(msg.text.trim())) {
        await enviar(env, chatId, `📊 Seu painel (privado, não compartilhe):\n${await linkPainel(env)}`);
        return;
      }
      if (msg.text === '/start') {
        partes = [{ text: 'oi' }];
      } else {
        partes = [{ text: msg.text }];
      }
      origem = 'texto';
    } else {
      await enviar(env, chatId, 'Por enquanto entendo texto, áudio, foto e PDF de recibo. 🙂');
      return;
    }

    // Mesmo identificador de usuário para os gastos, independente do canal
    const resposta = await processar(env, `tg:${usuario}`, partes, origem);
    await enviar(env, chatId, resposta);
  } catch (e) {
    console.error('Erro ao processar mensagem do Telegram: ' + (e && e.message ? e.message : String(e)));
    const sobrecarga = String(e.message || '').startsWith('Gemini indisponível');
    await enviar(
      env,
      chatId,
      sobrecarga ? '⏳ A IA está sobrecarregada agora. Tente de novo em 1 minuto.' : '⚠️ Tive um problema para processar essa mensagem. Tente de novo em instantes.',
    ).catch(() => {});
  }
}
