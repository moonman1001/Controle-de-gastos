// Páginas públicas exigidas pela Meta para publicar o app

const estilo = `
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.6;color:#1f2937}
  h1{font-size:1.6rem;margin-bottom:.25rem} h2{font-size:1.15rem;margin-top:2rem}
  .data{color:#6b7280;font-size:.9rem} a{color:#2563eb}
`;

function pagina(titulo, corpo) {
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titulo} — Controle de Gastos</title><style>${estilo}</style></head>
<body>${corpo}</body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

export function politicaDePrivacidade() {
  return pagina(
    'Política de Privacidade',
    `<h1>Política de Privacidade</h1>
<p class="data">Controle de Gastos — última atualização: 12/12/2026</p>

<p>O Controle de Gastos é um assistente pessoal de uso privado, acessado pelo WhatsApp, que registra despesas a partir de fotos de recibos, áudios e mensagens de texto. Ele atende apenas números previamente autorizados pelo responsável.</p>

<h2>Quais dados são coletados</h2>
<ul>
  <li>Número de telefone de quem envia a mensagem (usado para identificar os gastos de cada pessoa).</li>
  <li>Conteúdo enviado ao assistente: fotos e PDFs de recibos, mensagens de voz e textos.</li>
  <li>Dados extraídos dessas mensagens: data, estabelecimento, valor, categoria, forma de pagamento e itens da compra.</li>
</ul>

<h2>Como os dados são usados</h2>
<p>Os dados servem exclusivamente para registrar e consultar os gastos do próprio usuário. Não há uso para publicidade, venda ou compartilhamento comercial.</p>

<h2>Com quem os dados são compartilhados</h2>
<ul>
  <li><strong>Meta (WhatsApp Business Platform):</strong> transporte das mensagens.</li>
  <li><strong>Google (Gemini API):</strong> leitura das imagens, PDFs e áudios para extrair as informações do gasto.</li>
  <li><strong>Supabase:</strong> armazenamento dos gastos registrados.</li>
  <li><strong>Cloudflare:</strong> hospedagem do serviço.</li>
</ul>
<p>Fotos e áudios não são guardados pelo serviço depois de processados; apenas os dados extraídos do gasto ficam armazenados.</p>

<h2>Retenção e exclusão</h2>
<p>Os gastos ficam guardados até que o usuário peça a exclusão. Para apagar um gasto, envie ao assistente "apagar &lt;número do gasto&gt;". Para apagar todos os seus dados, veja as <a href="/exclusao-de-dados">instruções de exclusão de dados</a>.</p>

<h2>Contato</h2>
<p>Dúvidas sobre esta política: patricioborges2012@gmail.com</p>`,
  );
}

export function exclusaoDeDados() {
  return pagina(
    'Exclusão de Dados',
    `<h1>Instruções de Exclusão de Dados</h1>
<p class="data">Controle de Gastos</p>
<p>Você pode excluir seus dados de duas formas:</p>
<ol>
  <li><strong>Pelo próprio WhatsApp:</strong> envie ao assistente "apagar &lt;número do gasto&gt;" para remover um registro, ou "apaga o último" para remover o mais recente.</li>
  <li><strong>Exclusão completa:</strong> envie um e-mail para patricioborges2012@gmail.com com o assunto "Excluir meus dados" informando o número de WhatsApp usado. Todos os registros ligados a esse número serão apagados em até 7 dias, e você receberá uma confirmação.</li>
</ol>
<p><a href="/privacidade">Voltar à Política de Privacidade</a></p>`,
  );
}
