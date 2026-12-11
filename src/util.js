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
