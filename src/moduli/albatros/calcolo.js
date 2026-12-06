// ============================================================
// Albatros: conti della cassa del centro sportivo. Sole funzioni pure, senza Supabase né React,
// così si provano in Node (npm run prova:albatros).
// ============================================================

// Le categorie (del listino e delle spese) stanno in albatros_categorie e si cambiano dal
// Configuratore: qui solo come leggerle.
export const categorieDi = (categorie, tipo, { ancheArchiviate = false } = {}) => (categorie || [])
  .filter(c => c.tipo === tipo && (ancheArchiviate || c.attiva))
  .sort((x, y) => x.ordine - y.ordine || x.nome.localeCompare(y.nome));
// Le categorie delle spese sono a due livelli, come nel modulo Spese di BFM: le principali
// (gruppo = true) raggruppano le secondarie (padre_id), e una spesa va sempre a una secondaria. Le
// secondarie non ancora raggruppate (padre_id null) si usano lo stesso. Il listino funziona allo
// stesso modo (il Bar diviso come le spese del bar, per metterli a confronto).
// L'albero: le principali con le loro secondarie, e le secondarie non raggruppate (senza figlie).
export function alberoCategorie(categorie, tipo, { ancheArchiviate = false } = {}) {
  const tutte = categorieDi(categorie, tipo, { ancheArchiviate });
  // Come nel Configuratore delle spese: prima le principali, nel loro ordine, poi le secondarie
  // ancora da raggruppare (le due liste si numerano ognuna per conto suo).
  const cima = tutte.filter(c => c.padre_id == null);
  const ordinate = tipo === 'spesa' ? [...cima.filter(c => c.gruppo), ...cima.filter(c => !c.gruppo)] : cima;
  return ordinate.map(c => ({ ...c, figlie: c.gruppo ? tutte.filter(f => f.padre_id === c.id) : [] }));
}
// Le categorie sceglibili per una spesa (le secondarie), in ordine d'albero.
export const foglieCategorie = (categorie, tipo) => alberoCategorie(categorie, tipo).flatMap(c => (c.gruppo ? c.figlie : [c]));
export const categoriaFoglia = (categorie, id) => {
  const c = (categorie || []).find(x => x.id === id);
  return !!c && !c.gruppo;
};
// La posizione di ogni categoria nell'albero (principali e secondarie), per ordinare le voci.
export const posizioniAlbero = (categorie, tipo, opzioni) =>
  new Map(alberoCategorie(categorie, tipo, opzioni).flatMap(c => [c, ...c.figlie]).map((c, i) => [c.id, i]));
// Le voci di una categoria con ore_campo (o figlia di una che ce l'ha) dicono quante ore di campo
// vale una vendita e se è a tariffa speciale (sql/albatros_ore_campo.sql).
export const categoriaConOreCampo = (categorie, id) => {
  const c = (categorie || []).find(x => x.id === id);
  if (!c) return false;
  if (c.ore_campo) return true;
  const padre = c.padre_id != null ? (categorie || []).find(x => x.id === c.padre_id) : null;
  return !!padre?.ore_campo;
};
// Le ore campo fatte nelle righe (quantità × ore della voce), quelle a tariffa speciale, e per voce.
// Le voci composte contano con le voci che le compongono (vedi espandiRighe).
export function oreCampo(righe, listino) {
  righe = espandiRighe(righe);
  const voci = new Map((listino || []).map(v => [v.id, v]));
  const perVoce = new Map();
  let ore = 0, speciali = 0;
  (righe || []).forEach(r => {
    const v = voci.get(r.voce_id);
    const h = Number(v?.ore_campo) || 0;
    if (!h) return;
    const tot = Math.round(Number(r.quantita) * h * 100) / 100;
    ore += tot;
    if (v.tariffa_speciale) speciali += tot;
    const x = perVoce.get(v.id) || { voce: v, quantita: 0, ore: 0 };
    x.quantita += Number(r.quantita) || 0;
    x.ore = Math.round((x.ore + tot) * 100) / 100;
    perVoce.set(v.id, x);
  });
  return { ore: Math.round(ore * 100) / 100, speciali: Math.round(speciali * 100) / 100, perVoce: [...perVoce.values()].sort((a, b) => b.ore - a.ore) };
}
// Le ore scritte all'italiana: 1,5 h.
export const testoOre = (h) => `${String(Math.round((Number(h) || 0) * 100) / 100).replace('.', ',')} h`;
// Una categoria e le sue sottocategorie: per i filtri, dove scegliere la categoria vuol dire anche le figlie.
export const conSottocategorie = (categorie, id) => [id, ...(categorie || []).filter(f => f.padre_id === id).map(f => f.id)];
// Il nome di una categoria, col padre davanti se è una sottocategoria: "Bar › Bibite".
export const nomeCategoria = (categorie, id) => {
  const c = (categorie || []).find(x => x.id === id);
  if (!c) return 'Senza categoria';
  const padre = c.padre_id != null ? (categorie || []).find(x => x.id === c.padre_id) : null;
  return padre ? `${padre.nome} › ${c.nome}` : c.nome;
};
// Valore di una tendina di categoria: null = nessuna scelta ancora, vale la prima categoria
// sceglibile; '' = senza categoria; altrimenti l'id come testo.
// Nel listino una voce nuova non prende la prima categoria da sola (era così che le voci finivano
// in una categoria a caso): finché non si sceglie, la categoria è undefined, "da scegliere".
export const idCategoriaScelta = (valore, categorie, tipo) =>
  (valore == null ? (tipo === 'listino' ? undefined : (foglieCategorie(categorie, tipo)[0]?.id ?? null)) : (Number(valore) || null));

