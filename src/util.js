// Funções utilitárias

// Normaliza número brasileiro: o WhatsApp às vezes manda sem o 9º dígito.
// 55 11 9XXXX-XXXX (13 dígitos) -> 55 11 XXXX-XXXX (12 dígitos)
export function normalizarTelefone(numero) {
  let d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') {
    d = d.slice(0, 4) + d.slice(5);
  }
  return d;
}

// Data de hoje no fuso de Brasília, formato YYYY-MM-DD
export function hojeISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

export function diaDaSemana() {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long' }).format(new Date());
}

// ArrayBuffer -> base64 (em blocos, para não estourar a pilha)
export function paraBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binario = '';
  const bloco = 0x8000;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

export function moeda(valor) {
  return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Formato para ENVIAR a um celular brasileiro: recoloca o 9º dígito que o webhook às vezes omite.
// 55 51 9964-7659 (12 dígitos) -> 55 51 99964-7659 (13 dígitos). Fixos (começam com 2-5) ficam como estão.
export function telefoneParaEnvio(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length === 12 && /[6-9]/.test(d[4])) {
    return d.slice(0, 4) + '9' + d.slice(4);
  }
  return d;
}

// Todos os identificadores autorizados (WhatsApp e Telegram) formam UMA conta:
// um gasto registrado por um canal pode ser consultado, corrigido ou apagado pelo outro.
export function identidadesDaConta(env) {
  const wa = (env.NUMEROS_AUTORIZADOS || '').split(',').map((s) => normalizarTelefone(s)).filter(Boolean);
  const tg = (env.TELEGRAM_AUTORIZADOS || '').split(',').map((s) => s.trim()).filter(Boolean).map((id) => `tg:${id}`);
  return [...new Set([...wa, ...tg, 'app'])]; // 'app' = gastos lançados pelo app/Siri
}

export function contaDe(env, identificador) {
  const todos = identidadesDaConta(env);
  return todos.includes(identificador) ? todos : [identificador];
}
