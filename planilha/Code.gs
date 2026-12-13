/**
 * Controle de Gastos — Planilha + Painel (Google Sheets / Apps Script)
 *
 * Lê os gastos registrados pelo bot (Telegram/WhatsApp) no Supabase,
 * preenche a aba "Gastos" e monta a aba "Painel" com indicadores e gráficos.
 *
 * Primeiro uso:
 *   1. Extensões → Apps Script → cole este arquivo → Salvar.
 *   2. Recarregue a planilha → menu "💰 Controle de Gastos" → "Configurar conexão".
 *   3. Menu → "Atualizar agora". Para atualizar sozinho, use "Ativar atualização automática".
 */

// ───────────────────────────── Configuração visual ─────────────────────────────

const ABA_GASTOS = 'Gastos';
const ABA_PAINEL = 'Painel';
const FONTE = 'Inter';

const COR = {
  fundo: '#F7F8FA',
  primaria: '#1E293B',     // slate-800
  destaque: '#4F46E5',     // indigo-600
  texto: '#0F172A',
  textoSuave: '#64748B',
  borda: '#E2E8F0',
  branco: '#FFFFFF',
  zebra: '#F8FAFC',
};

// Cor de cada categoria (usada nos "chips" da tabela e nos gráficos)
const CATEGORIAS = {
  alimentacao: { nome: 'Alimentação', cor: '#F97316' },
  mercado:     { nome: 'Mercado',     cor: '#22C55E' },
  transporte:  { nome: 'Transporte',  cor: '#3B82F6' },
  combustivel: { nome: 'Combustível', cor: '#0EA5E9' },
  saude:       { nome: 'Saúde',       cor: '#EF4444' },
  moradia:     { nome: 'Moradia',     cor: '#8B5CF6' },
  contas:      { nome: 'Contas',      cor: '#A855F7' },
  lazer:       { nome: 'Lazer',       cor: '#EC4899' },
  educacao:    { nome: 'Educação',    cor: '#14B8A6' },
  vestuario:   { nome: 'Vestuário',   cor: '#F59E0B' },
  servicos:    { nome: 'Serviços',    cor: '#6366F1' },
  pets:        { nome: 'Pets',        cor: '#84CC16' },
  outros:      { nome: 'Outros',      cor: '#94A3B8' },
};

const PAGAMENTOS = { pix: 'Pix', credito: 'Crédito', debito: 'Débito', dinheiro: 'Dinheiro', boleto: 'Boleto', outro: 'Outro' };
const ORIGENS = { foto: '📷 Foto', audio: '🎤 Áudio', texto: '💬 Texto', pdf: '📄 PDF', nfce: '🧾 NFC-e' };

const CABECALHO = ['ID', 'Data', 'Estabelecimento', 'Descrição', 'Categoria', 'Valor', 'Pagamento', 'Registro', 'Canal', 'Criado em'];
const LARGURAS  = [60, 100, 220, 260, 130, 120, 110, 110, 100, 140];

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const FMT_MOEDA = '"R$" #,##0.00';
const FMT_DATA = 'dd/mm/yyyy';
const FMT_DATAHORA = 'dd/mm/yyyy HH:mm';

// ───────────────────────────── Menu ─────────────────────────────

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('💰 Controle de Gastos')
    .addItem('📊 Abrir painel', 'abrirPainel')
    .addItem('Atualizar agora', 'atualizarTudo')
    .addSeparator()
    .addItem('Configurar conexão', 'configurarConexao')
    .addItem('Ativar atualização automática', 'ativarAtualizacaoAutomatica')
    .addItem('Desativar atualização automática', 'desativarAtualizacaoAutomatica')
    .addToUi();
}