// Chi può pagare una spesa: solo questi tre enti.
export const ENTI = [
  { id: 'albatros', label: 'Albatros' },
  { id: 'bfm', label: 'BFM' },
  { id: 'lama', label: 'Lama' },
];
// I soci ricevono pagamenti (utili, prelievi) ma non pagano spese: non sono fra gli ENTI.
const ALTRI_BENEFICIARI = [{ id: 'soci', label: 'Soci' }];
export const etichettaEnte = (id) => [...ENTI, ...ALTRI_BENEFICIARI].find(e => e.id === id)?.label || id;

// I pagamenti a Lama, a BFM e ai soci, fatti da Albatros o da BFM (tabella albatros_pagamenti).
export const CAUSALI_PAGAMENTO = [
  { id: 'rimborso', label: 'Rimborso spese' },
  { id: 'stipendio', label: 'Stipendio' },
  { id: 'utili', label: 'Utili / prelievo soci' },
  { id: 'altro', label: 'Altro' },
];
export const METODI_PAGAMENTO = [
  { id: 'contanti', label: 'Contanti' },
  { id: 'bonifico', label: 'Bonifico' },
  { id: 'altro', label: 'Altro' },
];
export const etichettaCausale = (id) => CAUSALI_PAGAMENTO.find(c => c.id === id)?.label || id;
export const etichettaMetodo = (id) => METODI_PAGAMENTO.find(m => m.id === id)?.label || id;

// La posizione di Lama o BFM verso Albatros: le spese che ha pagato per il centro, i rimborsi che
// ha ricevuto, quanto resta da rimborsargli, e gli altri pagamenti (stipendi e simili) a parte.
export function posizioneEnte(ente, spese, pagamenti) {
  const tot = (elenco) => r2(elenco.reduce((t, x) => t + num(x.importo), 0));
  const speseEnte = tot((spese || []).filter(s => s.ente === ente));
  const suoi = (pagamenti || []).filter(p => p.beneficiario === ente);
  const rimborsi = tot(suoi.filter(p => p.causale === 'rimborso'));
  const altri = tot(suoi.filter(p => p.causale !== 'rimborso'));
  return { spese: speseEnte, rimborsi, daRimborsare: r2(speseEnte - rimborsi), altri };
}

// Con cosa Albatros paga una spesa (albatros_spese.metodo). Vuoto = contanti, come le prime spese.
// "Da pagare": comprata ma non ancora pagata, non tocca né i contanti né il conto finché non si
// sceglie con cosa è stata pagata.
// Carta e conto (bonifici, addebiti, oneri) arrivano solo dall'estratto conto (vedi banca.js): a
// mano si scrivono i contanti, o una spesa da pagare. Le spese con carta scritte a mano prima
// restano carta, finché non si legano al loro movimento.
export const METODI_SPESA = [
  { id: 'contanti', label: 'Contanti' },
  { id: 'da_pagare', label: 'Da pagare' },
];
// Una spesa con carta scritta a mano che nell'estratto conto non c'è (ancora): non esiste. Non si
// vede in nessuna vista e non si conta nel Cashflow; arrivato il suo movimento le si lega (stesso
// importo, entro 10 giorni) e torna, col dettaglio che aveva. Così niente è contato due volte.
export const nonInBanca = (s) => s.movimento_id == null && s.spesa_bfm_id == null && (s.metodo === 'carta' || s.metodo === 'conto');
const pagataConCarta = (s) => s.metodo === 'carta' || s.metodo === 'conto';
export const spesaDaPagare = (s) => s.ente === 'albatros' && s.metodo === 'da_pagare';
export const etichettaMetodoSpesa = (s) => (s.metodo === 'carta' ? 'carta' : s.metodo === 'conto' ? 'dal conto' : s.metodo === 'da_pagare' ? 'da pagare' : 'contanti');

