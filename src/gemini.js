// Chamada à API do Gemini (REST)

export async function gerar(env, corpo) {
  const modelo = env.GEMINI_MODEL || 'gemini-3.8-flash';
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(corpo),
    },
  );
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${await r.text()}`);

  const dados = await r.json();
  const conteudo = dados.candidates?.[0]?.content;
  if (!conteudo) throw new Error('Gemini sem resposta: ' + JSON.stringify(dados).slice(0, 500));
  if (!conteudo.role) conteudo.role = 'model';
  return conteudo;
}
