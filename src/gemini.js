// Chamada à API do Gemini (REST) com tempo limite e modelos reserva.
// Se um modelo estiver sobrecarregado (429/500/503), lento ou indisponível (404),
// tenta o próximo da lista GEMINI_MODELOS.

const PADRAO = 'gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.8-flash,gemini-3.7-flash';
const TEMPO_POR_TENTATIVA_MS = 12000;
const TEMPO_TOTAL_MS = 25000; // o Worker tem ~30 s para processar cada mensagem

function modelos(env) {
  // Os configurados primeiro; os reservas padrão sempre no fim (sem repetir)
  const lista = `${env.GEMINI_MODELOS || env.GEMINI_MODEL || ''},${PADRAO}`
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return [...new Set(lista)];
}

export async function gerar(env, corpo, inicio = Date.now()) {
  const chave = (env.GEMINI_API_KEY || '').trim();
  const erros = [];

  for (const modelo of modelos(env)) {
    const restante = TEMPO_TOTAL_MS - (Date.now() - inicio);
    if (restante < 2000) break;

    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), Math.min(TEMPO_POR_TENTATIVA_MS, restante));
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave },
          body: JSON.stringify(corpo),
          signal: controle.signal,
        },
      );
      if (!r.ok) {
        const texto = await r.text();
        erros.push(`${modelo}: ${r.status}`);
        if ([404, 429, 500, 502, 503, 504].includes(r.status)) continue; // tenta o próximo
        throw new Error(`Gemini ${modelo} ${r.status}: ${texto.slice(0, 300)}`);
      }
      const dados = await r.json();
      const conteudo = dados.candidates?.[0]?.content;
      if (!conteudo) {
        erros.push(`${modelo}: sem conteúdo`);
        continue;
      }
      if (!conteudo.role) conteudo.role = 'model';
      return conteudo;
    } catch (e) {
      if (e.name === 'AbortError') {
        erros.push(`${modelo}: tempo esgotado`);
        continue;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Gemini indisponível — ' + erros.join('; '));
}
