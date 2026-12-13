// Informativo diário e semanal — calculado direto do banco, sem IA (rápido e sem gastar cota).
//   dia:    hoje × ontem
//   semana: últimos 7 dias (hoje incluso) × os 7 dias anteriores
// Sempre traz também o acumulado do mês e a projeção no ritmo atual.

import { buscarGastos } from './db.js';
import { hojeISO } from './util.js';

const NOMES = {
  alimentacao: 'Alimentação', mercado: 'Mercado', transporte: 'Transporte', combustivel: 'Combustível', saude: 'Saúde',
  moradia: 'Moradia', contas: 'Contas', lazer: 'Lazer', educacao: 'Educação', vestuario: 'Vestuário', servicos: 'Serviços',
  pets: 'Pets', outros: 'Outros',
};
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const brl = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const somar = (l) => Math.round(l.reduce((s, g) => s + Number(g.valor), 0) * 100) / 100;

function deslocar(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + dias));
  return t.toISOString().slice(0, 10);
}
const ddmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export async function gerarInformativo(env, conta, periodo = 'dia', hoje = hojeISO()) {
  const semana = periodo === 'semana';
  const inicio = semana ? deslocar(hoje, -6) : hoje;
  const inicioAnt = semana ? deslocar(hoje, -13) : deslocar(hoje, -1);
  const fimAnt = deslocar(inicio, -1);
  const inicioMes = hoje.slice(0, 8) + '01';
  const desde = inicioAnt < inicioMes ? inicioAnt : inicioMes;

  const todos = await buscarGastos(env, conta, { inicio: desde, fim: hoje, limite: 5000 });
  const atual = todos.filter((g) => g.data >= inicio && g.data <= hoje);
  const anterior = todos.filter((g) => g.data >= inicioAnt && g.data <= fimAnt);
  const doMes = todos.filter((g) => g.data >= inicioMes && g.data <= hoje);

  const total = somar(atual);
  const totalAnt = somar(anterior);
  const variacao = totalAnt ? Math.round(((total - totalAnt) / totalAnt) * 100) : null;

  const porCat = {};
  for (const g of atual) porCat[g.categoria] = (porCat[g.categoria] || 0) + Number(g.valor);
  const categorias = Object.entries(porCat)
    .map(([categoria, v]) => ({ categoria, nome: NOMES[categoria] || 'Outros', total: Math.round(v * 100) / 100, pct: total ? Math.round((v / total) * 100) : 0 }))
    .sort((a, b) => b.total - a.total);
  const maior = atual.slice().sort((a, b) => Number(b.valor) - Number(a.valor))[0] || null;

  const [ano, mes, diaHoje] = hoje.split('-').map(Number);
  const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const totalMes = somar(doMes);
  const projecao = Math.round((totalMes / diaHoje) * diasNoMes * 100) / 100;

  // Texto pronto (Telegram, app e Siri — a Siri recebe a versão sem emojis)
  const titulo = semana ? `📅 *Resumo da semana* (${ddmm(inicio)} a ${ddmm(hoje)})` : `📅 *Resumo de hoje* (${ddmm(hoje)})`;
  const linhas = [titulo, ''];
  if (!atual.length) {
    linhas.push(semana ? 'Nenhum gasto registrado nos últimos 7 dias.' : 'Nenhum gasto registrado hoje. 👏');
  } else {
    linhas.push(`💰 Total: *${brl(total)}* em ${atual.length} ${atual.length === 1 ? 'lançamento' : 'lançamentos'}`);
    if (variacao !== null) {
      const ref = semana ? 'semana anterior' : 'ontem';
      linhas.push(variacao === 0 ? `➖ Igual a ${ref}` : `${variacao > 0 ? '🔺' : '🔻'} ${Math.abs(variacao)}% ${variacao > 0 ? 'a mais' : 'a menos'} que ${ref} (${brl(totalAnt)})`);
    }
    if (semana) linhas.push(`📊 Média: ${brl(total / 7)} por dia`);
    linhas.push('', '*Por categoria:*');
    for (const c of categorias.slice(0, 4)) linhas.push(`• ${c.nome}: ${brl(c.total)} (${c.pct}%)`);
    if (categorias.length > 4) linhas.push(`• Outras ${categorias.length - 4}: ${brl(categorias.slice(4).reduce((s, c) => s + c.total, 0))}`);
    if (maior) linhas.push('', `🏷️ Maior gasto: ${brl(maior.valor)} — ${maior.estabelecimento || maior.descricao || NOMES[maior.categoria] || 'sem nome'} (${ddmm(maior.data)})`);
  }
  linhas.push('', `🗓️ ${MESES[mes - 1][0].toUpperCase() + MESES[mes - 1].slice(1)}: ${brl(totalMes)} até agora • projeção ${brl(projecao)}`);

  return {
    periodo: semana ? 'semana' : 'dia',
    inicio,
    fim: hoje,
    total,
    lancamentos: atual.length,
    anterior: totalAnt,
    variacao,
    categorias,
    maior: maior && { valor: Number(maior.valor), estabelecimento: maior.estabelecimento || maior.descricao || null, data: maior.data, categoria: maior.categoria },
    mes: { total: totalMes, projecao },
    texto: linhas.join('\n'),
  };
}
