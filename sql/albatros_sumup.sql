-- ============================================================
-- Albatros: i pagamenti del POS SumUp, dal "transactions report" CSV di SumUp. Una riga per
-- transazione; si confrontano col POS scritto nelle giornate dell'app (Cruscotto > Corrispettivi).
-- Ricaricare un report non duplica: la chiave è il Riferimento della transazione.
-- data = la giornata a cui va il pagamento (prima delle 5 di mattina è ancora la giornata prima).
-- Da eseguire nell'SQL Editor di Supabase (si può rieseguire).
-- ============================================================

create table if not exists albatros_sumup (
  riferimento text primary key,
  data date not null,
  eseguito_il timestamp not null,
  importo numeric(12,2) not null,
  commissione numeric(12,2) not null default 0,
  circuito text,
  descrizione text,
  id_versamento text,
  caricato_il timestamptz not null default now(),
  caricato_da bigint references utenti(id) on update cascade on delete set null
);
create index if not exists albatros_sumup_data on albatros_sumup (data);

-- Chiusa a chi non è entrato, come tutte le tabelle (vedi sql/accesso_supabase_auth.sql).
alter table albatros_sumup enable row level security;
drop policy if exists app_accesso on albatros_sumup;
create policy app_accesso on albatros_sumup for all to authenticated
  using ((select riservato.puo_operare())) with check ((select riservato.puo_operare()));
