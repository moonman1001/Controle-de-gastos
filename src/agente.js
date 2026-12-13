// O "cérebro" do bot: Gemini + ferramentas (function calling)
// Serve para foto de recibo, áudio e texto — a IA decide qual ferramenta usar.

import { gerar } from './gemini.js';
import { apagarGasto, atualizarGasto, buscarGastos, gastoPorHash, gastoPorId, gastosParecidos, inserirGasto, ultimoGasto } from './db.js';
import { linkComprovante, salvarComprovante } from './storage.js';
import { pastaDe } from './acesso.js';
import { contaDe, diaDaSemana, hojeISO, moeda } from './util.js';

const CATEGORIAS = [
  'alimentacao', 'mercado', 'transporte', 'combustivel', 'saude', 'moradia',
  'contas', 'lazer', 'educacao', 'vestuario', 'servicos', 'pets', 'outros',
];

const FORMAS = ['pix', 'credito', 'debito', 'dinheiro', 'boleto', 'outro'];

const FERRAMENTAS = [
  {
    name: 'registrar_gasto',
    description: 'Registra um novo gasto (de recibo, cupom, nota fiscal, áudio ou texto).',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: { type: 'STRING', description: 'Data da compra no formato YYYY-MM-DD. Use a do recibo; se não houver, hoje.' },
        estabelecimento: { type: 'STRING', description: 'Nome da loja/empresa.' },
        descricao: { type: 'STRING', description: 'Descrição curta do gasto.' },
        categoria: { type: 'STRING', enum: CATEGORIAS },
        valor: { type: 'NUMBER', description: 'Valor TOTAL pago em reais (ex.: 45.90).' },
        forma_pagamento: { type: 'STRING', enum: FORMAS },
        forcar: {
          type: 'BOOLEAN',
          description: 'true SOMENTE se o usuário pediu explicitamente para registrar mesmo parecendo repetido (ex.: legenda "registrar mesmo assim").',
        },
        itens: {
          type: 'ARRAY',
          description: 'Itens do cupom, se legíveis.',
          items: {
            type: 'OBJECT',
            properties: {
              nome: { type: 'STRING' },
              quantidade: { type: 'NUMBER' },
              valor: { type: 'NUMBER' },
            },
          },
        },
      },
      required: ['valor', 'categoria'],
    },
  },
  {
    name: 'consultar_gastos',
    description: 'Calcula totais de um período: total geral, quantidade, total por categoria e maiores gastos.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data_inicio: { type: 'STRING', description: 'YYYY-MM-DD' },
        data_fim: { type: 'STRING', description: 'YYYY-MM-DD' },
        categoria: { type: 'STRING', enum: CATEGORIAS },
      },
      required: ['data_inicio', 'data_fim'],
    },
  },
  {
    name: 'listar_gastos',
    description: 'Lista gastos individuais (com ID), mais recentes primeiro.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data_inicio: { type: 'STRING', description: 'YYYY-MM-DD' },
        data_fim: { type: 'STRING', description: 'YYYY-MM-DD' },
        categoria: { type: 'STRING', enum: CATEGORIAS },
        limite: { type: 'INTEGER', description: 'Máximo de itens (padrão 10, máx. 50).' },
      },
    },
  },
  {
    name: 'ver_comprovante',
    description: 'Devolve um link temporário (10 min) para ver a foto/PDF do recibo guardado de um gasto.',
    parameters: {
      type: 'OBJECT',
      properties: { id: { type: 'INTEGER', description: 'ID do gasto.' } },
      required: ['id'],
    },
  },
  {
    name: 'apagar_gasto',
    description: 'Apaga um gasto pelo ID, ou o último registrado.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'INTEGER' },
        ultimo: { type: 'BOOLEAN', description: 'true para apagar o último gasto registrado.' },
      },
    },
  },
  {
    name: 'corrigir_gasto',
    description: 'Corrige campos de um gasto já registrado.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'INTEGER' },
        data: { type: 'STRING' },
        estabelecimento: { type: 'STRING' },
        descricao: { type: 'STRING' },
        categoria: { type: 'STRING', enum: CATEGORIAS },
        valor: { type: 'NUMBER' },
        forma_pagamento: { type: 'STRING', enum: FORMAS },
      },
      required: ['id'],
    },
  },
];

