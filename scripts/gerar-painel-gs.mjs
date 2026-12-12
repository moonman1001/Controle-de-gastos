// Gera planilha/Painel.html (versão Apps Script) a partir do painel do Worker (src/painel.js).
// Troca as chamadas HTTP por google.script.run. Uso: node scripts/gerar-painel-gs.mjs
import { readFileSync, writeFileSync } from 'fs';
const src = readFileSync(new URL('../src/painel.js', import.meta.url), 'utf8');
let html = eval('`' + src.split('const HTML = /* html */ `')[1].split('`;\n')[0] + '`');
const troca = (a, b) => { if (!html.includes(a)) throw new Error('não achei: ' + a.slice(0, 60)); html = html.replace(a, b); };
troca("const K = new URLSearchParams(location.search).get('k');",
  "const gs = (fn, ...a) => new Promise((ok, err) => google.script.run.withSuccessHandler(ok).withFailureHandler((e) => err(new Error((e && e.message) || e)))[fn](...a));");
troca("const r = await fetch('/painel/dados?k='+encodeURIComponent(K), {cache:'no-store'});\n    if(!r.ok) throw new Error('HTTP '+r.status);\n    const j = await r.json();",
  "const j = JSON.parse(await gs('painelDados'));");
troca("const r = await fetch('/painel/apagar?k='+encodeURIComponent(K),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:Number(b.dataset.id)})});",
  "const r = { ok: await gs('painelApagar', Number(b.dataset.id)).then(() => true, () => false) };");
troca("function verNota(id){ window.open('/painel/comprovante?k='+encodeURIComponent(K)+'&id='+id, '_blank'); }",
  "function verNota(id){ const w = window.open('about:blank', '_blank'); gs('painelComprovante', id).then((u) => { if (w) w.location = u; else window.open(u, '_blank'); }, (e) => { if (w) w.close(); toast(e.message); }); }");
troca('<p>Telegram • WhatsApp • tempo real</p>', '<p>Google Sheets • dados em tempo real do bot</p>');
writeFileSync(new URL('../planilha/Painel.html', import.meta.url), '<!-- Gerado por scripts/gerar-painel-gs.mjs a partir de src/painel.js -->\n' + html);
console.log('Painel.html', html.length, 'bytes');
