-- ============================================================
-- Albatros: i corrispettivi del registratore di cassa, dal CSV dell'Agenzia delle Entrate
-- (Fatture e Corrispettivi > Corrispettivi > dati rilevati). Una riga per invio del registratore:
-- di solito una al giorno, a volte due (una chiusura in automatico a mezzanotte e una dopo), o una
-- a zero per un giorno di inattività. Si confrontano con le giornate dell'app nel Cruscotto >
-- Corrispettivi. Ricaricare un CSV non duplica: la chiave è l'Id invio.
-- data = la giornata a cui va l'invio (vedi giornataCorrispettivo in calcolo.js).
-- Da eseguire nell'SQL Editor di Supabase (si può rieseguire).
-- ============================================================

create table if not exists albatros_corrispettivi (
  id_invio text primary key,
  matricola text,
  data date not null,
  rilevato_il timestamp not null,
  trasmesso_il timestamp,
  ammontare numeric(12,2) not null default 0,   -- senza IVA
  imposta numeric(12,2) not null default 0,
  inattivo_da timestamp,
  inattivo_a timestamp,
  caricato_il timestamptz not null default now(),
  caricato_da bigint references utenti(id) on update cascade on delete set null
);
create index if not exists albatros_corrispettivi_data on albatros_corrispettivi (data);

-- Chiusa a chi non è entrato, come tutte le tabelle (vedi sql/accesso_supabase_auth.sql).
alter table albatros_corrispettivi enable row level security;
drop policy if exists app_accesso on albatros_corrispettivi;
create policy app_accesso on albatros_corrispettivi for all to authenticated
  using ((select riservato.puo_operare())) with check ((select riservato.puo_operare()));