// I trasferimenti fra le due tasche di Albatros (albatros_trasferimenti): versati = dai contanti al
// conto, prelevati = dal conto ai contanti. Non cambiano il saldo, solo dove stanno i soldi.
export const TASCHE = [
  { id: 'contanti', label: 'Contanti in mano' },
  { id: 'conto', label: 'Conto' },
];
export const etichettaTasca = (id) => TASCHE.find(t => t.id === id)?.label || id;
const trasferiti = (trasferimenti, da) => r2((trasferimenti || []).filter(t => t.da === da).reduce((s, t) => s + num(t.importo), 0));

// --- Acconti (albatros_acconti) ---
// Un acconto è versato su una voce del listino per un giorno che deve venire. I soldi entrano il
// giorno del versamento, qualunque cosa succeda dopo; il giorno di riferimento si conferma, ed è
// incasso di quella giornata. Disdetto, si rimborsa (esce dalla cassa o dal conto) o si trattiene.
export const METODI_ACCONTO = [
  { id: 'contanti', label: 'Contanti' },
  { id: 'pos', label: 'POS' },
  { id: 'bonifico', label: 'Bonifico' },
];
export const STATI_ACCONTO = [
  { id: 'atteso', label: 'Da confermare' },
  { id: 'confermato', label: 'Confermato' },
  { id: 'rimborsato', label: 'Rimborsato' },
  { id: 'trattenuto', label: 'Trattenuto' },
];
export const etichettaMetodoAcconto = (id) => METODI_ACCONTO.find(m => m.id === id)?.label || id;
export const etichettaStatoAcconto = (id) => STATI_ACCONTO.find(x => x.id === id)?.label || id;
const sommaImporti = (elenco) => r2((elenco || []).reduce((t, a) => t + num(a.importo), 0));
// Gli acconti confermati per una giornata: entrano nella sua quadratura.
export const accontiConfermati = (acconti, data) => sommaImporti((acconti || []).filter(a => a.stato === 'confermato' && a.data_riferimento === data));
// Si conferma solo quando il giorno è arrivato (oggi = giornataDiLavoro).
// Su una voce si prende un acconto se la sua categoria lo consente (albatros_categorie.acconti,
// dal Configuratore: il bar no). Prima di sql/albatros_acconti.sql la colonna non c'è: allora sì.
export const accontoSullaVoce = (voce, categorie) => (categorie || []).find(c => c.id === voce?.categoria_id)?.acconti ?? true;
export const accontoConfermabile = (acconto, oggi) => acconto?.stato === 'atteso' && acconto.data_riferimento <= oggi;
// Dove sono finiti i soldi degli acconti: versati in contanti o sul conto, rimborsati dall'uno o dall'altro.
export function movimentiAcconti(acconti) {
  const elenco = acconti || [];
  const rimborsati = elenco.filter(a => a.stato === 'rimborsato');
  return {
    versatiContanti: sommaImporti(elenco.filter(a => a.metodo === 'contanti')),
    versatiConto: sommaImporti(elenco.filter(a => a.metodo !== 'contanti')),
    rimborsatiContanti: sommaImporti(rimborsati.filter(a => a.rimborso_metodo === 'contanti')),
    rimborsatiConto: sommaImporti(rimborsati.filter(a => a.rimborso_metodo !== 'contanti')),
    inAttesa: sommaImporti(elenco.filter(a => a.stato === 'atteso')),
  };
}

// I contanti di Albatros in mano: ritirati alle chiusure, meno le spese pagate da Albatros in
// contanti, meno i pagamenti che Albatros ha fatto in contanti, meno i versamenti sul conto, più i
// prelievi dal conto, più gli acconti presi in contanti, meno quelli rimborsati in contanti.
export function contantiAlbatros(chiusure, spese, pagamenti, trasferimenti = [], acconti = []) {
  const ritirati = r2((chiusure || []).filter(c => c.chiusa_il).reduce((t, c) => t + Math.max(quadratura(c, []).ritirato, 0), 0));
  const speseAlbatros = r2((spese || []).filter(s => s.ente === 'albatros' && !pagataConCarta(s) && !spesaDaPagare(s)).reduce((t, s) => t + num(s.importo), 0));
  const pagatiInContanti = r2((pagamenti || []).filter(p => p.pagante === 'albatros' && p.metodo === 'contanti').reduce((t, p) => t + num(p.importo), 0));
  const versati = trasferiti(trasferimenti, 'contanti');
  const prelevati = trasferiti(trasferimenti, 'conto');
  const { versatiContanti: accontiIn, rimborsatiContanti: accontiOut } = movimentiAcconti(acconti);
  return { ritirati, speseAlbatros, pagatiInContanti, versati, prelevati, accontiIn, accontiOut, inMano: r2(ritirati - speseAlbatros - pagatiInContanti - versati + prelevati + accontiIn - accontiOut) };
}

