// App instalável (PWA) + Atalhos da Siri — sem depender de Telegram/WhatsApp.
//   GET  /app?k=<chave>                  página do app (adicione à Tela de Início)
//   GET  /app/manifest.webmanifest?k=     manifesto (abre já com a chave)
//   GET  /app/icone-180.png | 192 | 512   ícones
//   POST /app/registrar?k=                JSON {tipo, data, mime, texto} OU arquivo bruto (image/*, application/pdf)
//                                         OU texto puro — usado pela Siri. &formato=texto devolve só o texto.
// Os gastos ficam com dono "app", que faz parte da mesma conta do Telegram/WhatsApp.

import PAGINA from './app.html';
import { processar } from './agente.js';
import { enfileirar, registrarCanal, temporario } from './fila.js';
import { ICONE_180, ICONE_192, ICONE_512 } from './icones.js';
import { linkNfce, montarNfce } from './nfce.js';
import { URL_PADRAO, chavePainel } from './painel.js';
import { consumirCota, resolverAcesso } from './acesso.js';
import { gerarInformativo } from './informativo.js';
import { paraBase64 } from './util.js';

const MAX_BYTES = 15 * 1024 * 1024;

// Texto para a Siri ler: sem emojis/asteriscos e com valores "em reais"
export const paraVoz = (t) =>
  String(t)
    .replace(/\*/g, '')
    .replace(/R\$\s?([\d.]+,\d{2})/g, '$1 reais')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/•/g, ',')
    .replace(/\n+/g, '. ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/([.:,]\s*){2,}/g, '. ')
    .trim();

function png(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' } });
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

// Mensagem do app → partes para a IA (também usado ao reprocessar a fila)
async function montarApp(env, m) {
  const legenda = (m.texto || '').trim();
  if (m.tipo === 'foto' || m.tipo === 'pdf') {
    return {
      origem: m.tipo,
      partes: [
        { inlineData: { mimeType: m.mime, data: m.data } },
        {
          text: legenda
            ? `${m.tipo === 'pdf' ? 'Documento' : 'Foto'} enviada com a observação: "${legenda}". Se for recibo, cupom ou nota fiscal, registre o gasto considerando a observação.`
            : `${m.tipo === 'pdf' ? 'Documento' : 'Foto'} enviada. Se for recibo, cupom ou nota fiscal, registre o gasto.`,
        },
      ],
    };
  }
  if (m.tipo === 'audio') {
    return {
      origem: 'audio',
      partes: [{ inlineData: { mimeType: m.mime || 'audio/wav', data: m.data } }, { text: 'Mensagem de voz do usuário. Entenda o pedido e atenda.' }],
    };
  }
  // texto ou QR Code (link da NFC-e)
  const nfce = linkNfce(legenda);
  if (nfce) return montarNfce(nfce, legenda);
  if (!legenda) return { resposta: 'Mande uma foto, áudio, QR Code ou texto. 🙂' };
  return { origem: 'texto', partes: [{ text: legenda }] };
}

// No app não há para quem "enviar" depois: o resultado da fila aparece na lista de gastos.
registrarCanal('app', { montar: montarApp, enviar: async () => {} });

async function lerPedido(request) {
  const tipo = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (tipo === 'application/json') {
    const m = await request.json();
    return { tipo: m.tipo, data: m.data, mime: m.mime, texto: m.texto };
  }
  if (tipo.startsWith('image/') || tipo === 'application/pdf') {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error('Arquivo grande demais (máx. 15 MB).');
    return { tipo: tipo === 'application/pdf' ? 'pdf' : 'foto', mime: tipo, data: paraBase64(buf) };
  }
  if (tipo === 'multipart/form-data') {
    const form = await request.formData();
    const arq = form.get('arquivo') || form.get('file') || form.get('foto');
    const texto = form.get('texto') || '';
    if (arq && typeof arq !== 'string') {
      const mime = arq.type || 'image/jpeg';
      return { tipo: mime === 'application/pdf' ? 'pdf' : 'foto', mime, data: paraBase64(await arq.arrayBuffer()), texto };
    }
    return { tipo: 'texto', texto };
  }
  return { tipo: 'texto', texto: await request.text() }; // texto puro (ditado da Siri, link do QR Code)
}

export async function linkApp(env) {
  return `${URL_PADRAO}/app?k=${await chavePainel(env)}`;
}

export async function rotaApp(request, env, url) {
  if (url.pathname === '/app/icone-180.png') return png(ICONE_180);
  if (url.pathname === '/app/icone-192.png') return png(ICONE_192);
  if (url.pathname === '/app/icone-512.png') return png(ICONE_512);

  const k = url.searchParams.get('k') || '';
  const acesso = await resolverAcesso(env, k);
  if (!acesso) return new Response('Acesso negado. Peça o link ao responsável.', { status: 403 });

  if (url.pathname === '/app/manifest.webmanifest') {
    return new Response(
      JSON.stringify({
        name: 'Controle de Gastos',
        short_name: 'Gastos',
        start_url: `/app?k=${k}`,
        scope: '/app',
        display: 'standalone',
        background_color: '#0B1020',
        theme_color: '#0B1020',
        lang: 'pt-BR',
        icons: [
          { src: '/app/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/app/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      }),
      { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store' } },
    );
  }

  // Informativo: /app/informativo?k=&periodo=dia|semana[&formato=texto|voz]
  if (url.pathname === '/app/informativo') {
    const inf = await gerarInformativo(env, acesso.conta, url.searchParams.get('periodo') === 'semana' ? 'semana' : 'dia');
    const formato = url.searchParams.get('formato');
    if (formato === 'voz' || formato === 'texto') {
      return new Response(formato === 'voz' ? paraVoz(inf.texto) : inf.texto.replace(/\*/g, ''), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    return json(inf);
  }

  if (url.pathname === '/app/registrar' && request.method === 'POST') {
    const formato = url.searchParams.get('formato'); // texto | voz (Siri) | JSON (padrão)
    const responder = (resposta, extra = {}, status = 200) =>
      formato === 'texto' || formato === 'voz'
        ? new Response(formato === 'voz' ? paraVoz(resposta) : String(resposta).replace(/\*/g, ''), { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
        : json({ resposta, ...extra }, status);

    let m;
    try {
      m = await lerPedido(request);
    } catch (e) {
      return responder('⚠️ ' + (e?.message || 'Pedido inválido.'), { ok: false }, 400);
    }
    if ((m.tipo === 'foto' || m.tipo === 'pdf' || m.tipo === 'audio') && !m.data) return responder('⚠️ Arquivo vazio.', { ok: false }, 400);

    try {
      const montado = await montarApp(env, m);
      if (montado.resposta) return responder(montado.resposta, { ok: true });
      if (!(await consumirCota(env, acesso))) {
        return responder(`⚠️ Limite de ${acesso.limite} registros por dia atingido no modo de teste. Volte amanhã!`, { ok: false, limite: true }, 429);
      }
      const resposta = await processar(env, acesso.dono, montado.partes, montado.origem, montado.extra);
      return responder(resposta, { ok: true });
    } catch (e) {
      console.error('Erro no app: ' + (e?.message || e));
      if (temporario(e)) {
        try {
          await enfileirar(env, { canal: 'app', destino: 'app', dono: acesso.dono, mensagem: m });
          return responder('⏳ Recebi! A IA está ocupada agora — vou registrar sozinho em alguns minutos. O gasto vai aparecer na lista.', { ok: true, pendente: true });
        } catch (e2) {
          console.error('Falha ao enfileirar (app): ' + (e2?.message || e2));
        }
      }
      return responder('⚠️ Tive um problema para processar. Tente de novo em instantes.', { ok: false }, 500);
    }
  }

  if (url.pathname === '/app' || url.pathname === '/app/') {
    return new Response(PAGINA.replaceAll('__K__', k).replaceAll('__NOME__', acesso.tipo === 'dono' ? '' : acesso.nome.replace(/[<>&"']/g, '')), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' },
    });
  }
  return new Response('Não encontrado', { status: 404 });
}
