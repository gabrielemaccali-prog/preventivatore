  -- ============================================================
  -- Albatros: "Centro chiuso". Una giornata in cui il centro non ha lavorato si segna a mano dalla
  -- Giornata: si chiude senza incassi (POS e contanti a zero, fondo cassa invariato) e conta come
  -- chiusa. Serve a distinguere i giorni di chiusura dalle giornate dimenticate: un giorno della
  -- settimana passata senza chiusura ora risulta "non chiuso" e la Giornata lo propone.
  -- Le giornate a centro chiuso non contano nelle medie per giornata degli Incassi.
  -- Da eseguire nell'SQL Editor di Supabase (si può rieseguire).
  -- ============================================================
  
  alter table albatros_chiusure add column if not exists centro_chiuso boolean not null default false;