// Il conto di Albatros, dove arrivano gli incassi POS: meno le spese pagate con carta e i pagamenti
// che Albatros non ha fatto in contanti (bonifico, altro), più i contanti versati, meno i prelievi.
// Più gli acconti presi con POS o bonifico, meno quelli rimborsati dal conto.
// Contanti in mano + conto = saldo.
export function contoAlbatros(chiusure, spese, pagamenti, trasferimenti = [], acconti = []) {
  const pos = r2((chiusure || []).filter(c => c.chiusa_il).reduce((t, c) => t + quadratura(c, []).pos, 0));
  const speseCarta = r2((spese || []).filter(s => s.ente === 'albatros' && pagataConCarta(s) && !nonInBanca(s)).reduce((t, s) => t + num(s.importo), 0));
  const pagati = r2((pagamenti || []).filter(p => p.pagante === 'albatros' && p.metodo !== 'contanti').reduce((t, p) => t + num(p.importo), 0));
  const versati = trasferiti(trasferimenti, 'contanti');
  const prelevati = trasferiti(trasferimenti, 'conto');
  const { versatiConto: accontiIn, rimborsatiConto: accontiOut } = movimentiAcconti(acconti);
  return { pos, speseCarta, pagati, versati, prelevati, accontiIn, accontiOut, saldo: r2(pos - speseCarta - pagati + versati - prelevati + accontiIn - accontiOut) };
}

export const num = (n) => Number(n) || 0;
export const r2 = (n) => Math.round(num(n) * 100) / 100;
export const euro = (n) => `€${r2(n).toFixed(2)}`;

// Data locale "YYYY-MM-DD". Dopo mezzanotte e fino alle 5 la serata è ancora quella di ieri:
// chi chiude all'una non deve ricordarsi di cambiare la data.
export const isoDi = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const giornataDiLavoro = (adesso = new Date()) => {
  const d = new Date(adesso);
  if (d.getHours() < 5) d.setDate(d.getDate() - 1);
  return isoDi(d);
};

// Date "YYYY-MM-DD" a mezzogiorno locale, così il cambio dell'ora legale non sposta il giorno.
const dataDi = (iso) => { const [a, m, g] = iso.split('-').map(Number); return new Date(a, m - 1, g, 12); };
export const aggiungiGiorni = (iso, n) => { const d = dataDi(iso); d.setDate(d.getDate() + n); return isoDi(d); };
// Il lunedì della settimana di una data: le settimane vanno da lunedì a domenica.
export const lunediDi = (iso) => aggiungiGiorni(iso, -((dataDi(iso).getDay() + 6) % 7));

// Il dettaglio di una spesa: le voci scritte dentro lo scontrino, che non ne superano il totale.
export function dettaglioSpesa(spesa, righe) {
  const totale = r2(spesa?.importo);
  const dettagliato = r2((righe || []).reduce((t, x) => t + num(x.importo), 0));
  return { totale, dettagliato, nonDettagliato: r2(totale - dettagliato), quota: totale > 0 ? Math.min(dettagliato / totale, 1) : 0 };
}
// Le categorie delle spese sono un solo livello. Una spesa semplice ha la sua categoria in testata;
// uno scontrino (multicategoria) no: le categorie stanno sulle sue voci, e quello che non è ancora
// dettagliato non ha categoria, è "da dettagliare" (vedi sql/albatros_spese_multicategoria.sql).
export const spesaMulticategoria = (spesa) => !!spesa?.multicategoria;
// Il filtro che raccoglie la parte non dettagliata degli scontrini.
export const DA_DETTAGLIARE = 'da_dettagliare';
// Quanto di una spesa va a una categoria (null = senza categoria, DA_DETTAGLIARE = la parte non
// dettagliata degli scontrini): di una spesa semplice conta la testata, di uno scontrino le voci.
export function importoInCategoria(spesa, voci, categoriaId) {
  if (!spesaMulticategoria(spesa)) return categoriaId !== DA_DETTAGLIARE && (spesa.categoria_id ?? null) === (categoriaId ?? null) ? r2(spesa.importo) : 0;
  if (categoriaId === DA_DETTAGLIARE) return Math.max(dettaglioSpesa(spesa, voci).nonDettagliato, 0);
  return r2((voci || []).filter(v => (v.categoria_id ?? null) === (categoriaId ?? null)).reduce((t, v) => t + num(v.importo), 0));
}
// Quanto di una spesa va a un gruppo di categorie (una categoria e le sue sottocategorie).
export const importoInCategorie = (spesa, voci, ids) => r2((ids || []).reduce((t, id) => t + importoInCategoria(spesa, voci, id), 0));
// Si apre per scriverci le voci solo uno scontrino.
export const spesaDettagliabile = (spesa) => spesaMulticategoria(spesa);
export const rigaSpesaConsentita = (spesa, righe, importo) => r2(dettaglioSpesa(spesa, righe).dettagliato + num(importo)) <= r2(spesa?.importo);
// Cambiare l'importo di una voce: il dettaglio, tolta la voce com'era, non deve superare il totale.
export const modificaVoceConsentita = (spesa, righe, voce, importo) => rigaSpesaConsentita(spesa, (righe || []).filter(r => r.id !== voce.id), importo);
// Una voce appena scritta resta da salvare (albatros_spese_righe.salvata = false): finché non si
// preme "Salva il dettaglio" la cambia o la toglie chiunque. Salvata, solo l'amministratore. Prima
// di sql/albatros_spese_righe_salvate.sql la colonna non c'è: le voci sono tutte salvate.
export const voceDaSalvare = (voce) => voce?.salvata === false;
// "Senza categoria" non si sceglie più: una voce di scontrino senza categoria (o su una categoria
// che nel frattempo ha sottocategorie) è da completare, e chiunque la può completare.
export const voceDaCompletare = (voce, categorie) => !!voce && !voce.automatica && 'categoria_id' in voce
  && (voce.categoria_id == null || !categoriaFoglia(categorie, voce.categoria_id));
