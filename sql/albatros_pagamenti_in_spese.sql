-- ============================================================
-- Albatros: stipendi, utili e altri pagamenti a Lama e ai soci diventano spese del centro, con la
-- loro categoria (così non finiscono fra le spese da completare). I rimborsi spese a Lama e BFM
-- restano pagamenti nel Cashflow: saldano spese già contate, non sono un costo.
-- Da eseguire nell'SQL Editor di Supabase (si può rieseguire: i pagamenti convertiti spariscono).
--
-- Le categorie: se c'è già una categoria delle spese che si chiama "Stipendi", "Utili soci" o
-- "Altri pagamenti" si usa quella; se no si creano sotto una principale "Personale e soci". Dopo
-- si possono rinominare o spostare nel Configuratore: le spese le seguono.
--
-- Si convertono solo quelli in contanti. Quelli dal conto (bonifico, altro) li porta già
-- l'estratto conto come spese: il pagamento scritto a mano è un doppione, e resta nel Cashflow per
-- eliminarlo a mano dopo averlo controllato (vedi la seconda tabella in fondo).
-- ============================================================

begin;

do $$
declare
  principale bigint; cat_stipendi bigint; cat_utili bigint; cat_altro bigint;
  prossimo int;
begin
  -- Una categoria (secondaria) col nome dato: quella che c'è, o una nuova sotto "Personale e soci".
  select id into cat_stipendi from albatros_categorie where tipo = 'spesa' and not coalesce(gruppo, false) and lower(btrim(nome)) = 'stipendi' order by attiva desc, id limit 1;
  select id into cat_utili from albatros_categorie where tipo = 'spesa' and not coalesce(gruppo, false) and lower(btrim(nome)) = 'utili soci' order by attiva desc, id limit 1;
  select id into cat_altro from albatros_categorie where tipo = 'spesa' and not coalesce(gruppo, false) and lower(btrim(nome)) = 'altri pagamenti' order by attiva desc, id limit 1;

  if cat_stipendi is null or cat_utili is null or cat_altro is null then
    select id into principale from albatros_categorie where tipo = 'spesa' and gruppo and lower(btrim(nome)) = 'personale e soci' limit 1;
    if principale is null then
      insert into albatros_categorie (tipo, nome, gruppo, padre_id, ordine, attiva)
      values ('spesa', 'Personale e soci', true, null, (select coalesce(max(ordine), 0) + 1 from albatros_categorie where tipo = 'spesa' and padre_id is null), true)
      returning id into principale;
    end if;
    select coalesce(max(ordine), 0) into prossimo from albatros_categorie where padre_id = principale;
    if cat_stipendi is null then
      prossimo := prossimo + 1;
      insert into albatros_categorie (tipo, nome, gruppo, padre_id, ordine, attiva) values ('spesa', 'Stipendi', false, principale, prossimo, true) returning id into cat_stipendi;
    end if;
    if cat_utili is null then
      prossimo := prossimo + 1;
      insert into albatros_categorie (tipo, nome, gruppo, padre_id, ordine, attiva) values ('spesa', 'Utili soci', false, principale, prossimo, true) returning id into cat_utili;
    end if;
    if cat_altro is null then
      prossimo := prossimo + 1;
      insert into albatros_categorie (tipo, nome, gruppo, padre_id, ordine, attiva) values ('spesa', 'Altri pagamenti', false, principale, prossimo, true) returning id into cat_altro;
    end if;
  end if;

  -- I pagamenti in contanti di Albatros a Lama e ai soci, tranne i rimborsi, diventano spese in contanti di Albatros.
  insert into albatros_spese (data, importo, descrizione, categoria_id, ente, metodo, multicategoria, creato_il, creato_da)
  select p.data, p.importo,
         left(case p.causale when 'stipendio' then 'Stipendio' when 'utili' then 'Utili / prelievo soci' else 'Pagamento' end
              || ' a ' || case p.beneficiario when 'lama' then 'Lama' else 'Soci' end
              || coalesce(' · ' || nullif(btrim(p.note), ''), ''), 300),
         case p.causale when 'stipendio' then cat_stipendi when 'utili' then cat_utili else cat_altro end,
         'albatros', 'contanti', false, p.creato_il, p.creato_da
    from albatros_pagamenti p
   where p.pagante = 'albatros' and p.beneficiario in ('lama', 'soci') and p.causale <> 'rimborso' and p.metodo = 'contanti';

  delete from albatros_pagamenti p
   where p.pagante = 'albatros' and p.beneficiario in ('lama', 'soci') and p.causale <> 'rimborso' and p.metodo = 'contanti';
end $$;

commit;

-- Controllo 1: le spese nate dai pagamenti, con la loro categoria.
select s.data, s.importo, s.descrizione, coalesce(p.nome || ' › ', '') || c.nome as categoria
from albatros_spese s
join albatros_categorie c on c.id = s.categoria_id
left join albatros_categorie p on p.id = c.padre_id
where lower(c.nome) in ('stipendi', 'utili soci', 'altri pagamenti')
order by s.data desc;

-- Controllo 2: i pagamenti rimasti nel Cashflow. I rimborsi e quelli a BFM restano; gli altri (dal conto) sono
-- probabilmente doppioni di spese arrivate dalla banca: controllali ed eliminali dal Cashflow.
select data, beneficiario, causale, metodo, importo, note
from albatros_pagamenti
where pagante = 'albatros'
order by (causale = 'rimborso'), data desc;
