// Comprovantes (fotos e PDFs de recibos) no Supabase Storage — bucket privado "comprovantes".
// O arquivo só é visto por link assinado e temporário.

const BUCKET = 'comprovantes';
const EXTENSOES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' };

function cabecalhos(env, extra = {}) {
  const chave = (env.SUPABASE_SERVICE_KEY || '').trim();
  const h = { apikey: chave, ...extra };
  if (chave.startsWith('eyJ')) h.Authorization = `Bearer ${chave}`;
  return h;
}

function base64ParaBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Guarda o arquivo e devolve o caminho dentro do bucket (ex.: "2026-12/3f2c….jpg")
export async function salvarComprovante(env, { mimeType, data }, pasta = 'pessoal') {
  const mime = (mimeType || '').split(';')[0].trim();
  const ext = EXTENSOES[mime];
  if (!ext) return null;
  const mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7);
  const caminho = `${pasta}/${mes}/${crypto.randomUUID()}.${ext}`; // uma pasta por pessoa
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${caminho}`, {
    method: 'POST',
    headers: cabecalhos(env, { 'Content-Type': mime, 'x-upsert': 'false' }),
    body: base64ParaBytes(data),
  });
  if (!r.ok) throw new Error(`Storage ${r.status}: ${await r.text()}`);
  return caminho;
}

// Link temporário para ver o arquivo
export async function linkComprovante(env, caminho, segundos = 600) {
  if (caminho.startsWith('url:')) return caminho.slice(4); // NFC-e: página oficial da SEFAZ
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${caminho}`, {
    method: 'POST',
    headers: cabecalhos(env, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: segundos }),
  });
  if (!r.ok) throw new Error(`Storage ${r.status}: ${await r.text()}`);
  const { signedURL } = await r.json();
  return `${env.SUPABASE_URL}/storage/v1${signedURL}`;
}