export const voceCorreggibile = (voce, puoCorreggere, categorie) => !voce?.automatica
  && (!!puoCorreggere || voceDaSalvare(voce) || (!!categorie && voceDaCompletare(voce, categorie)));

// Le commissioni bancarie sommate a una spesa (operazioniBanca) stanno nel suo importo, ma in uno
// scontrino non sono roba da dettagliare: diventano una voce automatica, che non si tocca, nella
// categoria degli oneri bancari: Servizi accessori › Banca (o, se non c'è, una che si chiami "Oneri
// bancari"). Così lo scontrino da 235,60 € + 0,50 € di commissioni è tutto dettagliato con le voci
// da 235,60 €.
export const categoriaOneriBancari = (categorie) => {
  const spesa = (categorie || []).filter(c => c.tipo === 'spesa' && !c.gruppo && c.attiva);
  const padreDi = (c) => (categorie || []).find(p => p.id === c.padre_id);
  const banca = spesa.find(c => /^banca$/i.test(c.nome.trim()) && /^servizi accessori$/i.test(padreDi(c)?.nome?.trim() || ''));
  return (banca || spesa.find(c => /oneri bancari|commissioni bancarie/i.test(c.nome)))?.id ?? null;
};
// vociPer: id spesa -> voci salvate; oneriPer: Map id spesa -> commissioni sommate (positive).
export function conVociOneri(spese, vociPer, oneriPer, categorie) {
  const categoria_id = categoriaOneriBancari(categorie);
  const esito = { ...(vociPer || {}) };
  (spese || []).forEach(s => {
    const oneri = r2(oneriPer?.get(s.id) || 0);
    if (!spesaMulticategoria(s) || !(oneri > 0)) return;
    esito[s.id] = [...(esito[s.id] || []), { id: `oneri-${s.id}`, spesa_id: s.id, descrizione: 'Commissioni bancarie', importo: oneri, categoria_id, automatica: true, salvata: true }];
  });
  return esito;
}

// Il periodo dei filtri di Chiusure, Spese e Incassi: una settimana, un mese o un anno. Si parte
// dal mese corrente; passando da un tipo all'altro gli altri restano dov'erano.
export const periodoIniziale = () => { const oggi = giornataDiLavoro(); return { tipo: 'mese', mese: oggi.slice(0, 7), lunedi: lunediDi(oggi), anno: oggi.slice(0, 4) }; };
// Come si dice il periodo nelle frasi: "Incassato del mese", "Nessuna spesa in quest'anno".
const DICITURE_PERIODO = {
  settimana: { del: 'della settimana', in: 'in questa settimana' },
  mese: { del: 'del mese', in: 'in questo mese' },
  anno: { del: "dell'anno", in: "in quest'anno" },
};
export const dicituraPeriodo = (periodo, forma) => (DICITURE_PERIODO[periodo.tipo] || DICITURE_PERIODO.mese)[forma];
// Primo e ultimo giorno del periodo, compresi.
export function intervalloPeriodo({ tipo, mese, lunedi, anno }) {
  if (tipo === 'settimana') return [lunedi, aggiungiGiorni(lunedi, 6)];
  if (tipo === 'anno') return [`${anno}-01-01`, `${anno}-12-31`];
  const [a, m] = mese.split('-').map(Number);
  return [`${mese}-01`, isoDi(new Date(a, m, 0))];
}

// Una riga che viene da una voce composta (espandiRighe) ha già il suo importo.
export const totaleRiga = (r) => (r.importo != null ? r2(r.importo) : r2(num(r.quantita) * num(r.prezzo)));
export const sommaRighe = (righe) => r2((righe || []).reduce((s, r) => s + totaleRiga(r), 0));

