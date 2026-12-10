-- ============================================================
-- Recall: un preventivo da richiamare a una data, che non e' ne' aperto ne' sfumato.
-- Da eseguire nell'SQL Editor di Supabase, PRIMA di pubblicare il codice che lo usa.
--
-- Molti preventivi chiusi come "evento annullato" non erano persi: erano rimandati ("ci
-- risentiamo a fine ottobre", "ci tiene in considerazione"). Chiusi come sfumati, nessuno li
-- richiamava piu'. Lo stato "Recall" (preventivi.stato = 'Recall', nessun vincolo sui valori)
-- li tiene in Gestione con la data in cui sentire di nuovo il cliente.
--
--   "dataRecall"  il giorno in cui richiamare; null sui preventivi che non sono in Recall
--
-- Additiva e nullable: rieseguirla non tocca niente.
-- ============================================================

begin;
set local lock_timeout = '3s';

alter table preventivi add column if not exists "dataRecall" date;

commit;
