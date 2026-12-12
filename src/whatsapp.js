// Integração com a WhatsApp Cloud API (Meta)

import { paraBase64, telefoneParaEnvio } from './util.js';

const graph = (env) => `https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}`;

function auth(env) {
  return { Authorization: `Bearer ${(env.WHATSAPP_TOKEN || "").trim()}` };
}

export async function enviarTexto(env, para, texto) {
  const r = await fetch(`${graph(env)}/${env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { ...auth(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: telefoneParaEnvio(para),
      type: 'text',
      text: { body: String(texto).slice(0, 4096) },
    }),
  });
  const corpo = await r.text();
  if (!r.ok) throw new Error(`WhatsApp envio ${r.status}: ${corpo}`);
  console.log(`Resposta enviada para ${telefoneParaEnvio(para)}: ${corpo.slice(0, 200)}`);
}

export async function marcarComoLida(env, messageId) {
  await fetch(`${graph(env)}/${env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { ...auth(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: messageId }),
  });
}

// Baixa foto/áudio/documento: 1º pega a URL temporária, 2º baixa o arquivo
export async function baixarMidia(env, mediaId) {
  const info = await fetch(`${graph(env)}/${mediaId}`, { headers: auth(env) });
  if (!info.ok) throw new Error(`WhatsApp mídia ${info.status}: ${await info.text()}`);
  const { url, mime_type } = await info.json();

  const arquivo = await fetch(url, {
    headers: { ...auth(env), 'User-Agent': 'controle-gastos-bot/1.0' },
  });
  if (!arquivo.ok) throw new Error(`WhatsApp download ${arquivo.status}`);

  const buffer = await arquivo.arrayBuffer();
  return {
    base64: paraBase64(buffer),
    mimeType: (mime_type || 'application/octet-stream').split(';')[0].trim(),
  };
}

// Confere o cabeçalho X-Hub-Signature-256 (garante que o POST veio da Meta)
export async function assinaturaValida(env, corpoBruto, cabecalho) {
  if (!env.APP_SECRET) return true; // sem segredo configurado, não valida (só para testes)
  if (!cabecalho || !cabecalho.startsWith('sha256=')) return false;

  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.APP_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpoBruto));
  const esperado =
    'sha256=' + [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('');

  if (esperado.length !== cabecalho.length) return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i++) diff |= esperado.charCodeAt(i) ^ cabecalho.charCodeAt(i);
  return diff === 0;
}