// La quadratura di una giornata. chiusura.contanti sono i contanti INCASSATI, senza il fondo cassa:
// è così che i ragazzi contano, tenendo da parte il fondo. L'incassato è POS + contanti e si
// confronta col battuto. Il fondo resta in cassa da una sera all'altra e serve solo a sapere quanto
// c'è in cassa e quanto si ritira: in cassa ci sono contanti + fondo di partenza, si lascia
// fondo_lasciato, il resto lo ritirano i ragazzi: sono contanti di Albatros.
// Le spese non c'entrano: si registrano a parte, nella scheda Spese.
// Gli acconti confermati per la giornata (acconti, un importo: vedi accontiConfermati) sono soldi
// già entrati nei giorni prima: non stanno nel POS né nei contanti della sera, ma sono incasso di
// questa giornata, e chiudono la differenza fra la voce battuta per intero e il saldo incassato.
//   nonSpecificato > 0  parte dell'incassato non ancora spiegata dalle righe (normale)
//   nonSpecificato < 0  le righe superano l'incassato: qualcosa è contato due volte, o manca un incasso
export function quadratura(chiusura, righe, acconti = 0) {
  const pos = r2(chiusura?.pos);
  const contanti = r2(chiusura?.contanti);
  const accontiGiorno = r2(acconti);
  const fondoPartenza = r2(chiusura?.fondo_partenza);
  const fondoLasciato = r2(chiusura?.fondo_lasciato);
  const contantiInCassa = r2(contanti + fondoPartenza);
  const ritirato = r2(contantiInCassa - fondoLasciato);
  const incassato = r2(pos + contanti + accontiGiorno);
  const specificato = sommaRighe(righe);
  const nonSpecificato = r2(incassato - specificato);
  const quota = incassato > 0 ? Math.min(specificato / incassato, 1) : (specificato > 0 ? 1 : 0);
  return { pos, contanti, acconti: accontiGiorno, fondoPartenza, contantiInCassa, fondoLasciato, ritirato, incassato, specificato, nonSpecificato, quota };
}

// --- L'andamento per giorno della settimana (Cruscotto > Incassi) ---
// Le giornate chiuse, ognuna col giorno della settimana (0 = lunedì), l'incassato e le ore campo.
export function giornatePerAndamento(chiusure, righe, acconti, listino) {
  const righePer = new Map();
  (righe || []).forEach(r => righePer.set(r.chiusura_id, [...(righePer.get(r.chiusura_id) || []), r]));
  return (chiusure || []).map(c => ({
    data: c.data, giorno: (dataDi(c.data).getDay() + 6) % 7,
    incasso: quadratura(c, [], accontiConfermati(acconti, c.data)).incassato,
    ore: oreCampo(righePer.get(c.id), listino).ore,
  }));
}
// Per ogni giorno della settimana la media per giornata chiusa, non la somma: in un mese i sabati
// possono essere cinque e i lunedì quattro. misura = 'incasso' o 'ore'. Un giorno senza giornate ha
// media null: non è il più debole, non si sa. debole = il giorno con la media più bassa, o null se non c'è niente da confrontare.
export function andamentoSettimanale(giornate, misura = 'incasso') {
  const media = (v) => (v.length ? r2(v.reduce((t, x) => t + x, 0) / v.length) : null);
  const giorni = Array.from({ length: 7 }, (_, giorno) => {
    const v = (giornate || []).filter(g => g.giorno === giorno).map(g => num(g[misura]));
    return { giorno, numero: v.length, media: media(v) };
  });
  const conDati = giorni.filter(g => g.numero > 0);
  const basso = conDati.reduce((m, g) => (m == null || g.media < m.media ? g : m), null);
  const alto = Math.max(0, ...conDati.map(g => g.media));
  return { giorni, media: media((giornate || []).map(g => num(g[misura]))), massimo: alto, debole: basso && basso.media < alto ? basso : null };
}
// Le settimane (da lunedì) con una giornata chiusa, dalla più vecchia: il valore di ogni giorno
// (null = nessuna giornata chiusa, che non è zero) e il totale.
export function settimaneAndamento(giornate, misura = 'incasso') {
  const per = new Map();
  (giornate || []).forEach(g => {
    const lunedi = lunediDi(g.data);
    const s = per.get(lunedi) || { lunedi, giorni: Array(7).fill(null), totale: 0 };
    s.giorni[g.giorno] = r2(num(s.giorni[g.giorno]) + num(g[misura]));
    s.totale = r2(s.totale + num(g[misura]));
    per.set(lunedi, s);
  });
  return [...per.values()].sort((a, b) => a.lunedi.localeCompare(b.lunedi));
}

// Il fondo di partenza proposto: quello lasciato all'ultima chiusura prima di questa giornata.
// precedente = la chiusura più recente con data anteriore e un fondo lasciato; null se non c'è.
export const fondoProposto = (precedente) => (precedente?.fondo_lasciato == null ? null : r2(precedente.fondo_lasciato));

// Il fondo confermato non è quello lasciato la sera prima: tra una chiusura e l'altra dalla
// cassa sono usciti, o entrati, dei soldi. Senza una chiusura precedente non c'è niente da confrontare.
export const fondoDiverso = (chiusura, precedente) =>
  !!chiusura?.chiusa_il && precedente?.fondo_lasciato != null && chiusura.fondo_partenza != null
  && r2(chiusura.fondo_partenza) !== r2(precedente.fondo_lasciato);