function configurarConexao() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();

  const url = ui.prompt('Supabase — URL do projeto', 'Ex.: https://xxxx.supabase.co', ui.ButtonSet.OK_CANCEL);
  if (url.getSelectedButton() !== ui.Button.OK) return;
  const chave = ui.prompt('Supabase — Secret key', 'Cole a chave sb_secret_... (fica guardada só neste script)', ui.ButtonSet.OK_CANCEL);
  if (chave.getSelectedButton() !== ui.Button.OK) return;

  props.setProperty('SUPABASE_URL', url.getResponseText().trim().replace(/\/+$/, ''));
  props.setProperty('SUPABASE_KEY', chave.getResponseText().trim());

  try {
    buscarGastos_();
    ui.alert('✅ Conexão OK. Agora use "Atualizar agora".');
  } catch (e) {
    ui.alert('❌ Não consegui conectar: ' + e.message);
  }
}

// A cada 5 min só CONFERE o banco; a planilha é reconstruída apenas se algo mudou
function ativarAtualizacaoAutomatica() {
  desativarAtualizacaoAutomatica();
  ScriptApp.newTrigger('atualizarSeMudou').timeBased().everyMinutes(5).create();
  SpreadsheetApp.getActive().toast('A planilha será atualizada sempre que houver um gasto novo, apagado ou corrigido.', '💰 Controle de Gastos');
}

function desativarAtualizacaoAutomatica() {
  ScriptApp.getProjectTriggers()
    .filter((t) => ['atualizarTudo', 'atualizarSeMudou'].indexOf(t.getHandlerFunction()) !== -1)
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

function assinatura_(gastos) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(gastos));
  return Utilities.base64Encode(bytes);
}

function atualizarSeMudou() {
  const gastos = buscarGastos_();
  const props = PropertiesService.getScriptProperties();
  const nova = assinatura_(gastos);
  if (props.getProperty('ULTIMA_ASSINATURA') === nova) return; // nada mudou: não mexe na planilha
  montarTudo_(gastos);
}

// ───────────────────────────── Painel (HTML) ─────────────────────────────
// Painel.html é o mesmo painel do bot, lendo o Supabase em tempo real.

function abrirPainel() {
  const html = HtmlService.createHtmlOutputFromFile('Painel').setWidth(1280).setHeight(860);
  SpreadsheetApp.getUi().showModalDialog(html, 'Controle de Gastos');
}

// Também funciona como aplicativo da web (Implantar → Nova implantação → App da Web → acesso: "Somente eu").
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Painel')
    .setTitle('Controle de Gastos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function painelDados() {
  return JSON.stringify({ gastos: buscarGastos_() });
}