function instrucoes() {
  return `Você é um assistente de controle de gastos pessoais (o usuário fala com você pelo Telegram ou WhatsApp). Responda sempre em português do Brasil.
Hoje é ${diaDaSemana()}, ${hojeISO()} (fuso de Brasília). Valores em reais (R$).

Regras:
- Foto/PDF de recibo, cupom ou nota fiscal: leia com atenção e chame registrar_gasto com o valor TOTAL efetivamente pago (após descontos). Use a data impressa; se não houver, hoje.
- Se a imagem estiver ilegível ou não for um comprovante, NÃO invente valores: peça outra foto.
- Áudio ou texto descrevendo um gasto ("gastei 30 no almoço"): registre. Se faltar o valor, pergunte.
- Perguntas sobre gastos ("quanto gastei esse mês?", "e com mercado?"): converta o período em datas e use consultar_gastos ou listar_gastos. Nunca chute números: use sempre as ferramentas.
- "Mostra a nota 12", "ver recibo do Zaffari": use ver_comprovante (descubra o ID com listar_gastos se preciso) e mande o link.
- "Apaga o último", "apagar 12", "o valor certo era 50": use apagar_gasto ou corrigir_gasto.
- Se o resultado trouxer aviso_possivel_repetido, aviso_valor_alto ou nao_registrado, siga a orientação dele na resposta.
- Após registrar, confirme em poucas linhas: ✅ valor, estabelecimento, categoria, data e o ID, com a dica "para desfazer, mande: apagar <ID>".
- Seja breve. Use *negrito* com um asterisco de cada lado, sem tabelas Markdown.
- Além de foto, PDF, áudio e texto, o usuário pode mandar o LINK do QR Code da NFC-e (escaneado com a câmera): os dados vêm direto da SEFAZ e são os mais precisos.
- Se a mensagem não tiver relação com gastos, explique em uma frase o que você sabe fazer.`;
}

async function executar(env, telefone, origem, nome, args, anexo) {
  const conta = contaDe(env, telefone); // WhatsApp + Telegram = mesma conta
  switch (nome) {
    case 'registrar_gasto': {
      const valor = Math.round(Number(args.valor) * 100) / 100;
      if (!Number.isFinite(valor) || valor <= 0) return { erro: 'Valor inválido.' };
      const data = /^\d{4}-\d{2}-\d{2}$/.test(args.data || '') ? args.data : hojeISO();

      // 1) Mesmo arquivo já registrado antes (vale só para a 1ª nota desta mensagem;
      //    um recibo com várias compras pode gerar mais de um gasto na mesma mensagem)
      if (anexo && anexo.hash === undefined) anexo.hash = await sha256(anexo.data);
      if (anexo && anexo.caminho === undefined && !args.forcar) {
        const existente = await gastoPorHash(env, conta, anexo.hash);
        if (existente) {
          return {
            nao_registrado: true,
            motivo: anexo.link ? 'Esta mesma NFC-e (mesma chave de acesso) já foi registrada.' : 'Este mesmo recibo/arquivo já foi registrado.',
            gasto_existente: existente,
            orientacao: 'Avise que NÃO registrou por ser repetido, cite o ID existente. Se for outra compra, o usuário pode reenviar com a legenda "registrar mesmo assim".',
          };
        }
      }
      // 2) Mesmo valor na mesma data: registra, mas avisa
      const parecidos = args.forcar ? [] : await gastosParecidos(env, conta, valor, data);
      // Guarda a foto/PDF uma vez por mensagem (um recibo pode gerar mais de um gasto)
      if (anexo && anexo.caminho === undefined && anexo.link) {
        anexo.caminho = `url:${anexo.link}`; // "Ver nota" abre a página oficial da SEFAZ
      } else if (anexo && anexo.caminho === undefined) {
        try {
          anexo.caminho = await salvarComprovante(env, anexo, pastaDe(telefone));
        } catch (e) {
          console.error('Falha ao guardar comprovante: ' + e.message);
          anexo.caminho = null;
        }
      }
      const registro = await inserirGasto(env, {
        telefone,
        comprovante: anexo?.caminho || null,
        data,
        hash_arquivo: anexo?.hash || null,
        estabelecimento: args.estabelecimento || null,
        descricao: args.descricao || null,
        categoria: CATEGORIAS.includes(args.categoria) ? args.categoria : 'outros',
        valor,
        forma_pagamento: FORMAS.includes(args.forma_pagamento) ? args.forma_pagamento : null,
        itens: Array.isArray(args.itens) && args.itens.length ? args.itens : null,
        origem,
      });
      const resultado = { ok: true, gasto: registro };
      if (parecidos.length) {
        resultado.aviso_possivel_repetido = {
          parecidos,
          orientacao: `Avise com ⚠️ que já existe gasto de mesmo valor nessa data (IDs ${parecidos.map((g) => g.id).join(', ')}). Se for repetido, basta mandar "apagar ${registro.id}".`,
        };
      }
      const limite = Number(env.VALOR_ALERTA || 500);
      if (valor >= limite) {
        resultado.aviso_valor_alto = `Valor alto (≥ R$ ${limite}). Destaque o valor com ⚠️ e peça para conferir; se estiver errado: "corrige o valor do ${registro.id} para X".`;
      }
      return resultado;
    }

    case 'consultar_gastos': {
      const linhas = await buscarGastos(env, conta, {
        inicio: args.data_inicio,
        fim: args.data_fim,
        categoria: args.categoria,
        limite: 10000,
      });
      const total = linhas.reduce((s, g) => s + Number(g.valor), 0);
      const porCategoria = {};
      for (const g of linhas) porCategoria[g.categoria] = (porCategoria[g.categoria] || 0) + Number(g.valor);
      const categorias = Object.entries(porCategoria)
        .sort((a, b) => b[1] - a[1])
        .map(([categoria, v]) => ({ categoria, total: moeda(v) }));
      const maiores = [...linhas]
        .sort((a, b) => Number(b.valor) - Number(a.valor))
        .slice(0, 5)
        .map((g) => ({ id: g.id, data: g.data, estabelecimento: g.estabelecimento, valor: moeda(g.valor) }));
      return {
        periodo: { inicio: args.data_inicio, fim: args.data_fim },
        total: moeda(total),
        quantidade: linhas.length,
        por_categoria: categorias,
        maiores_gastos: maiores,
      };
    }

    case 'listar_gastos': {
      const limite = Math.min(Math.max(Number(args.limite) || 10, 1), 50);
      const linhas = await buscarGastos(env, conta, {
        inicio: args.data_inicio,
        fim: args.data_fim,
        categoria: args.categoria,
        limite,
      });
      return {
        gastos: linhas.map((g) => ({
          id: g.id,
          data: g.data,
          estabelecimento: g.estabelecimento,
          descricao: g.descricao,
          categoria: g.categoria,
          valor: moeda(g.valor),
        })),
      };
    }

    case 'ver_comprovante': {
      const g = await gastoPorId(env, conta, args.id);
      if (!g) return { erro: `Gasto ${args.id} não encontrado.` };
      if (!g.comprovante) return { erro: `O gasto ${args.id} não tem foto ou PDF guardado.` };
      return { id: g.id, estabelecimento: g.estabelecimento, link: await linkComprovante(env, g.comprovante, 600), validade: '10 minutos' };
    }

    case 'apagar_gasto': {
      let id = args.id;
      if (!id && args.ultimo) id = (await ultimoGasto(env, conta))?.id;
      if (!id) return { erro: 'Nenhum gasto encontrado para apagar.' };
      const apagado = await apagarGasto(env, conta, id);
      return apagado ? { ok: true, apagado } : { erro: `Gasto ${id} não encontrado.` };
    }

    case 'corrigir_gasto': {
      const { id, ...resto } = args;
      const campos = {};
      for (const k of ['data', 'estabelecimento', 'descricao', 'categoria', 'valor', 'forma_pagamento']) {
        if (resto[k] !== undefined && resto[k] !== null && resto[k] !== '') campos[k] = resto[k];
      }
      if (campos.categoria && !CATEGORIAS.includes(campos.categoria)) delete campos.categoria;
      if (!Object.keys(campos).length) return { erro: 'Nada para corrigir.' };
      const atualizado = await atualizarGasto(env, conta, id, campos);
      return atualizado ? { ok: true, gasto: atualizado } : { erro: `Gasto ${id} não encontrado.` };
    }

    default:
      return { erro: `Ferramenta desconhecida: ${nome}` };
  }
}