// Una giornata chiusa a cui manca parte del dettaglio: c'è un residuo che le voci non spiegano.
// Le giornate aperte non contano: POS e contanti si scrivono solo alla chiusura.
export const daSpecificare = (chiusura, q) => !!chiusura?.chiusa_il && q.nonSpecificato > 0;

// Una giornata chiusa senza fondo cassa (di solito chiusa prima che il fondo esistesse): il fondo
// si può ancora scrivere, perché è riempire un campo vuoto. Uno già scritto si cambia riaprendo.
export const fondoDaSpecificare = (chiusura) =>
  !!chiusura?.chiusa_il && !chiusura.centro_chiuso && chiusura.fondo_partenza == null && chiusura.fondo_lasciato == null;

// Si sta chiudendo la giornata di oggi in pieno giorno, e ieri non risulta chiusa: quasi certamente
// è la chiusura di ieri sera fatta il giorno dopo. ora = ora del giorno (0-23); la serata finisce
// alle 5 (giornataDiLavoro), quindi tra le 5 e le 17 "oggi" non è ancora stato lavorato.
// I giorni dell'ultima settimana prima di oggi non chiusi, dal più recente: quelli iniziati e
// rimasti aperti (iniziata = true) e quelli senza niente di scritto. Un giorno in cui il centro non
// ha lavorato si chiude a mano ("Centro chiuso"), quindi un giorno senza chiusura è da chiudere.
// chiusure = { data, chiusa_il } (almeno quelle della settimana).
export function giornateNonChiuse(oggi, chiusure, giorni = 7) {
  const per = new Map((chiusure || []).map(c => [c.data, c]));
  const elenco = [];
  for (let i = 1; i <= giorni; i++) {
    const data = aggiungiGiorni(oggi, -i);
    const c = per.get(data);
    if (!c?.chiusa_il) elenco.push({ data, iniziata: !!c });
  }
  return elenco;
}
// La giornata su cui aprire la Giornata:
// 1. la più recente iniziata e rimasta aperta, nella settimana (chi chiude la mattina dopo);
// 2. se oggi non c'è ancora niente, il giorno non chiuso più recente della settimana;
// 3. altrimenti oggi.
export function giornataDaProporre(oggi, chiusure) {
  const nonChiuse = giornateNonChiuse(oggi, chiusure);
  const iniziata = nonChiuse.find(g => g.iniziata);
  if (iniziata) return iniziata.data;
  if ((chiusure || []).some(c => c.data === oggi)) return oggi;
  return nonChiuse[0]?.data ?? oggi;
}

export const forseChiusuraDiIeri = (data, oggi, ora, ieriChiusa) => data === oggi && ora >= 5 && ora < 17 && !ieriChiusa;

// Una giornata chiusa non si modifica, nemmeno dall'amministratore: prima la riapre.
export const chiusuraModificabile = (chiusura) => !chiusura?.chiusa_il;

// I ragazzi possono solo aggiungere: POS e contanti li scrivono finché sono vuoti, poi li cambia
// solo l'amministratore. A giornata chiusa non li tocca nessuno.
export const cassaScrivibile = (chiusura, valoreSalvato, puoCorreggere) =>
  chiusuraModificabile(chiusura) && (puoCorreggere || valoreSalvato == null);

// Finché la giornata è aperta la composizione si modifica liberamente. Chiusa, i ragazzi possono
// solo aggiungere; togliere righe resta all'amministratore.
export const composizioneCorreggibile = (chiusura, puoCorreggere) => puoCorreggere || chiusuraModificabile(chiusura);

// Su una giornata chiusa il totale è fissato da POS, contanti e acconti confermati: le voci
// aggiunte spiegano il residuo, ma il battuto non può superare l'incassato.
export const aggiuntaConsentita = (chiusura, battuto, aggiunta, acconti = 0) =>
  chiusuraModificabile(chiusura) || r2(num(battuto) + num(aggiunta)) <= quadratura(chiusura, [], acconti).incassato;

// Toccare una voce frequente aggiunge 1 alla riga uguale già presente (stessa voce, stesso
// prezzo, stessa festa, stessa composizione) invece di accumulare righe da una unità.
export const rigaDaIncrementare = (righe, voce, festaId = null) =>
  (righe || []).find(r => r.voce_id === voce.id && r2(r.prezzo) === r2(voce.prezzo) && (r.festa_id ?? null) === (festaId ?? null)
    && chiaveComposizione(r.componenti) === chiaveComposizione(composizioneDaCopiare(voce))) || null;