function painelApagar(id) {
  id = Number(id);
  if (!Number.isInteger(id)) throw new Error('ID inválido');
  const { url, headers } = conexao_();
  headers.Prefer = 'return=representation';
  const resp = UrlFetchApp.fetch(url + '/rest/v1/gastos?id=eq.' + id, { method: 'delete', headers: headers, muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) throw new Error('Supabase ' + resp.getResponseCode());
  if (!JSON.parse(resp.getContentText()).length) throw new Error('Gasto não encontrado');
  try { atualizarTudo(); } catch (e) {} // mantém as abas da planilha iguais ao banco
  return true;
}

// Link temporário (5 min) para a foto/PDF do recibo guardado pelo bot
function painelComprovante(id) {
  id = Number(id);
  const { url, headers } = conexao_();
  const r = UrlFetchApp.fetch(url + '/rest/v1/gastos?select=comprovante&id=eq.' + id, { headers: headers, muteHttpExceptions: true });
  const linha = JSON.parse(r.getContentText())[0];
  if (!linha || !linha.comprovante) throw new Error('Este gasto não tem foto ou PDF guardado.');
  if (linha.comprovante.indexOf('url:') === 0) return linha.comprovante.slice(4); // NFC-e: página da SEFAZ
  headers['Content-Type'] = 'application/json';
  const s = UrlFetchApp.fetch(url + '/storage/v1/object/sign/comprovantes/' + linha.comprovante,
    { method: 'post', headers: headers, payload: JSON.stringify({ expiresIn: 300 }), muteHttpExceptions: true });
  if (s.getResponseCode() !== 200) throw new Error('Storage ' + s.getResponseCode());
  return url + '/storage/v1' + JSON.parse(s.getContentText()).signedURL;
}

// ───────────────────────────── Dados ─────────────────────────────

function conexao_() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('SUPABASE_URL');
  const chave = props.getProperty('SUPABASE_KEY');
  if (!url || !chave) throw new Error('Conexão não configurada (menu → Configurar conexão).');
  const headers = { apikey: chave };
  if (chave.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + chave; // chave antiga (JWT)
  return { url: url, headers: headers };
}

function buscarGastos_() {
  const { url, headers } = conexao_();
  const campos = 'id,data,estabelecimento,descricao,categoria,valor,forma_pagamento,origem,telefone,criado_em,comprovante';
  const resp = UrlFetchApp.fetch(
    url + '/rest/v1/gastos?select=' + campos + '&telefone=not.like.conv:*&order=data.desc,id.desc&limit=10000', // só os seus (sem testadores)
    { headers: headers, muteHttpExceptions: true },
  );
  if (resp.getResponseCode() !== 200) {
    throw new Error('Supabase ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 200));
  }
  return JSON.parse(resp.getContentText());
}

function dataLocal_(iso) {
  // "2026-12-12" → Date sem deslocamento de fuso
  const p = String(iso).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

// ───────────────────────────── Atualização ─────────────────────────────

function atualizarTudo() {
  montarTudo_(buscarGastos_());
}

function montarTudo_(gastos) {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetLocale('pt_BR');
  ss.setSpreadsheetTimeZone('America/Sao_Paulo');

  montarAbaGastos_(ss, gastos);
  montarPainel_(ss, gastos);

  // Remove a aba padrão vazia ("Sheet1"/"Página1")
  ss.getSheets().forEach((a) => {
    if ([ABA_GASTOS, ABA_PAINEL].indexOf(a.getName()) === -1 && a.getLastRow() === 0 && a.getCharts().length === 0) ss.deleteSheet(a);
  });

  // Painel como primeira aba
  const painel = ss.getSheetByName(ABA_PAINEL);
  ss.setActiveSheet(painel);
  ss.moveActiveSheet(1);

  PropertiesService.getScriptProperties().setProperty('ULTIMA_ASSINATURA', assinatura_(gastos));
  try { ss.toast(gastos.length + ' gastos sincronizados.', '💰 Controle de Gastos', 4); } catch (e) {}
}

function obterAba_(ss, nome) {
  return ss.getSheetByName(nome) || ss.insertSheet(nome);
}

// ───────────────────────────── Aba "Gastos" ─────────────────────────────

function montarAbaGastos_(ss, gastos) {
  const sh = obterAba_(ss, ABA_GASTOS);
  sh.clear();
  sh.getBandings().forEach((b) => b.remove());
  if (sh.getFilter()) sh.getFilter().remove();
  sh.setHiddenGridlines(true);

  const linhas = gastos.map((g) => [
    g.id,
    dataLocal_(g.data),
    g.estabelecimento || '—',
    g.descricao || '',
    (CATEGORIAS[g.categoria] || CATEGORIAS.outros).nome,
    Number(g.valor),
    PAGAMENTOS[g.forma_pagamento] || '—',
    ORIGENS[g.origem] || g.origem || '—',
    String(g.telefone) === 'app' ? 'App' : String(g.telefone || '').indexOf('tg:') === 0 ? 'Telegram' : 'WhatsApp',
    g.criado_em ? new Date(g.criado_em) : '',
  ]);

  const nCol = CABECALHO.length;
  const total = Math.max(linhas.length, 1);

  // Tamanho da aba
  garantirTamanho_(sh, total + 1, nCol);

  // Cabeçalho
  const cab = sh.getRange(1, 1, 1, nCol);
  cab.setValues([CABECALHO])
    .setBackground(COR.primaria).setFontColor(COR.branco)
    .setFontWeight('bold').setFontFamily(FONTE).setFontSize(10)
    .setVerticalAlignment('middle').setHorizontalAlignment('left');
  sh.setRowHeight(1, 38);
  sh.setFrozenRows(1);

  if (linhas.length) {
    const corpo = sh.getRange(2, 1, linhas.length, nCol);
    corpo.setValues(linhas)
      .setFontFamily(FONTE).setFontSize(10).setFontColor(COR.texto)
      .setVerticalAlignment('middle');
    sh.setRowHeightsForced(2, linhas.length, 30);

    sh.getRange(2, 1, linhas.length, 1).setHorizontalAlignment('center').setFontColor(COR.textoSuave);
    sh.getRange(2, 2, linhas.length, 1).setNumberFormat(FMT_DATA).setHorizontalAlignment('center');
    sh.getRange(2, 6, linhas.length, 1).setNumberFormat(FMT_MOEDA).setHorizontalAlignment('right').setFontWeight('bold');
    sh.getRange(2, 5, linhas.length, 1).setHorizontalAlignment('center').setFontWeight('bold');
    sh.getRange(2, 7, linhas.length, 4).setHorizontalAlignment('center').setFontColor(COR.textoSuave);
    sh.getRange(2, 10, linhas.length, 1).setNumberFormat(FMT_DATAHORA);

    // Zebra + bordas finas
    sh.getRange(1, 1, linhas.length + 1, nCol)
      .applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
      .setHeaderRowColor(COR.primaria)
      .setFirstRowColor(COR.branco)
      .setSecondRowColor(COR.zebra);
    corpo.setBorder(null, null, true, null, null, true, COR.borda, SpreadsheetApp.BorderStyle.SOLID);

    // "Chips" de categoria com cor
    const regras = Object.keys(CATEGORIAS).map((k) =>
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo(CATEGORIAS[k].nome)
        .setBackground(clarear_(CATEGORIAS[k].cor, 0.82))
        .setFontColor(escurecer_(CATEGORIAS[k].cor, 0.25))
        .setRanges([sh.getRange(2, 5, linhas.length, 1)])
        .build(),
    );
    sh.setConditionalFormatRules(regras);

    sh.getRange(1, 1, linhas.length + 1, nCol).createFilter();
  }

  LARGURAS.forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setTabColor(COR.destaque);
}

// ───────────────────────────── Aba "Painel" ─────────────────────────────

function montarPainel_(ss, gastos) {
  const sh = obterAba_(ss, ABA_PAINEL);
  sh.getCharts().forEach((c) => sh.removeChart(c));
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.clear();
  sh.setHiddenGridlines(true);
  garantirTamanho_(sh, 60, 14);
  sh.getRange(1, 1, 60, 14).setBackground(COR.fundo).setFontFamily(FONTE).setFontColor(COR.texto);

  // Grade: coluna A estreita (margem) + 12 colunas iguais
  sh.setColumnWidth(1, 24);
  for (let c = 2; c <= 13; c++) sh.setColumnWidth(c, 92);
  sh.setColumnWidth(14, 24);

  const hoje = new Date();
  const iniMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const iniMesAnt = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const fimMesAnt = new Date(hoje.getFullYear(), hoje.getMonth(), 0);

  const doMes = gastos.filter((g) => dataLocal_(g.data) >= iniMes);
  const doMesAnt = gastos.filter((g) => { const d = dataLocal_(g.data); return d >= iniMesAnt && d <= fimMesAnt; });
  const soma = (arr) => arr.reduce((s, g) => s + Number(g.valor), 0);

  const totalMes = soma(doMes);
  const totalAnt = soma(doMesAnt);
  const variacao = totalAnt ? (totalMes - totalAnt) / totalAnt : null;
  const diasPassados = hoje.getDate();
  const mediaDia = totalMes / Math.max(diasPassados, 1);
  const diasNoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  const projecao = mediaDia * diasNoMes;

  // Título
  const nomeMes = MESES[hoje.getMonth()] + ' de ' + hoje.getFullYear();
  sh.setRowHeight(1, 18);
  sh.getRange('B2:M2').merge().setValue('Controle de Gastos')
    .setFontSize(22).setFontWeight('bold').setFontColor(COR.primaria);
  sh.setRowHeight(2, 40);
  sh.getRange('B3:M3').merge()
    .setValue('Resumo de ' + nomeMes + '  •  atualizado em ' +
      Utilities.formatDate(hoje, 'America/Sao_Paulo', "dd/MM/yyyy 'às' HH:mm"))
    .setFontSize(10).setFontColor(COR.textoSuave);
  sh.setRowHeight(4, 14);

  // Cartões de indicadores (4 cartões de 3 colunas)
  const cartoes = [
    { titulo: 'GASTO NO MÊS', valor: totalMes, fmt: FMT_MOEDA, sub: variacao === null ? 'sem dados do mês anterior' : (variacao >= 0 ? '▲ ' : '▼ ') + Math.abs(variacao * 100).toFixed(0) + '% vs. mês anterior', corSub: variacao === null ? COR.textoSuave : (variacao > 0 ? '#DC2626' : '#16A34A') },
    { titulo: 'MÉDIA POR DIA', valor: mediaDia, fmt: FMT_MOEDA, sub: diasPassados + ' dias no mês', corSub: COR.textoSuave },
    { titulo: 'PROJEÇÃO DO MÊS', valor: projecao, fmt: FMT_MOEDA, sub: 'no ritmo atual', corSub: COR.textoSuave },
    { titulo: 'LANÇAMENTOS', valor: doMes.length, fmt: '0', sub: gastos.length + ' no total', corSub: COR.textoSuave },
  ];
  cartoes.forEach((c, i) => {
    const col = 2 + i * 3;
    const bloco = sh.getRange(5, col, 3, 3);
    bloco.setBackground(COR.branco)
      .setBorder(true, true, true, true, false, false, COR.borda, SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(5, col, 1, 3).merge().setValue(c.titulo)
      .setFontSize(9).setFontWeight('bold').setFontColor(COR.textoSuave).setVerticalAlignment('bottom');
    sh.getRange(6, col, 1, 3).merge().setValue(c.valor).setNumberFormat(c.fmt)
      .setFontSize(18).setFontWeight('bold').setFontColor(COR.primaria).setVerticalAlignment('middle').setHorizontalAlignment('left');
    sh.getRange(7, col, 1, 3).merge().setValue(c.sub)
      .setFontSize(9).setFontColor(c.corSub).setVerticalAlignment('top');
    // barra de destaque à esquerda
    sh.getRange(5, col, 3, 1).setBorder(null, true, null, null, null, null, COR.destaque, SpreadsheetApp.BorderStyle.SOLID_THICK);
  });
  sh.setRowHeight(5, 26); sh.setRowHeight(6, 38); sh.setRowHeight(7, 24); sh.setRowHeight(8, 16);

  // ── Tabela: gasto por categoria (mês) ──
  const porCat = {};
  doMes.forEach((g) => { const k = CATEGORIAS[g.categoria] ? g.categoria : 'outros'; porCat[k] = (porCat[k] || 0) + Number(g.valor); });
  const listaCat = Object.keys(porCat).map((k) => [CATEGORIAS[k].nome, porCat[k], totalMes ? porCat[k] / totalMes : 0, k])
    .sort((a, b) => b[1] - a[1]);

  secaoTitulo_(sh, 9, 2, 6, 'Por categoria — mês atual');
  sh.getRange(10, 2, 1, 6).setValues([['Categoria', '', '', 'Total', '', '%']]);
  estiloCabecalhoTabela_(sh.getRange(10, 2, 1, 6));
  sh.getRange(10, 2, 1, 3).merge(); sh.getRange(10, 5, 1, 2).merge();
  const nCat = Math.max(listaCat.length, 1);
  if (listaCat.length) {
    listaCat.forEach((l, i) => {
      const r = 11 + i;
      sh.getRange(r, 2, 1, 3).merge().setValue('●  ' + l[0]).setFontColor(CATEGORIAS[l[3]].cor).setFontWeight('bold');
      sh.getRange(r, 5, 1, 2).merge().setValue(l[1]).setNumberFormat(FMT_MOEDA).setHorizontalAlignment('right');
      sh.getRange(r, 7).setValue(l[2]).setNumberFormat('0%').setHorizontalAlignment('right').setFontColor(COR.textoSuave);
    });
  } else {
    sh.getRange(11, 2, 1, 6).merge().setValue('Nenhum gasto neste mês ainda.').setFontColor(COR.textoSuave);
  }
  estiloCorpoTabela_(sh.getRange(11, 2, nCat, 6));

  // Dados auxiliares para gráficos (colunas P em diante, ocultas)
  garantirTamanho_(sh, 60, 22);
  sh.getRange(1, 16, 60, 6).clearContent();
  if (listaCat.length) {
    sh.getRange(1, 16, listaCat.length + 1, 2).setValues([['Categoria', 'Total']].concat(listaCat.map((l) => [l[0], l[1]])));
    const pizza = sh.newChart().setChartType(Charts.ChartType.PIE)
      .addRange(sh.getRange(1, 16, listaCat.length + 1, 2))
      .setHiddenDimensionStrategy(Charts.ChartHiddenDimensionStrategy.SHOW_BOTH)
      .setOption('pieHole', 0.55)
      .setOption('legend', { position: 'right', textStyle: { fontName: FONTE, fontSize: 10, color: COR.texto } })
      .setOption('colors', listaCat.map((l) => CATEGORIAS[l[3]].cor))
      .setOption('pieSliceText', 'none')
      .setOption('backgroundColor', COR.branco)
      .setOption('chartArea', { left: 10, top: 20, width: '90%', height: '85%' })
      .setOption('title', 'Distribuição do mês')
      .setOption('titleTextStyle', { fontName: FONTE, fontSize: 12, bold: true, color: COR.primaria })
      .setOption('width', 560).setOption('height', 300)
      .setPosition(9, 8, 10, 0)
      .build();
    sh.insertChart(pizza);
  }

  // ── Evolução: últimos 6 meses ──
  const meses = [];
  for (let i = 5; i >= 0; i--) {
    const ini = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth() - i + 1, 0);
    const total = soma(gastos.filter((g) => { const d = dataLocal_(g.data); return d >= ini && d <= fim; }));
    meses.push([MESES_CURTOS[ini.getMonth()] + '/' + String(ini.getFullYear()).slice(2), total]);
  }
  sh.getRange(1, 19, 7, 2).setValues([['Mês', 'Total']].concat(meses));
  const linhaEvol = Math.max(11 + nCat + 2, 26);
  const colunas = sh.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(sh.getRange(1, 19, 7, 2))
    .setHiddenDimensionStrategy(Charts.ChartHiddenDimensionStrategy.SHOW_BOTH)
    .setOption('legend', { position: 'none' })
    .setOption('colors', [COR.destaque])
    .setOption('backgroundColor', COR.branco)
    .setOption('title', 'Evolução — últimos 6 meses')
    .setOption('titleTextStyle', { fontName: FONTE, fontSize: 12, bold: true, color: COR.primaria })
    .setOption('vAxis', { format: 'R$ #,##0', gridlines: { color: COR.borda }, textStyle: { fontName: FONTE, color: COR.textoSuave } })
    .setOption('hAxis', { textStyle: { fontName: FONTE, color: COR.textoSuave } })
    .setOption('bar', { groupWidth: '55%' })
    .setOption('width', 1080).setOption('height', 280)
    .setPosition(linhaEvol, 2, 0, 0)
    .build();
  sh.insertChart(colunas);

  // ── Maiores gastos do mês ──
  const linhaTop = linhaEvol + 15;
  secaoTitulo_(sh, linhaTop, 2, 12, 'Maiores gastos do mês');
  sh.getRange(linhaTop + 1, 2, 1, 12).setValues([['Data', '', 'Estabelecimento', '', '', '', 'Categoria', '', 'Pagamento', '', 'Valor', '']]);
  estiloCabecalhoTabela_(sh.getRange(linhaTop + 1, 2, 1, 12));
  [[2, 2], [4, 4], [8, 2], [10, 2], [12, 2]].forEach(([c, n]) => sh.getRange(linhaTop + 1, c, 1, n).merge());
  const top = doMes.slice().sort((a, b) => Number(b.valor) - Number(a.valor)).slice(0, 5);
  const nTop = Math.max(top.length, 1);
  if (top.length) {
    top.forEach((g, i) => {
      const r = linhaTop + 2 + i;
      const cat = CATEGORIAS[g.categoria] || CATEGORIAS.outros;
      sh.getRange(r, 2, 1, 2).merge().setValue(dataLocal_(g.data)).setNumberFormat(FMT_DATA);
      sh.getRange(r, 4, 1, 4).merge().setValue(g.estabelecimento || g.descricao || '—');
      sh.getRange(r, 8, 1, 2).merge().setValue(cat.nome).setFontColor(cat.cor).setFontWeight('bold');
      sh.getRange(r, 10, 1, 2).merge().setValue(PAGAMENTOS[g.forma_pagamento] || '—').setFontColor(COR.textoSuave);
      sh.getRange(r, 12, 1, 2).merge().setValue(Number(g.valor)).setNumberFormat(FMT_MOEDA).setHorizontalAlignment('right').setFontWeight('bold');
    });
  } else {
    sh.getRange(linhaTop + 2, 2, 1, 12).merge().setValue('Nenhum gasto neste mês ainda.').setFontColor(COR.textoSuave);
  }
  estiloCorpoTabela_(sh.getRange(linhaTop + 2, 2, nTop, 12));

  sh.hideColumns(16, 6);
  sh.setTabColor(COR.primaria);
  sh.setFrozenRows(0);
}

// ───────────────────────────── Estilos auxiliares ─────────────────────────────

function secaoTitulo_(sh, linha, col, n, texto) {
  sh.getRange(linha, col, 1, n).merge().setValue(texto)
    .setFontSize(12).setFontWeight('bold').setFontColor(COR.primaria).setVerticalAlignment('bottom');
  sh.setRowHeight(linha, 30);
}

function estiloCabecalhoTabela_(range) {
  range.setBackground(COR.branco).setFontSize(9).setFontWeight('bold').setFontColor(COR.textoSuave)
    .setBorder(null, null, true, null, null, null, COR.borda, SpreadsheetApp.BorderStyle.SOLID);
}

function estiloCorpoTabela_(range) {
  range.setBackground(COR.branco).setFontSize(10).setVerticalAlignment('middle')
    .setBorder(null, null, true, null, null, true, COR.borda, SpreadsheetApp.BorderStyle.SOLID);
  range.getSheet().setRowHeightsForced(range.getRow(), range.getNumRows(), 28);
}

function garantirTamanho_(sh, linhas, colunas) {
  if (sh.getMaxRows() < linhas) sh.insertRowsAfter(sh.getMaxRows(), linhas - sh.getMaxRows());
  if (sh.getMaxColumns() < colunas) sh.insertColumnsAfter(sh.getMaxColumns(), colunas - sh.getMaxColumns());
}

function hexParaRgb_(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16));
}

function rgbParaHex_(rgb) {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function clarear_(hex, fator) {
  return rgbParaHex_(hexParaRgb_(hex).map((v) => v + (255 - v) * fator));
}

function escurecer_(hex, fator) {
  return rgbParaHex_(hexParaRgb_(hex).map((v) => v * (1 - fator)));
}
