// Painel web: /painel?k=<chave>  (HTML)  •  /painel/dados?k=  (JSON)  •  POST /painel/apagar?k=  (apaga um gasto)
// Lê direto do Supabase a cada abertura e a cada 30 s — sempre igual ao banco.
// A chave vem do secret PAINEL_CHAVE ou, se ele não existir, é derivada do token do bot.

import { apagarGasto, buscarGastos, gastoPorId } from './db.js';
import { linkComprovante } from './storage.js';
import { identidadesDaConta } from './util.js';

export const URL_PADRAO = 'https://controle-gastos.gatousa.workers.dev';

export async function chavePainel(env) {
  if (env.PAINEL_CHAVE) return env.PAINEL_CHAVE.trim();
  const base = (env.TELEGRAM_BOT_TOKEN || env.APP_SECRET || '').trim();
  if (!base) return null;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('painel:' + base));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function linkPainel(env, origem) {
  return `${origem || URL_PADRAO}/painel?k=${await chavePainel(env)}`;
}

function iguais(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function rotaPainel(request, env, url) {
  const chave = await chavePainel(env);
  if (!iguais(url.searchParams.get('k') || '', chave || '')) {
    return new Response('Acesso negado. Peça o link do painel ao bot com /painel.', { status: 403 });
  }
  const conta = identidadesDaConta(env);

  if (url.pathname === '/painel/dados') {
    const gastos = await buscarGastos(env, conta, { limite: 10000 });
    return json({ gastos, gerado_em: new Date().toISOString() });
  }

  if (url.pathname === '/painel/comprovante') {
    const g = await gastoPorId(env, conta, Number(url.searchParams.get('id')));
    if (!g || !g.comprovante) return new Response('Este gasto não tem foto ou PDF guardado.', { status: 404 });
    return Response.redirect(await linkComprovante(env, g.comprovante, 300), 302);
  }

  if (url.pathname === '/painel/apagar' && request.method === 'POST') {
    const { id } = await request.json().catch(() => ({}));
    if (!Number.isInteger(Number(id))) return json({ erro: 'ID inválido' }, 400);
    const apagado = await apagarGasto(env, conta, Number(id));
    return apagado ? json({ ok: true }) : json({ erro: 'Gasto não encontrado' }, 404);
  }

  return new Response(HTML, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
}

const HTML = /* html */ `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0B1020">
<title>Controle de Gastos</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
:root{
  --bg:#F4F6FB; --card:#FFFFFF; --ink:#0F172A; --ink2:#475569; --ink3:#94A3B8;
  --line:#E6EAF2; --accent:#4F46E5; --accent2:#7C3AED; --good:#059669; --bad:#DC2626;
  --radius:18px; --shadow:0 1px 2px rgba(15,23,42,.04),0 8px 24px -12px rgba(15,23,42,.12);
}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);
  font-feature-settings:"tnum" 1,"cv11" 1;-webkit-font-smoothing:antialiased;min-height:100vh}
button{font:inherit;cursor:pointer;border:0;background:none;color:inherit}
input,select{font:inherit;color:inherit}

/* Cabeçalho */
.hero{background:radial-gradient(1200px 400px at 10% -20%,#3B32C8 0%,transparent 60%),
  radial-gradient(900px 400px at 100% 0%,#6D28D9 0%,transparent 55%),#0B1020;
  color:#fff;padding:28px 0 96px}
.wrap{max-width:1180px;margin:0 auto;padding:0 20px}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;
  background:linear-gradient(135deg,#818CF8,#A78BFA);box-shadow:0 6px 20px -6px rgba(129,140,248,.7)}
.logo svg{width:22px;height:22px}
.brand h1{font-size:18px;font-weight:700;letter-spacing:-.01em}
.brand p{font-size:12.5px;color:#A5B4FC}
.month{display:flex;align-items:center;gap:4px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);
  border-radius:999px;padding:4px;backdrop-filter:blur(8px)}
.month button{width:34px;height:34px;border-radius:999px;display:grid;place-items:center;color:#C7D2FE}
.month button:hover{background:rgba(255,255,255,.1);color:#fff}
.month span{min-width:150px;text-align:center;font-weight:600;font-size:14px}
.headline{margin-top:30px;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.headline small{display:block;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#A5B4FC;font-weight:600}
.headline .big{font-size:clamp(34px,6vw,52px);font-weight:800;letter-spacing:-.03em;line-height:1.05;margin-top:6px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;font-size:13px;font-weight:600}
.pill.up{background:rgba(248,113,113,.15);color:#FCA5A5}
.pill.down{background:rgba(52,211,153,.15);color:#6EE7B7}
.pill.flat{background:rgba(255,255,255,.1);color:#C7D2FE}
.sync{font-size:12px;color:#A5B4FC;display:flex;align-items:center;gap:8px}
.dot{width:8px;height:8px;border-radius:50%;background:#34D399;box-shadow:0 0 0 4px rgba(52,211,153,.2)}

/* Conteúdo */
main{margin-top:-64px;padding-bottom:48px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow)}
.kpi{padding:18px 20px}
.kpi .lbl{font-size:12px;color:var(--ink2);font-weight:600;display:flex;align-items:center;gap:8px}
.kpi .ic{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;background:#EEF2FF;color:var(--accent)}
.kpi .ic svg{width:16px;height:16px}
.kpi .val{font-size:24px;font-weight:700;letter-spacing:-.02em;margin-top:12px}
.kpi .sub{font-size:12px;color:var(--ink3);margin-top:4px}

.grid2{display:grid;grid-template-columns:1.6fr 1fr;gap:16px;margin-top:16px}
.panel{padding:20px}
.panel h2{font-size:15px;font-weight:700;letter-spacing:-.01em}
.panel .hint{font-size:12px;color:var(--ink3);margin-top:2px}
.ph{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px}

/* Barras mensais */
.bars{display:flex;align-items:flex-end;gap:10px;height:220px;padding-top:10px}
.bar{flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;height:100%;justify-content:flex-end;cursor:pointer}
.bar .col{width:100%;max-width:44px;border-radius:10px 10px 4px 4px;background:#E0E7FF;position:relative;
  transition:height .5s cubic-bezier(.2,.8,.2,1),background .2s;min-height:3px}
.bar.on .col{background:linear-gradient(180deg,var(--accent2),var(--accent))}
.bar:hover .col{background:#C7D2FE}.bar.on:hover .col{background:linear-gradient(180deg,var(--accent2),var(--accent))}
.bar .m{font-size:11.5px;color:var(--ink3);font-weight:500;text-transform:capitalize}
.bar.on .m{color:var(--ink);font-weight:700}
.bar .tip{position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);background:var(--ink);color:#fff;
  font-size:11px;font-weight:600;padding:4px 8px;border-radius:8px;white-space:nowrap;opacity:0;pointer-events:none;transition:.15s}
.bar:hover .tip,.bar.on .tip{opacity:1}

/* Rosca + legenda */
.donut{display:flex;align-items:center;gap:20px}
.donut svg{width:150px;height:150px;flex:none}
.legend{flex:1;display:flex;flex-direction:column;gap:9px;min-width:0}
.lg{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;font-size:13px;cursor:pointer;border-radius:8px;padding:2px 4px}
.lg:hover{background:#F8FAFC}
.lg i{width:10px;height:10px;border-radius:3px}
.lg span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink2)}
.lg b{font-weight:600}
.lg.off{opacity:.35}

/* Tabela */
.table-card{margin-top:16px}
.toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:16px 20px;border-bottom:1px solid var(--line)}
.search{flex:1;min-width:200px;position:relative}
.search input{width:100%;height:40px;border:1px solid var(--line);border-radius:12px;padding:0 12px 0 38px;background:#F8FAFC;outline:none;transition:.15s}
.search input:focus{border-color:#A5B4FC;background:#fff;box-shadow:0 0 0 4px #EEF2FF}
.search svg{position:absolute;left:12px;top:12px;width:16px;height:16px;color:var(--ink3)}
.btn{height:40px;padding:0 14px;border-radius:12px;border:1px solid var(--line);background:#fff;font-size:13px;font-weight:600;color:var(--ink2);display:inline-flex;align-items:center;gap:8px}
.btn:hover{border-color:#CBD5E1;color:var(--ink)}
.btn svg{width:16px;height:16px}
.chips{display:flex;gap:6px;flex-wrap:wrap;padding:12px 20px 0}
.chip{font-size:12px;font-weight:600;padding:6px 10px;border-radius:999px;border:1px solid var(--line);color:var(--ink2);background:#fff}
.chip.on{background:var(--ink);border-color:var(--ink);color:#fff}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;font-size:11.5px;letter-spacing:.04em;text-transform:uppercase;color:var(--ink3);font-weight:600;padding:12px 20px;background:#FAFBFD;border-bottom:1px solid var(--line);position:sticky;top:0}
td{padding:14px 20px;border-bottom:1px solid #F1F4F9;vertical-align:middle}
tr:last-child td{border-bottom:0}
tbody tr{transition:background .15s}
tbody tr:hover{background:#FAFBFF}
.est{font-weight:600}
.clip{display:none;font-size:13px;cursor:pointer}
.cdot{display:none;width:8px;height:8px;border-radius:50%;flex:none}
@media (max-width:640px){.cdot{display:inline-block}.clip{display:inline}}
.desc{font-size:12px;color:var(--ink3);margin-top:2px;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tag{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px}
.tag i{width:6px;height:6px;border-radius:50%}
.meta{font-size:12px;color:var(--ink2)}
.num{text-align:right;font-weight:700;white-space:nowrap}
.nota{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:9px;font-size:12px;font-weight:600;color:var(--accent);background:#EEF2FF;white-space:nowrap}
.nota:hover{background:#E0E7FF}
.nota svg{width:14px;height:14px}
.del{width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:var(--ink3);margin-left:auto}
.del:hover{background:#FEF2F2;color:var(--bad)}
.del.confirm{width:auto;padding:0 10px;background:var(--bad);color:#fff;font-size:12px;font-weight:700}
.del svg{width:16px;height:16px}
.empty{padding:48px 20px;text-align:center;color:var(--ink3);font-size:14px}
.foot{display:flex;justify-content:space-between;padding:14px 20px;border-top:1px solid var(--line);font-size:12.5px;color:var(--ink2)}
.foot b{color:var(--ink)}
.toast{position:fixed;left:50%;bottom:24px;transform:translate(-50%,120px);background:var(--ink);color:#fff;padding:12px 18px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:0 12px 30px -10px rgba(0,0,0,.4);transition:transform .3s cubic-bezier(.2,.8,.2,1);z-index:9}
.toast.show{transform:translate(-50%,0)}
.sk{background:linear-gradient(90deg,#EEF1F6 0%,#F7F9FC 50%,#EEF1F6 100%);background-size:200% 100%;animation:sk 1.2s infinite;border-radius:8px;color:transparent!important}
@keyframes sk{to{background-position:-200% 0}}
.err{margin-top:16px;padding:14px 18px;border-radius:14px;background:#FEF2F2;color:#991B1B;font-size:13px;display:none}

@media (max-width:960px){.kpis{grid-template-columns:repeat(2,1fr)}.grid2{grid-template-columns:1fr}}
@media (max-width:640px){
  .wrap{padding:0 14px}.hero{padding-bottom:84px}
  .kpi .val{font-size:20px}
  .bars{gap:6px;height:180px}
  .hide-sm,.hide-xs{display:none}
  .est{display:flex;align-items:center;gap:6px}
  td,th{padding:12px 8px}td:first-child,th:first-child{padding-left:14px}td:last-child,th:last-child{padding-right:10px}
  .del{width:28px;height:28px}
  .toolbar{padding:14px}
  .desc{max-width:180px}
}
</style>
</head>
<body>
<header class="hero">
  <div class="wrap">
    <div class="top">
      <div class="brand">
        <div class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg></div>
        <div><h1>Controle de Gastos</h1><p>Telegram • WhatsApp • tempo real</p></div>
      </div>
      <div class="month">
        <button id="prev" aria-label="Mês anterior"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg></button>
        <span id="mes">—</span>
        <button id="next" aria-label="Próximo mês"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg></button>
      </div>
    </div>
    <div class="headline">
      <div>
        <small>Total gasto no mês</small>
        <div class="big" id="total"><span class="sk">R$ 0.000,00</span></div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:10px">
        <span class="pill flat" id="var">—</span>
        <span class="sync"><span class="dot"></span><span id="sync">sincronizando…</span></span>
      </div>
    </div>
  </div>
</header>

<main class="wrap">
  <section class="kpis">
    <div class="card kpi"><div class="lbl"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M3 9h18M8 2v4M16 2v4"/></svg></span>Média por dia</div><div class="val" id="k1">—</div><div class="sub" id="k1s">&nbsp;</div></div>
    <div class="card kpi"><div class="lbl"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/></svg></span>Projeção do mês</div><div class="val" id="k2">—</div><div class="sub" id="k2s">&nbsp;</div></div>
    <div class="card kpi"><div class="lbl"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg></span>Lançamentos</div><div class="val" id="k3">—</div><div class="sub" id="k3s">&nbsp;</div></div>
    <div class="card kpi"><div class="lbl"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg></span>Maior categoria</div><div class="val" id="k4">—</div><div class="sub" id="k4s">&nbsp;</div></div>
  </section>

  <div class="err" id="err"></div>

  <section class="grid2">
    <div class="card panel">
      <div class="ph"><div><h2>Evolução mensal</h2><div class="hint">Últimos 12 meses • toque em um mês para abrir</div></div></div>
      <div class="bars" id="bars"></div>
    </div>
    <div class="card panel">
      <div class="ph"><div><h2>Por categoria</h2><div class="hint">Toque para filtrar a lista</div></div></div>
      <div class="donut"><svg id="donut" viewBox="0 0 42 42"></svg><div class="legend" id="legend"></div></div>
    </div>
  </section>

  <section class="card table-card">
    <div class="toolbar">
      <label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input id="q" placeholder="Buscar estabelecimento ou descrição…" autocomplete="off"></label>
      <button class="btn" id="csv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>Exportar CSV</button>
    </div>
    <div class="chips" id="chips"></div>
    <div style="overflow-x:auto">
      <table>
        <thead><tr><th>Data</th><th>Estabelecimento</th><th class="hide-xs">Categoria</th><th class="hide-sm">Pagamento</th><th class="hide-sm">Origem</th><th style="text-align:right">Valor</th><th class="hide-xs">Nota</th><th></th></tr></thead>
        <tbody id="rows"><tr><td colspan="8"><div class="sk" style="height:18px"></div></td></tr></tbody>
      </table>
    </div>
    <div class="foot"><span id="cnt">&nbsp;</span><span>Total filtrado: <b id="sum">—</b></span></div>
  </section>
</main>
<div class="toast" id="toast"></div>

<script>
const K = new URLSearchParams(location.search).get('k');
const CAT = {
  alimentacao:['Alimentação','#F97316'], mercado:['Mercado','#10B981'], transporte:['Transporte','#3B82F6'],
  combustivel:['Combustível','#0EA5E9'], saude:['Saúde','#EF4444'], moradia:['Moradia','#8B5CF6'],
  contas:['Contas','#A855F7'], lazer:['Lazer','#EC4899'], educacao:['Educação','#14B8A6'],
  vestuario:['Vestuário','#F59E0B'], servicos:['Serviços','#6366F1'], pets:['Pets','#84CC16'], outros:['Outros','#94A3B8']
};
const PAG = {pix:'Pix',credito:'Crédito',debito:'Débito',dinheiro:'Dinheiro',boleto:'Boleto',outro:'Outro'};
const ORI = {foto:'📷 Foto',audio:'🎤 Áudio',texto:'💬 Texto',pdf:'📄 PDF',nfce:'🧾 NFC-e'};
const MESES = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const canalDe = t => String(t)==='app' ? 'App' : String(t).startsWith('tg:') ? 'Telegram' : 'WhatsApp';
const brl = v => Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $ = id => document.getElementById(id);
const chaveMes = d => d.slice(0,7);
const hoje = new Date(); const HOJE = hoje.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});

let dados = [], mes = HOJE.slice(0,7), filtroCat = null, ultima = 0;

function deslocar(m, n){ const [a,b]=m.split('-').map(Number); const d=new Date(a,b-1+n,1); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'); }
function nomeMes(m, curto){ const [a,b]=m.split('-').map(Number); return curto ? MESES[b-1].slice(0,3) : MESES[b-1]+' de '+a; }

async function carregar(){
  try{
    const r = await fetch('/painel/dados?k='+encodeURIComponent(K), {cache:'no-store'});
    if(!r.ok) throw new Error('HTTP '+r.status);
    const j = await r.json();
    dados = j.gastos.map(g => ({...g, valor:Number(g.valor)}));
    ultima = Date.now(); $('err').style.display='none';
    render();
  }catch(e){ $('err').textContent='Não foi possível carregar os dados ('+e.message+'). Tentando de novo em 30 s.'; $('err').style.display='block'; }
}

function render(){
  const doMes = dados.filter(g => chaveMes(g.data)===mes);
  const ant = dados.filter(g => chaveMes(g.data)===deslocar(mes,-1));
  const total = doMes.reduce((s,g)=>s+g.valor,0), totAnt = ant.reduce((s,g)=>s+g.valor,0);
  const [a,b] = mes.split('-').map(Number), diasMes = new Date(a,b,0).getDate();
  const atual = mes===HOJE.slice(0,7), passado = mes < HOJE.slice(0,7);
  const dias = atual ? Number(HOJE.slice(8,10)) : (passado ? diasMes : 0);

  $('mes').textContent = nomeMes(mes).replace(/^./, c => c.toUpperCase());
  $('next').style.visibility = atual ? 'hidden' : 'visible';
  $('total').textContent = brl(total);
  const v = $('var');
  if(!totAnt){ v.className='pill flat'; v.textContent='Sem dados de '+nomeMes(deslocar(mes,-1)).split(' ')[0]; }
  else { const p=(total-totAnt)/totAnt*100; v.className='pill '+(p>0?'up':p<0?'down':'flat');
    v.textContent=(p>0?'▲ ':p<0?'▼ ':'')+Math.abs(p).toFixed(0)+'% vs. '+nomeMes(deslocar(mes,-1)).split(' ')[0]; }

  const media = dias ? total/dias : 0;
  $('k1').textContent = brl(media); $('k1s').textContent = dias ? dias+(dias>1?' dias contados':' dia contado') : 'mês futuro';
  $('k2').textContent = atual ? brl(media*diasMes) : brl(total); $('k2s').textContent = atual ? 'no ritmo atual ('+diasMes+' dias)' : 'mês fechado';
  $('k3').textContent = doMes.length; $('k3s').textContent = doMes.length ? 'ticket médio '+brl(total/doMes.length) : 'nenhum gasto';

  const porCat = {}; doMes.forEach(g => porCat[g.categoria] = (porCat[g.categoria]||0)+g.valor);
  const cats = Object.entries(porCat).sort((x,y)=>y[1]-x[1]);
  if(cats.length){ const c=CAT[cats[0][0]]||CAT.outros; $('k4').textContent=c[0]; $('k4s').textContent=brl(cats[0][1])+' • '+Math.round(cats[0][1]/total*100)+'%'; }
  else { $('k4').textContent='—'; $('k4s').textContent='\\u00a0'; }

  // Barras: 12 meses terminando no mês selecionado (ou no atual)
  const corrente = HOJE.slice(0,7);
  const fim = mes >= deslocar(corrente,-11) ? corrente : deslocar(mes,6);
  const meses = Array.from({length:12},(_,i)=>deslocar(fim,i-11));
  const tot = meses.map(m => dados.filter(g=>chaveMes(g.data)===m).reduce((s,g)=>s+g.valor,0));
  const max = Math.max(...tot,1);
  $('bars').innerHTML = meses.map((m,i)=>'<div class="bar'+(m===mes?' on':'')+'" data-m="'+m+'"><div class="col" style="height:'+(tot[i]/max*85+2).toFixed(1)+'%"><span class="tip">'+brl(tot[i])+'</span></div><span class="m">'+nomeMes(m,1)+'</span></div>').join('');
  $('bars').querySelectorAll('.bar').forEach(el=>el.onclick=()=>{mes=el.dataset.m; filtroCat=null; render();});

  // Rosca
  let acc = 0, arcos = '';
  const C = 2*Math.PI*15.915;
  cats.forEach(([k,val])=>{ const f=val/total; const cor=(CAT[k]||CAT.outros)[1];
    arcos += '<circle cx="21" cy="21" r="15.915" fill="none" stroke="'+cor+'" stroke-width="5.2" stroke-dasharray="'+(f*100-(cats.length>1?.8:0)).toFixed(2)+' '+(100-f*100+(cats.length>1?.8:0)).toFixed(2)+'" stroke-dashoffset="'+(25-acc).toFixed(2)+'" opacity="'+(!filtroCat||filtroCat===k?1:.25)+'"/>';
    acc += f*100; });
  $('donut').innerHTML = '<circle cx="21" cy="21" r="15.915" fill="none" stroke="#EEF1F6" stroke-width="5.2"/>'+arcos+
    '<text x="21" y="20.2" text-anchor="middle" font-size="3.2" fill="#94A3B8" font-family="Inter" font-weight="600">'+cats.length+(cats.length===1?' categoria':' categorias')+'</text>'+
    '<text x="21" y="24.6" text-anchor="middle" font-size="4.4" fill="#0F172A" font-family="Inter" font-weight="800">'+(total>=10000?'R$ '+(total/1000).toFixed(1).replace('.',',')+' mil':brl(total).replace(/,\\d\\d$/,''))+'</text>';
  $('legend').innerHTML = cats.length ? cats.map(([k,val])=>{ const c=CAT[k]||CAT.outros;
    return '<div class="lg'+(filtroCat&&filtroCat!==k?' off':'')+'" data-k="'+k+'"><i style="background:'+c[1]+'"></i><span>'+c[0]+'</span><b>'+Math.round(val/total*100)+'%</b></div>'; }).join('')
    : '<div class="hint">Sem gastos neste mês.</div>';
  $('legend').querySelectorAll('.lg').forEach(el=>el.onclick=()=>{ filtroCat = filtroCat===el.dataset.k?null:el.dataset.k; render(); });

  // Chips
  $('chips').innerHTML = '<button class="chip'+(!filtroCat?' on':'')+'" data-k="">Todas</button>'+
    cats.map(([k])=>'<button class="chip'+(filtroCat===k?' on':'')+'" data-k="'+k+'">'+(CAT[k]||CAT.outros)[0]+'</button>').join('');
  $('chips').querySelectorAll('.chip').forEach(el=>el.onclick=()=>{ filtroCat=el.dataset.k||null; render(); });

  tabela(doMes);
}

function tabela(doMes){
  const q = $('q').value.trim().toLowerCase();
  const lista = doMes.filter(g => (!filtroCat || g.categoria===filtroCat) &&
    (!q || (g.estabelecimento||'').toLowerCase().includes(q) || (g.descricao||'').toLowerCase().includes(q)));
  $('rows').innerHTML = lista.length ? lista.map(g=>{ const c=CAT[g.categoria]||CAT.outros; const [y,m,d]=g.data.split('-');
    return '<tr><td class="meta">'+d+'/'+m+'</td>'+
      '<td><div class="est"'+(g.comprovante?' data-nota="'+g.id+'"':'')+'><i class="cdot" style="background:'+c[1]+'"></i>'+esc(g.estabelecimento||g.descricao||'—')+(g.comprovante?'<span class="clip" title="Ver nota">📎</span>':'')+'</div>'+(g.estabelecimento&&g.descricao?'<div class="desc">'+esc(g.descricao)+'</div>':'')+'</td>'+
      '<td class="hide-xs"><span class="tag" style="background:'+c[1]+'1A;color:'+c[1]+'"><i style="background:'+c[1]+'"></i>'+c[0]+'</span></td>'+
      '<td class="meta hide-sm">'+(PAG[g.forma_pagamento]||'—')+'</td>'+
      '<td class="meta hide-sm">'+(ORI[g.origem]||'—')+' <span style="color:#CBD5E1">•</span> '+canalDe(g.telefone)+'</td>'+
      '<td class="num">'+brl(g.valor)+'</td>'+
      '<td class="hide-xs">'+(g.comprovante?'<button class="nota" data-id="'+g.id+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>Ver nota</button>':'<span style="color:#CBD5E1">—</span>')+'</td>'+
      '<td><button class="del" data-id="'+g.id+'" title="Apagar (ID '+g.id+')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></td></tr>'; }).join('')
    : '<tr><td colspan="8"><div class="empty">Nenhum gasto encontrado.<br><small>Mande uma foto de recibo, áudio ou texto para o bot.</small></div></td></tr>';
  $('cnt').textContent = lista.length+(lista.length===1?' lançamento':' lançamentos');
  $('sum').textContent = brl(lista.reduce((s,g)=>s+g.valor,0));
  $('rows').querySelectorAll('.del').forEach(b=>b.onclick=()=>apagar(b));
  $('rows').querySelectorAll('.nota').forEach(b=>b.onclick=()=>verNota(Number(b.dataset.id)));
  // no celular, tocar no nome abre a nota (a coluna fica oculta)
  $('rows').querySelectorAll('.est[data-nota]').forEach(el=>el.onclick=()=>verNota(Number(el.dataset.nota)));
}

function verNota(id){ window.open('/painel/comprovante?k='+encodeURIComponent(K)+'&id='+id, '_blank'); }

async function apagar(b){
  if(!b.classList.contains('confirm')){ b.classList.add('confirm'); b.textContent='Apagar?'; setTimeout(()=>{ if(b.isConnected&&b.classList.contains('confirm')) render(); },4000); return; }
  b.disabled = true; b.textContent='…';
  const r = await fetch('/painel/apagar?k='+encodeURIComponent(K),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:Number(b.dataset.id)})});
  toast(r.ok ? 'Gasto apagado' : 'Não foi possível apagar');
  await carregar();
}

function toast(t){ const el=$('toast'); el.textContent=t; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),2200); }

function csv(){
  const linhas = [['ID','Data','Estabelecimento','Descrição','Categoria','Valor','Pagamento','Origem','Canal']].concat(
    dados.map(g=>[g.id,g.data,g.estabelecimento||'',g.descricao||'',(CAT[g.categoria]||CAT.outros)[0],String(g.valor).replace('.',','),PAG[g.forma_pagamento]||'',g.origem||'',canalDe(g.telefone)]));
  const txt = '\\ufeff'+linhas.map(l=>l.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\\r\\n');
  const a = document.createElement('a'); a.href=URL.createObjectURL(new Blob([txt],{type:'text/csv'})); a.download='gastos.csv'; a.click();
}

$('prev').onclick=()=>{ mes=deslocar(mes,-1); filtroCat=null; render(); };
$('next').onclick=()=>{ if(mes<HOJE.slice(0,7)){ mes=deslocar(mes,1); filtroCat=null; render(); } };
$('q').oninput=()=>render();
$('csv').onclick=csv;
setInterval(()=>{ if(!ultima) return; const s=Math.round((Date.now()-ultima)/1000); $('sync').textContent = s<5?'atualizado agora':'atualizado há '+s+' s'; },1000);
setInterval(()=>{ if(!document.hidden) carregar(); },30000);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) carregar(); });
carregar();
</script>
</body>
</html>`;