// --- Voci composte (sql/albatros_feste_voci_composte.sql) ---
// Una voce del listino può essere fatta di altre voci: Merenda 7 € = Pizza 5 € + Coca Cola 2 €.
// voce.componenti (da albatros_listino_componenti) = [{ componente_id, quantita, importo }]: per
// una unità della voce, quante unità del componente e quanto valgono in tutto. Gli importi
// sommano al prezzo della voce.
export const voceComposta = (voce) => (voce?.componenti || []).length > 0;
export const sommaComponenti = (componenti) => r2((componenti || []).reduce((t, c) => t + num(c.importo), 0));
// La composizione da copiare sulla riga quando si batte la voce (albatros_righe.componenti), o
// null per una voce semplice: come il prezzo, cambiare il listino non riscrive il passato.
export const composizioneDaCopiare = (voce) => (voceComposta(voce)
  ? voce.componenti.map(c => ({ voce_id: c.componente_id, quantita: num(c.quantita) || 1, importo: r2(c.importo) }))
  : null);
// Per confrontare due composizioni: il jsonb di Postgres riordina le chiavi.
const chiaveComposizione = (componenti) => (Array.isArray(componenti) && componenti.length
  ? componenti.map(c => `${c.voce_id}:${r2(c.quantita)}:${r2(c.importo)}`).join('|')
  : '');
// Le righe con le voci composte sostituite dalle voci che le compongono, per le statistiche
// (incasso per categoria, ore campo). Il totale della riga si divide in proporzione agli importi
// della composizione copiata, anche se la riga è stata battuta a un prezzo diverso, e i centesimi
// avanzati vanno all'ultimo componente: la somma resta quella della riga. Ogni riga nata da un
// componente ha importo (vedi totaleRiga) e da_voce_id, la voce composta da cui viene.
// I totali della giornata (sommaRighe, quadratura) non cambiano: si possono fare sulle righe vere.
export function espandiRighe(righe) {
  return (righe || []).flatMap(r => {
    const comp = Array.isArray(r.componenti) ? r.componenti.filter(c => c && c.voce_id != null) : [];
    if (!comp.length) return [r];
    const totale = totaleRiga(r);
    const base = sommaComponenti(comp);
    let dato = 0;
    return comp.map((c, i) => {
      const quota = i === comp.length - 1 ? r2(totale - dato)
        : r2(base > 0 ? (totale * num(c.importo)) / base : totale / comp.length);
      dato = r2(dato + quota);
      return { ...r, voce_id: c.voce_id, quantita: r2(num(r.quantita) * (num(c.quantita) || 1)), importo: quota, da_voce_id: r.voce_id, componenti: null };
    });
  });
}

// Voci più usate, per i pulsanti rapidi: conta in quante righe compaiono, non le quantità, se no
// 300 caffè di un mese oscurano tutto il resto.
export function vociFrequenti(righe, listino, quante = 10) {
  const usi = new Map();
  (righe || []).forEach(r => usi.set(r.voce_id, (usi.get(r.voce_id) || 0) + 1));
  return (listino || [])
    .filter(v => v.attiva && usi.has(v.id))
    .sort((a, b) => usi.get(b.id) - usi.get(a.id) || a.nome.localeCompare(b.nome))
    .slice(0, quante);
}

const normalizza = (s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const voceDiNome = (listino, nome) => (listino || []).find(v => normalizza(v.nome) === normalizza(nome)) || null;

// Le spese di un periodo divise per categoria, per il Cruscotto: con la stessa logica dell'elenco
// delle spese (vedi importoInCategoria) una spesa semplice va tutta alla sua categoria, uno scontrino
// va alle categorie delle sue voci, e la parte non ancora dettagliata va in DA_DETTAGLIARE. Le spese
// con carta scritte a mano che non sono in banca non esistono, e non contano.
// Restituisce una Map: categoria (id, null = senza categoria, DA_DETTAGLIARE) -> { totale, spese: [{ spesa, importo }] }.
export function spesePerCategoria(spese, vociPer) {
  const gruppi = new Map();
  const aggiungi = (chiave, spesa, importo) => {
    if (!(importo > 0)) return;
    const g = gruppi.get(chiave) || { totale: 0, spese: [] };
    g.totale = r2(g.totale + importo);
    g.spese.push({ spesa, importo: r2(importo) });
    gruppi.set(chiave, g);
  };
  (spese || []).filter(s => !nonInBanca(s)).forEach(s => {
    const voci = (vociPer && vociPer[s.id]) || [];
    if (!spesaMulticategoria(s)) return aggiungi(s.categoria_id ?? null, s, r2(s.importo));
    const perVoce = new Map();
    voci.forEach(v => perVoce.set(v.categoria_id ?? null, r2((perVoce.get(v.categoria_id ?? null) || 0) + num(v.importo))));
    perVoce.forEach((importo, chiave) => aggiungi(chiave, s, importo));
    aggiungi(DA_DETTAGLIARE, s, dettaglioSpesa(s, voci).nonDettagliato);
  });
  return gruppi;
}
