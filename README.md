# Controle de Gastos via WhatsApp

Mande a foto de um recibo, um áudio ("gastei 45 no posto") ou uma pergunta ("quanto gastei com mercado esse mês?") e o bot registra ou responde.

**Arquitetura:** WhatsApp Cloud API → Cloudflare Worker → Gemini (lê imagem, PDF e áudio e decide a ação) → Supabase (Postgres).

```
controle-gastos/
├── package.json
├── wrangler.toml
├── supabase/schema.sql
└── src/
    ├── index.js     # webhook: verificação, assinatura, roteamento por tipo de mensagem
    ├── agente.js    # Gemini + ferramentas (registrar, consultar, listar, apagar, corrigir)
    ├── gemini.js    # chamada REST ao Gemini
    ├── whatsapp.js  # enviar texto, baixar mídia, validar assinatura
    ├── db.js        # Supabase via REST
    └── util.js      # datas, base64, telefone
```

---

## 1. Supabase

1. Crie um projeto em supabase.com.
2. Abra o **SQL Editor**, cole o conteúdo de `supabase/schema.sql` e rode.
3. Em **Project Settings → API**, copie:
   - **Project URL** → `SUPABASE_URL`
   - **Secret key** (`sb_secret_...`, em API Keys) → `SUPABASE_SERVICE_KEY` (não use a publishable; essa chave fica só no Worker)

## 2. Gemini

1. Gere uma chave em aistudio.google.com → **Get API key** → `GEMINI_API_KEY`.
2. O modelo padrão está em `wrangler.toml` (`GEMINI_MODEL`). Se der erro de cota ou de modelo inexistente, troque por outro modelo Flash disponível na sua conta.

## 3. Meta / WhatsApp

1. Em developers.facebook.com → **Criar app** → caso de uso **"Connect with customers through WhatsApp"** → crie ou selecione um portfólio empresarial.
2. Em **WhatsApp → API Setup**:
   - Copie o **Phone number ID** → `PHONE_NUMBER_ID`
   - Em **"To"**, adicione e confirme o **seu celular** como destinatário de teste.
   - O token temporário serve para testar → `WHATSAPP_TOKEN` (depois troque pelo permanente, passo 6).
3. Em **App settings → Basic**, copie o **App secret** → `APP_SECRET`.
4. Invente uma senha qualquer para o webhook → `VERIFY_TOKEN`.

## 4. Deploy do Worker

```bash
npm install
npx wrangler login

npx wrangler secret put WHATSAPP_TOKEN
npx wrangler secret put PHONE_NUMBER_ID
npx wrangler secret put APP_SECRET
npx wrangler secret put VERIFY_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_KEY
```

Edite `NUMEROS_AUTORIZADOS` no `wrangler.toml` com o seu número (ex.: `5511987654321`) e publique:

```bash
npm run deploy
```

Anote a URL: `https://controle-gastos.<sua-conta>.workers.dev`

## 5. Ligar o webhook

Em **WhatsApp → Configuration → Webhook**:
- **Callback URL:** `https://controle-gastos.<sua-conta>.workers.dev/webhook`
- **Verify token:** o mesmo `VERIFY_TOKEN`
- Clique em **Verify and save** e depois **assine o campo `messages`**.

Para testar, mande "oi" do seu celular para o número de teste. Acompanhe os logs com `npm run logs`.

> Se aparecer `Mensagem de número não autorizado: 55...` nos logs, copie esse número para `NUMEROS_AUTORIZADOS` e rode o deploy de novo.

## 6. Produção (depois que tudo funcionar)

- **Token permanente:** business.facebook.com → Configurações → **Usuários do sistema** → crie um usuário (Admin) → adicione o app como ativo → **Gerar token** com `whatsapp_business_messaging` e `whatsapp_business_management`, sem expiração. Atualize com `npx wrangler secret put WHATSAPP_TOKEN`.
- **Número definitivo:** em API Setup → **Add phone number**, use um chip que não esteja no WhatsApp comum. O nome de exibição passa por aprovação.

---

## Como usar

| Você manda | O bot faz |
|---|---|
| 📷 Foto do cupom (com ou sem legenda) | Lê e registra; responde com o ID |
| 📄 PDF da nota | Igual à foto |
| 🎤 "Gastei 32 reais de Uber hoje" | Registra |
| "Quanto gastei esse mês?" | Total, por categoria e maiores gastos |
| "Lista os gastos de mercado da semana" | Lista com IDs |
| "Apagar 15" / "apaga o último" | Remove |
| "O gasto 15 foi no débito" | Corrige |

## Observações

- **Custo:** as primeiras 1.000 respostas do mês são grátis no WhatsApp. O Worker e o Supabase cabem no plano gratuito, e o Gemini tem camada gratuita com limites.
- **Limite de CPU do plano grátis da Cloudflare (10 ms):** converter fotos grandes para base64 pode estourar esse limite. Se aparecer `Exceeded CPU Limit` nos logs, o plano Workers Paid (US$ 5/mês) resolve.
- **Segurança:** o Worker só aceita POSTs assinados pela Meta (`APP_SECRET`) e só responde aos números em `NUMEROS_AUTORIZADOS`.
- **Ver os dados:** no Supabase, abra a tabela `gastos` ou a view `resumo_mensal`.

---

## Canal Telegram (alternativa ao WhatsApp)

1. No Telegram, fale com **@BotFather** → `/newbot` → escolha nome e usuário → copie o token.
2. Cloudflare → Worker → Settings → Variables and Secrets → adicione o secret **`TELEGRAM_BOT_TOKEN`**.
3. Abra `https://<seu-worker>/telegram/setup` uma vez (ativa o webhook).
4. Mande "oi" para o bot. Ele responde com o seu **ID do Telegram**.
5. Coloque esse ID em `TELEGRAM_AUTORIZADOS` no `wrangler.toml` (ou no painel) e faça o deploy.

## App no celular (sem Telegram) e Atalhos da Siri

- Peça o link ao bot do Telegram com `/app` (ou use `/app?k=<mesma chave do painel>`).
- iPhone: abra no **Safari** → Compartilhar → **Adicionar à Tela de Início**.
- Botões: **Foto do cupom**, **QR Code** (lido no próprio celular → dados da SEFAZ), **Áudio** e **Texto ou pergunta**.
- Os gastos do app entram na mesma conta (dono `app`) e aparecem no painel, na planilha e nas consultas pelo Telegram.

### Siri — `POST /app/registrar?k=<chave>&formato=texto`
Aceita: arquivo bruto (`image/*`, `application/pdf`), `multipart/form-data` (campo `arquivo`), texto puro
(ditado ou link do QR Code) ou JSON `{tipo, data(base64), mime, texto}`. Com `formato=texto` a resposta é texto simples;
com `formato=voz`, sem emojis e com valores por extenso ("76,94 reais") — ideal para a Siri ler em voz alta.

## Testadores (convites) e informativos

- Telegram (só você): `/convidar Nome` cria um link exclusivo · `/convidados` lista · `/revogar Nome` · `/reativar Nome` · `/link Nome`.
- Cada testador tem conta própria (`conv:<id>`), pasta própria de comprovantes (`testadores/<id>/`) e limite de 30 registros com IA por dia.
  Os seus comprovantes ficam em `pessoal/`. A planilha mostra só os seus gastos.
- Informativo: `/hoje` e `/semana` no Telegram; envio automático às 21h (diário) e domingo às 20h (semanal), horário de Brasília.
  No app: bloco "Informativo" (Hoje / Últimos 7 dias). Para Siri/Automação: `GET /app/informativo?k=<chave>&periodo=dia|semana&formato=voz|texto`.
