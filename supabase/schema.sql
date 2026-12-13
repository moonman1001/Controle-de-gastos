-- Controle de Gastos via WhatsApp — esquema do banco (Supabase / Postgres)
-- Rode este arquivo inteiro no SQL Editor do Supabase.

create table if not exists gastos (
  id               bigint generated always as identity primary key,
  telefone         text        not null,              -- número de quem registrou (normalizado)
  data             date        not null,              -- data da compra
  estabelecimento  text,
  descricao        text,
  categoria        text        not null default 'outros',
  valor            numeric(12,2) not null check (valor > 0),
  forma_pagamento  text,                              -- pix, credito, debito, dinheiro...
  itens            jsonb,                             -- itens lidos do cupom (opcional)
  origem           text        not null default 'texto', -- foto | audio | texto | pdf | nfce
  criado_em        timestamptz not null default now()
);

create index if not exists gastos_telefone_data_idx on gastos (telefone, data desc);

-- Evita processar duas vezes a mesma mensagem (o WhatsApp reenvia webhooks)
create table if not exists mensagens_processadas (
  message_id  text primary key,
  recebida_em timestamptz not null default now()
);

-- RLS ligado e sem policies: só a service_role (usada pelo Worker) acessa.
alter table gastos                enable row level security;
alter table mensagens_processadas enable row level security;

-- Acesso pela API REST: só a service_role (usada pelo Worker).
grant usage on schema public to service_role;
grant select, insert, update, delete on gastos, mensagens_processadas to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Visão de apoio para conferir no painel do Supabase
create or replace view resumo_mensal with (security_invoker = true) as
select
  telefone,
  date_trunc('month', data)::date as mes,
  categoria,
  count(*)            as quantidade,
  sum(valor)::numeric(12,2) as total
from gastos
group by 1, 2, 3
order by mes desc, total desc;

-- Limpeza opcional: apaga IDs de mensagens com mais de 30 dias
-- delete from mensagens_processadas where recebida_em < now() - interval '30 days';

-- ── Comprovantes (fotos/PDFs dos recibos) ──────────────────────────────
alter table public.gastos add column if not exists comprovante text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprovantes', 'comprovantes', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

-- ── Duplicados, índice por data e fila de reprocessamento ─────────────
alter table public.gastos add column if not exists hash_arquivo text;
create index if not exists gastos_dono_data on public.gastos (telefone, data desc);
create index if not exists gastos_hash on public.gastos (hash_arquivo) where hash_arquivo is not null;

create table if not exists public.pendentes (
  id          bigint generated always as identity primary key,
  canal       text        not null,          -- telegram | whatsapp
  destino     text        not null,          -- chat/telefone para responder
  dono        text        not null,          -- identificador do usuário
  mensagem    jsonb       not null,          -- mensagem original (mídia é baixada de novo)
  tentativas  int         not null default 0,
  proxima_em  timestamptz not null default now(),
  criado_em   timestamptz not null default now()
);
alter table public.pendentes enable row level security;
grant select, insert, update, delete on public.pendentes to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ── Testadores convidados (cada um com conta "conv:<id>" e pasta própria) ──
create table if not exists public.convidados (
  id          bigint generated always as identity primary key,
  nome        text        not null,
  chave       text        not null unique,
  ativo       boolean     not null default true,
  limite_dia  int         not null default 30,     -- registros com IA por dia
  uso_dia     date,
  uso_qtd     int         not null default 0,
  criado_em   timestamptz not null default now()
);
alter table public.convidados enable row level security;
grant select, insert, update, delete on public.convidados to service_role;
grant usage, select on all sequences in schema public to service_role;