export async function processar(env, telefone, partes, origem, extra = {}) {
  const contents = [{ role: 'user', parts: partes }];
  const inicio = Date.now();
  // Foto ou PDF de recibo: guardado junto com o gasto, se ele for registrado
  // NFC-e por link: a chave de acesso identifica a nota e o link da SEFAZ fica como comprovante
  let anexo = null;
  if (origem === 'foto' || origem === 'pdf') anexo = { ...(partes.find((p) => p.inlineData)?.inlineData || {}) };
  else if (extra?.nfce?.chave) anexo = { hash: `nfce:${extra.nfce.chave}`, link: extra.nfce.url };

  for (let volta = 0; volta < 6; volta++) {
    const resposta = await gerar(env, {
      systemInstruction: { parts: [{ text: instrucoes() }] },
      contents,
      tools: [{ functionDeclarations: FERRAMENTAS }],
    }, inicio);
    contents.push(resposta); // devolve exatamente o que o modelo mandou (inclui thought signatures)

    const chamadas = (resposta.parts || []).filter((p) => p.functionCall);
    if (!chamadas.length) {
      const texto = (resposta.parts || [])
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join('')
        .trim();
      return texto || 'Não consegui entender. Pode repetir?';
    }

    const resultados = [];
    for (const p of chamadas) {
      const { name, args, id } = p.functionCall;
      let resultado;
      try {
        resultado = await executar(env, telefone, origem, name, args || {}, anexo && (anexo.data || anexo.link) ? anexo : null);
      } catch (e) {
        console.error(`Erro na ferramenta ${name}:`, e);
        resultado = { erro: 'Falha ao acessar o banco de dados.' };
      }
      resultados.push({ functionResponse: { ...(id ? { id } : {}), name, response: resultado } });
    }
    contents.push({ role: 'user', parts: resultados });
  }

  return 'Essa demorou mais do que o esperado. Pode tentar de novo?';
}

// Usado pela página /status: uma chamada real ao Gemini com as ferramentas, sem gravar nada
export async function testarAgente(env) {
  const resposta = await gerar(env, {
    systemInstruction: { parts: [{ text: instrucoes() }] },
    contents: [{ role: 'user', parts: [{ text: 'oi' }] }],
    tools: [{ functionDeclarations: FERRAMENTAS }],
  });
  const partes = resposta.parts || [];
  const chamada = partes.find((p) => p.functionCall);
  if (chamada) return `chamou ${chamada.functionCall.name}`;
  return partes.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim() || '(sem texto)';
}

async function sha256(texto) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
