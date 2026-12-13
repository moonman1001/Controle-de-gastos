// NFC-e pelo link do QR Code: o usuário escaneia o QR Code do cupom com a câmera e manda o link.
// O bot baixa a página oficial da SEFAZ (qualquer estado), extrai o texto e a IA lê os dados.
// A chave de acesso (44 dígitos) identifica a nota — serve para detectar cupom repetido.

const ESTADOS = {
  11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB',
  26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS',
  51: 'MT', 52: 'GO', 53: 'DF',
};

// Encontra um link de consulta de NFC-e na mensagem (só domínios do governo: *.gov.br)
export function linkNfce(texto) {
  for (const m of String(texto || '').matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    try {
      const u = new URL(m[0].replace(/[).,;]+$/, ''));
      const ehGoverno = u.hostname.endsWith('.gov.br');
      const temChave = /\d{44}/.test(decodeURIComponent(u.search));
      if (ehGoverno && temChave) return u.toString();
    } catch {}
  }
  return null;
}

export function chaveDoLink(url) {
  return (decodeURIComponent(url).match(/\d{44}/) || [])[0] || null;
}

// O que dá para saber só pela chave: estado, ano/mês de emissão e CNPJ do emitente
export function resumoChave(chave) {
  if (!chave) return null;
  const cnpj = chave.slice(6, 20);
  return {
    uf: ESTADOS[Number(chave.slice(0, 2))] || chave.slice(0, 2),
    ano_mes: `20${chave.slice(2, 4)}-${chave.slice(4, 6)}`,
    cnpj: `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`,
  };
}

function htmlParaTexto(html) {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

async function baixar(url) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`SEFAZ respondeu ${r.status}`);
  return { html: await r.text(), final: r.url || url };
}

// Endereços a tentar, em ordem. O www.sefaz.rs.gov.br recusa conexões vindas do Cloudflare (525/520);
// o portal SVRS (dfe-portal.svrs.rs.gov.br) mostra a mesma nota com o mesmo parâmetro p e funciona.
function enderecos(url) {
  const u = new URL(url);
  const p = u.searchParams.get('p') || (decodeURIComponent(u.search).match(/p=([^&]+)/) || [])[1];
  const svrs = p ? `https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${p}` : null;
  const lista = /(^|\.)sefaz\.rs\.gov\.br$/i.test(u.hostname) ? [svrs, url] : [url, svrs];
  return [...new Set(lista.filter(Boolean))];
}

// Baixa a página da nota e devolve o texto (segue um iframe do mesmo governo, se houver)
export async function consultarNfce(url) {
  let html, final, ultimoErro;
  for (const tentativa of enderecos(url)) {
    try {
      ({ html, final } = await baixar(tentativa));
      break;
    } catch (e) {
      ultimoErro = e;
      console.error(`NFC-e: ${new URL(tentativa).hostname} falhou (${e?.message || e})`);
    }
  }
  if (!html) throw ultimoErro || new Error('SEFAZ indisponível');
  let texto = htmlParaTexto(html);
  const iframe = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (iframe && !/R\$|Valor\s+(a\s+)?pag/i.test(texto)) {
    const src = new URL(iframe[1].replace(/&amp;/g, '&'), final);
    if (src.hostname.endsWith('.gov.br')) texto = htmlParaTexto((await baixar(src.toString())).html);
  }
  if (texto.length < 80 || !/\d+,\d{2}/.test(texto)) throw new Error('página da SEFAZ sem os dados da nota');
  return texto.slice(0, 12000);
}

// Monta a mensagem para a IA (ou uma resposta direta, se a SEFAZ não abrir)
export async function montarNfce(link, textoUsuario) {
  const chave = chaveDoLink(link);
  try {
    const pagina = await consultarNfce(link);
    const observacao = textoUsuario.replace(link, '').trim();
    return {
      origem: 'nfce',
      extra: { nfce: { chave, url: link } },
      partes: [
        {
          text:
            'O usuário enviou o link do QR Code de uma NFC-e (cupom fiscal). Abaixo está o texto da página OFICIAL da SEFAZ. ' +
            'Registre UM gasto com: estabelecimento (nome fantasia ou razão social do emitente), data de EMISSÃO da nota (YYYY-MM-DD), ' +
            'valor total efetivamente pago ("Valor a pagar"/"Valor pago", já com descontos), forma de pagamento e os itens (nome, quantidade, valor). ' +
            'Escolha a categoria pelos itens e pelo estabelecimento.' +
            (observacao ? ` Observação do usuário: "${observacao}".` : '') +
            `\n\n--- PÁGINA DA SEFAZ ---\n${pagina}`,
        },
      ],
    };
  } catch (e) {
    console.error('NFC-e: ' + (e?.message || e));
    const r = resumoChave(chave);
    return {
      resposta:
        `⚠️ Não consegui abrir essa nota no site da SEFAZ agora (${e?.message || 'erro'}).` +
        (r ? `\nPela chave: emitida em ${r.ano_mes} (${r.uf}), CNPJ ${r.cnpj}.` : '') +
        '\nMande a *foto do cupom* que eu registro por ela, ou tente o link de novo mais tarde.',
    };
  }
}
