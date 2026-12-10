import { useState, useEffect, useMemo, useCallback, Fragment } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../../lib/supabaseClient'
import { puoVedere } from '../../lib/permessi'
import { etichettaPartita, etichettaGiochiBreve, formattaDataGGMMAAAA, estraiDateDaPeriodo } from '../../lib/utils'
import {
  STATO_PREN, COSTO_ANNULLAMENTO, ETICHETTA_COSTO_ANNULLAMENTO,
  costiAnnullamentoDi, generaCompenso, STATO_PREVENTIVO, statoPreventivoDi, GIORNI_VALIDITA_PREVENTIVO,
  categoriaAnnullamentoDi, etichettaCategoriaAnnullamento, ETICHETTA_NON_CLASSIFICATO, giocata, trasformataInVoucher,
  annullataConPenale, incassoTrattenutoDi, sfumata, emessoNelGestionale, ETICHETTA_INIZIO_GESTIONALE, etichettaStatoPrenDi, classeBadgeStatoDi, OPZIONI_STATO_PREN, corrispondeStatoPren,
} from '../../lib/costanti'
import Icona from '../../components/Icona'
import { useOrdinamentoTabella } from '../../lib/ordinamentoTabella'
import { preventiviPerOperatore, lordizza, righeConsuntivo, trasfertePerData, giornataDelPeriodo } from '../compensi/calcolo'
import { risolutoreSedi, arrotonda2, suoCampoDi, idBar, barSeparato } from '../../lib/fornitori'
import { sommaImporti, statoFatturazione, daFatturarePrenotazione } from '../../lib/fatturazione'
import FiltroPeriodo from '../albatros/FiltroPeriodo'
import AnalisiPreventivi from './AnalisiPreventivi'
import Paginazione, { usePaginazione } from '../../components/Paginazione'
import { periodoIniziale, intervalloPeriodo } from '../albatros/calcolo'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine,
  PieChart, Pie, Cell
} from 'recharts'

// Il periodo si sceglie come nelle Prenotazioni (Tutto, Anno, Mese, Settimana); le schede ragionano
// per anno, mese (1-12) e settimana, e da lì non cambiano: un anno mostra i suoi mesi, "Tutto" gli anni.
// La settimana sta nel suo anno, e in più restringe le partite ai suoi sette giorni.
const scomponiPeriodo = (p) => (p.tipo === 'anno' ? { anno: p.anno, mese: '', settimana: null }
  : p.tipo === 'mese' ? { anno: p.mese.slice(0, 4), mese: String(Number(p.mese.slice(5, 7))), settimana: null }
    : p.tipo === 'settimana' ? { anno: p.lunedi.slice(0, 4), mese: '', settimana: intervalloPeriodo(p) }
      : { anno: '', mese: '', settimana: null });
const fuoriSettimana = (settimana, data) => !!settimana && (String(data) < settimana[0] || String(data).slice(0, 10) > settimana[1]);
const periodoAnnoCorrente = () => ({ ...periodoIniziale(), tipo: 'anno' });

const MESI = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

// Palette categoriale validata (dataviz skill): ordine fisso, mai riassegnata in base al filtro attivo.
const PALETTE_CATEGORICA = ['#2a78d6', '#1baf7a', '#eda100', '#008300', '#4a3aa7', '#e34948', '#e87ba4', '#eb6834'];
const COLORE_ALTRO = '#898781'; // ink muted, per "Non assegnato" / "Altro" / "Servizi accessori"
// Al primo livello i noleggi sono una meta' del lavoro, non un avanzo: qui hanno un colore loro,
// mentre piu' sotto restano il grigio con cui il resto del modulo li segna.
const FAMIGLIA_CAMPI = 'Campi';
const COLORI_FAMIGLIA = { [FAMIGLIA_CAMPI]: PALETTE_CATEGORICA[0], Noleggi: PALETTE_CATEGORICA[2] };
// Una riga con un nome ma senza gioco a catalogo e' un servizio accessorio: un pernotto, una
// personalizzazione. Non ha un centro di ricavo ne' una famiglia perche' non e' un gioco, e dirlo
// per nome evita di confonderla con un'assegnazione dimenticata -- che invece va sistemata.
const SERVIZI_ACCESSORI = 'Servizi accessori';
// Una partita senza campo e' un noleggio giocato dal cliente: non ha affitto ne' rinfresco, e quindi
// nessun centro di costo. I costi che porta -- il fornitore del gioco, gli operatori -- sono veri, e
// stanno tutti qui. Non e' un dato mancante, e chiamarlo "Non assegnato" lo faceva sembrare tale:
// quella scritta resta per i casi da sistemare, cioe' il campo cancellato dall'anagrafica e il campo
// senza centro di costo compilato.
const COSTI_NOLEGGI = 'Noleggi';
// Come si chiama la sede di una riga che non la dice: i preventivi vecchi non la scrivevano.
const SEDE_NON_INDICATA_ETICHETTA = 'Sede non indicata';
const eServizioAccessorio = (r) => r.giocoId == null && !!r.nome;
const COLORE_RICAVO = '#2a78d6';
// L'arancio delle FORSE e' quello del badge nelle prenotazioni (.badge-stato.forse): fondo chiaro
// e bordo scuro. Chiaro perche' un "forse" non e' un ricavo, e non deve pesare come il resto
// della colonna; il bordo perche' senza di lui, in una pila, si legge male.
const COLORE_FORSE = '#fed7aa';
const BORDO_FORSE = '#9a3412';
// L'asse del ricavo non si adatta ai dati: sale a scatti da 5.000 e arriva a 30.000, sempre.
// Un asse che si riadatta a ogni filtro fa sembrare uguali un mese da 3.000 e uno da 28.000 --
// in entrambi la colonna piu' alta tocca il bordo -- e due periodi non si confrontano piu' a
// occhio. Il tetto si alza, di 5.000 in 5.000, solo quando un periodo lo supererebbe: un asse
// piu' alto del previsto e' meglio di una colonna tagliata.
const PASSO_ASSE = 5000;
const TETTO_ASSE = 30000;
const etichettaAsse = (v) => (v === 0 ? '€0' : `${v < 0 ? '-' : ''}€${Math.abs(v) / 1000}k`);
const COLORE_COSTO = '#e34948';
const COLORE_MARGINE = '#008300';
const STROKE_ASSE = '#c3c2b7';
const STROKE_GRIGLIA = '#e1e0d9';
const INK_MUTED = '#898781';

const nettoRicavo = (p) => p.prezzoVenditaNetto != null ? parseFloat(p.prezzoVenditaNetto) : (parseFloat(p.prezzoVendita) || 0) / 1.22;
const nettoCampo = (p) => suoCampoDi(p) ? 0 : p.costoCampoNetto != null ? parseFloat(p.costoCampoNetto) : (parseFloat(p.costoCampo) || 0) / 1.22;
const nettoRinf = (p) => p.costoRinfrescoNetto != null ? parseFloat(p.costoRinfrescoNetto) : (parseFloat(p.costoRinfresco) || 0) / 1.22;
const nettoEreditato = (p) => p.ereditaCosti ? (parseFloat(p.costoEreditato) || 0) : 0;

// Un noleggio e' una partita senza un nostro campo: il gioco parte, il cliente ci gioca dove vuole.
// E' la stessa regola con cui la torta dei noleggi divide i ricavi, perche' due schede dello stesso
// modulo non possono contare i noleggi in due modi diversi.
const eNoleggio = (p) => !p.campoId;
// Il buffet c'e' quando e' stato scelto il tipo di rinfresco, non quando costa: un rinfresco
// compreso nel pacchetto costa zero ed e' stato servito lo stesso.
const conBuffet = (p) => !!String(p.tipoRinfresco || '').trim();

// Assegna un colore stabile per nome-centro in base alla posizione nell'elenco completo (ordine alfabetico),
// cosi' un centro mantiene sempre lo stesso colore anche cambiando i filtri attivi.
const mappaColoriCentri = (nomi) => {
  const ordinati = [...new Set(nomi.filter(Boolean))].sort();
  const mappa = {};
  ordinati.forEach((nome, i) => { mappa[nome] = PALETTE_CATEGORICA[i % PALETTE_CATEGORICA.length]; });
  return mappa;
};

const coloreCentro = (mappa, nome) => (nome === 'Non assegnato' || nome === 'Altro' || nome === SERVIZI_ACCESSORI || nome === COSTI_NOLEGGI)
  ? COLORE_ALTRO
  : (mappa[nome] || COLORE_ALTRO);

// Raggruppa le righe per centro, ordina per valore decrescente e piega la coda oltre le prime 7 voci in "Altro".
const raggruppaPerCentro = (righe, getCentro, getValore) => {
  const somme = {};
  righe.forEach(p => {
    const nome = getCentro(p);
    somme[nome] = (somme[nome] || 0) + getValore(p);
  });
  const voci = Object.entries(somme)
    .map(([nome, valore]) => ({ nome, valore }))
    .filter(v => v.valore > 0.001)
    .sort((a, b) => b.valore - a.valore);
  if (voci.length <= 7) return voci;
  const top = voci.slice(0, 7);
  const restoValore = voci.slice(7).reduce((s, v) => s + v.valore, 0);
  return [...top, { nome: 'Altro', valore: restoValore }];
};

// La torta dell'andamento si guarda da un punto di vista alla volta. Queste sono le divisioni
// possibili, nell'ordine in cui hanno senso, e per ognuna quella che si propone scendendo di un
// livello: dentro un campo o una sede si vuole sapere quale gioco, dentro un gioco per chi.
const DIVISIONI_TORTA = [
  { id: 'famiglia', etichetta: 'Campi e noleggi', poi: null },
  { id: 'campo', etichetta: 'Campo', poi: 'gioco' },
  { id: 'provincia', etichetta: 'Provincia', poi: 'campo' },
  { id: 'sede', etichetta: 'Sede', poi: 'gioco' },
  { id: 'gioco', etichetta: 'Gioco', poi: 'centro' },
  { id: 'centro', etichetta: 'Centro di ricavo', poi: 'gioco' },
];
const ETICHETTA_DIVISIONE = Object.fromEntries(DIVISIONI_TORTA.map(d => [d.id, d.etichetta]));
// "Altro" e' la coda piegata dalla torta, non un posto: non esiste un filtro che la ritrovi, e
// quindi e' l'unica fetta che non si apre. Tutte le altre, "Non assegnato" compreso, sono insiemi
// veri di righe, e guardarle da vicino e' spesso il modo di capire cosa c'e' da sistemare.
const fettaApribile = (nome) => nome !== 'Altro';
const prossimaDivisione = (dim, nome) => {
  if (dim === 'famiglia') return nome === FAMIGLIA_CAMPI ? 'campo' : 'sede';
  // La fetta dei noleggi compare anche dividendo per campo o per provincia: li' dentro si guarda
  // la sede da cui parte il gioco, che per un noleggio e' quello che il campo e' per una partita.
  if (nome === COSTI_NOLEGGI) return 'sede';
  return DIVISIONI_TORTA.find(d => d.id === dim)?.poi || dim;
};

// Come le righe scrivono "non parte da nessun magazzino": un extra, un servizio.
const SENZA_SEDE = '—';

const toISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addGiorni = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// Lunedì della settimana di una data: la settimana lavorativa comincia di lunedì, non di domenica.
const inizioSettimana = (d) => { const x = new Date(d); const g = x.getDay(); x.setDate(x.getDate() - (g === 0 ? 6 : g - 1)); x.setHours(0, 0, 0, 0); return x; };
const dataLocale = (iso) => { const [a, m, g] = String(iso).split('-').map(Number); return new Date(a, (m || 1) - 1, g || 1); };

// Su uno schermo stretto una torta a raggio fisso, con le etichette dei nomi attorno, esce dal
// riquadro: il raggio diventa una percentuale e delle etichette resta la sola percentuale, mentre
// i nomi li dice la legenda sotto.
const useSchermoStretto = (soglia = 640) => {
  const [stretto, setStretto] = useState(() => typeof window !== 'undefined' && window.innerWidth <= soglia);
  useEffect(() => {
    const query = window.matchMedia(`(max-width: ${soglia}px)`);
    const aggiorna = (e) => setStretto(e.matches);
    query.addEventListener('change', aggiorna);
    return () => query.removeEventListener('change', aggiorna);
  }, [soglia]);
  return stretto;
};

// Quanto e' lontana la destinazione di un preventivo, in km di sola andata. Il preventivatore lo
// scrive sul preventivo; dove non c'e' si prende il massimo dei km calcolati sulle righe, che e' la
// gamba piu' lunga del viaggio. Null quando non si sa: una distanza inventata direbbe cose
// sbagliate su quali preventivi si perdono.
const kmDi = (p) => {
  const scritto = parseFloat(p?.kmAndata);
  if (!isNaN(scritto) && scritto > 0) return scritto;
  const dalleRighe = (p?.gonfiabili || [])
    .map(g => parseFloat(g?.kmCalcolati))
    .filter(v => !isNaN(v) && v > 0);
  return dalleRighe.length ? Math.max(...dalleRighe) : null;
};

// Le sedi sono al nord, e oltre questa distanza un preventivo si perde piu' per la logistica che per
// il prezzo: guardare solo i vicini dice se il problema e' quello che chiediamo o quanto siamo lontani.
const SOGLIA_VICINI_KM = 200;

const ESITO = { VINTO: 'vinto', PERSO: 'perso', APERTO: 'aperto' };
// null = fuori dal conto: un annullato che non era una richiesta vera, o che e' passato a un'altra
// nostra formula, non e' ne' vinto ne' perso.
const esitoDi = (p) => {
  const stato = statoPreventivoDi(p);
  if (stato === STATO_PREVENTIVO.ANNULLATO && annullatoMaNonPerso(p)) return null;
  if (stato === STATO_PREVENTIVO.CONFERMATO || stato === STATO_PREVENTIVO.PRENOTATO) return ESITO.VINTO;
  if (stato === STATO_PREVENTIVO.ANNULLATO || stato === STATO_PREVENTIVO.AZIONE_RICHIESTA) return ESITO.PERSO;
  return ESITO.APERTO;
};

const formattaEuro = (v) => `€${(+v || 0).toFixed(2)}`;

// Gli annullamenti contati per categoria (vedi CATEGORIE_ANNULLAMENTO). Chi non ne ha una -- un
// annullamento fatto prima delle categorie e non ancora classificato -- fa gruppo a se', in fondo,
// perche' si veda quanto resta da sistemare.
const raggruppaPerCategoria = (righe, valoreDi = () => 0) => {
  const gruppi = {};
  righe.forEach(r => {
    const cat = categoriaAnnullamentoDi(r);
    const k = cat?.id || '';
    const g = (gruppi[k] = gruppi[k] || { chiave: k, categoria: cat, n: 0, valore: 0, righe: [] });
    g.n++; g.valore += valoreDi(r); g.righe.push(r);
  });
  return Object.values(gruppi)
    .map(g => ({ ...g, nome: g.categoria?.etichetta || ETICHETTA_NON_CLASSIFICATO, descrizione: g.categoria?.descrizione || 'Annullamenti senza categoria: vanno classificati.' }))
    .sort((a, b) => ordineGruppo(a) - ordineGruppo(b) || b.n - a.n || b.valore - a.valore);
};
// In fondo i non classificati, e sotto ancora le richieste non valide: non contano, e stanno dove
// non si confondono con quelle che contano.
const ordineGruppo = (g) => (g.categoria?.fuoriStatistiche ? 2 : g.chiave === '' ? 1 : 0);
// I colori degli esiti, gli stessi nel quadro, nelle barre dei perché e nelle legende: grigio come
// il badge SFUMATA, rosso per la prenotazione vera annullata dopo l'incasso. Le richieste non valide
// hanno la barra tratteggiata: ci sono, ma fuori dalle statistiche.
const COLORE_SFUMATE = '#94a3b8';
const COLORE_ANNULLATE_INCASSO = '#dc2626';
const TRATTEGGIO_FUORI_STATISTICHE = 'repeating-linear-gradient(45deg, #e2e8f0 0 3px, #ffffff 3px 6px)';
// Annullato si', ma non perso: il ricavo non se n'e' andato da nessuna parte. O la richiesta non
// era vera, o il cliente e' passato a un'altra nostra formula, o i soldi sono parcheggiati in un
// voucher e torneranno con la prenotazione nuova, o sono rimasti a noi come penale. Restano
// nell'elenco ma fuori dal valore perso e dalla conversione.
const annullatoMaNonPerso = (p) => {
  const cat = categoriaAnnullamentoDi(p);
  return trasformataInVoucher(p) || annullataConPenale(p) || !!(cat && (cat.fuoriStatistiche || cat.nonPerso));
};

// Nella colonna in pila il ricavo non e' una barra: e' l'altezza delle due messe insieme. Il tooltip
// lo dice per esteso, altrimenti l'unico numero che conta si dovrebbe sommare a mente.
const TooltipPila = ({ active, payload, label, campi = { costo: 'costo', margine: 'margine' } }) => {
  if (!active || !payload?.length) return null;
  const riga0 = payload[0].payload;
  const d = { ricavo: riga0.ricavo, costo: riga0[campi.costo], margine: riga0[campi.margine], forse: riga0.forse };
  const riga = (nome, valore, colore) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px' }}>
      <span style={{ color: colore }}>{nome}</span><span>{formattaEuro(valore)}</span>
    </div>
  );
  return (
    <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '8px 10px', fontSize: '0.85rem' }}>
      <div style={{ fontWeight: 700, marginBottom: '4px' }}>{label}</div>
      {riga('Ricavo', d.ricavo, COLORE_RICAVO)}
      {riga('Costo', d.costo, COLORE_COSTO)}
      {riga('Margine', d.margine, d.margine >= 0 ? COLORE_MARGINE : COLORE_COSTO)}
      {d.forse > 0 && riga('Forse (ricavo)', d.forse, BORDO_FORSE)}
    </div>
  );
};

// Il compenso che una partita si porta dietro. La quota della singola partita la calcola gia' il
// modulo compensi -- blocchi consecutivi, prima ora, ore successive, tetto giornaliero ripartito
// fra le partite del giorno -- e rifarla qui vorrebbe dire farle dire due numeri diversi. Quindi
// si riusa quella, e questo resta un lavoro di attribuzione.
//
// Il costo e' il LORDO: l'operatore incassa il netto, la ritenuta la versa l'azienda, e l'uscita
// e' la somma dei due. Le spese sono rimborsi e si sommano sopra, senza ritenuta.
//
// `soloOperatore` serve al consuntivo, che si ricostruisce un periodo per volta e un periodo
// appartiene a un operatore solo.
//
// Restituisce { [partita]: { [operatore]: { base, rettifiche, spese } } }, tutti netti.
// Il cruscotto deve sapere di chi e' ogni quota -- un operatore puo' essere gia' stato consuntivato e
// il suo collega no -- e deve poterla scomporre, perche' le tre parti non nascono nello stesso momento:
//   base        ore a tariffa piu' il bonus recensione: quello che la partita vale da come e' fatta
//   rettifiche  le correzioni scritte dopo (ore di viaggio, benzina): esistono perche' e' andata
//               diversamente dal previsto, quindi stanno nel consuntivo e non nella previsione
//   spese       rimborsi vivi (pedaggi, pranzi), esenti da ritenuta: anche questi si scoprono dopo
// Chi legge compone: il preventivo e' la sola base, il consuntivo e' tutto.
// `escludi(operatore, data)` lascia fuori le giornate che non riguardano questo conto: un periodo
// chiuso e' di un operatore solo, e una giornata gia' consuntivata non va calcolata con le tariffe di oggi.
const compensoPerOperatore = (prenotazioni, voci, par, escludi = () => false) => {
  const perPartita = {};
  preventiviPerOperatore(prenotazioni, voci, par, escludi).forEach(op => {
    op.giornate.forEach(g => {
      const partiteDelGiorno = g.blocchi.flatMap(b => b.partite);
      if (partiteDelGiorno.length === 0) return; // una spesa in un giorno senza partite non e' attribuibile
      const totaleQuote = partiteDelGiorno.reduce((s, x) => s + (x.compenso || 0), 0);
      const somma = (elenco, filtro) => elenco.filter(filtro).reduce((s, v) => s + (parseFloat(v.importo) || 0), 0);
      // Il bonus recensione non e' una correzione: vale un importo deciso dai parametri, come le ore.
      const eRecensione = (v) => !v.esente_ritenuta && v.tipo === 'recensione';
      const eRettifica = (v) => !v.esente_ritenuta && v.tipo !== 'recensione';
      const eSpesa = (v) => !!v.esente_ritenuta;
      // Le voci che dicono a quale partita si riferiscono vanno li'. Quelle che non lo dicono si
      // dividono in proporzione alle quote: sono costo di quella giornata, e la giornata e' fatta
      // di queste partite.
      const sparse = g.voci.filter(v => !v.riferimento);
      partiteDelGiorno.forEach(x => {
        const id = x.partita.id;
        const proprie = g.voci.filter(v => String(v.riferimento || '') === String(id));
        const quota = totaleQuote > 0 ? (x.compenso / totaleQuote) : (1 / partiteDelGiorno.length);
        const suo = (perPartita[id] = perPartita[id] || {});
        const gia = suo[op.id] || { base: 0, rettifiche: 0, spese: 0 };
        suo[op.id] = {
          base: gia.base + x.compenso + somma(proprie, eRecensione) + somma(sparse, eRecensione) * quota,
          rettifiche: gia.rettifiche + somma(proprie, eRettifica) + somma(sparse, eRettifica) * quota,
          spese: gia.spese + somma(proprie, eSpesa) + somma(sparse, eSpesa) * quota,
        };
      });
    });
  });
  return perPartita;
};

const costoDelCompenso = (q) => (q ? q.operatore + q.ritenuta : 0);

// La previsione: le ore a tariffa e il bonus recensione, con la ritenuta che ne deriva. Quello che
// e' stato aggiunto dopo non sta qui -- se ci stesse, preventivo e consuntivo direbbero sempre la
// stessa cifra e non ci sarebbe niente da confrontare.
const previstoDaQuota = (q, aliquota) => ({
  operatore: q.base,
  ritenuta: lordizza(q.base, aliquota).ritenuta,
  imponibile: q.base,
  rettifiche: q.rettifiche,
  spese: q.spese,
});

// Il costo che una partita ha oggi, con tutto quello che vi e' stato registrato sopra. Non e' la
// previsione del cruscotto: e' quanto si pagherebbe chiudendo adesso, ed e' il numero che serve alle
// schede Andamento e Per gioco, dove il costo deve esserci su tutte le partite, consuntivate o no.
const costoCorrenteDaQuota = (q, aliquota) => q.base + q.rettifiche + q.spese
  + lordizza(q.base + q.rettifiche, aliquota).ritenuta;
const sommaOperatori = (perOperatore) => Object.fromEntries(
  Object.entries(perOperatore).map(([id, q]) => [id, Object.values(q).reduce((s, v) => s + costoDelCompenso(v), 0)])
);

// Stile degli stati di prenotazione, gli stessi colori del modulo prenotazioni.
const COLORI_STATO_PREN = {
  [STATO_PREN.CONFERMATO]: '#16a34a',
  [STATO_PREN.ANNULLATA]: '#dc2626',
  [STATO_PREN.PREGRESSA]: '#64748b',
};
const coloreStatoPren = (s) => COLORI_STATO_PREN[s] || '#f59e0b';

// Le schede di andamento guardano solo le partite in piedi: un'annullata non ha prodotto niente, e
// se i suoi soldi sono diventati un voucher il ricavo arrivera' con la prenotazione nuova.
const nonInPiedi = (p) => p.stato === STATO_PREN.ANNULLATA;

// Il cruscotto invece le mostra tutte, e fuori dai totali tiene quelle che non muovono soldi:
// l'annullata senza costi segnati. Un'annullata con costi (il campo pagato lo stesso, gli
// operatori gia' sul posto) resta dentro: il ricavo non c'e', ma quei costi sono usciti davvero.
const fuoriDaiTotali = (p) => p.stato === STATO_PREN.ANNULLATA && costiAnnullamentoDi(p).size === 0;

// A che punto e' il consuntivo di un gruppo di voci: tutte chiuse, nessuna, oppure alcune.
// Un gruppo vuoto non ha niente da consuntivare, e lo si dice invece di spacciarlo per chiuso.
const statoConsuntivo = (voci) => {
  if (voci.length === 0) return 'vuoto';
  const chiuse = voci.filter(v => v.cons != null).length;
  if (chiuse === voci.length) return 'cons';
  return chiuse === 0 ? 'prev' : 'misto';
};
const ETICHETTA_CONSUNTIVO = { cons: 'Consuntivato', prev: 'Preventivo', misto: 'In parte consuntivato', vuoto: 'Niente da consuntivare' };

function Cruscotto({ user }) {
  // Si apre sull'andamento: e' la domanda da cui si parte -- come stiamo andando -- e il
  // dettaglio partita per partita si guarda dopo, quando si cerca una riga precisa.
  const primaSchedaCR = ['andamento', 'pergioco', 'cruscotto', 'preventivi', 'annullati'].find(s => puoVedere(user, 'costiricavi', s)) || 'andamento';
  const [currentView, setCurrentView] = useState(primaSchedaCR);
  const schermoStretto = useSchermoStretto();

  const [prenotazioni, setPrenotazioni] = useState([]);
  // Il cruscotto le vuole tutte, annullate e posticipate comprese; le altre schede no (vedi sotto).
  const [tutteLePrenotazioni, setTutteLePrenotazioni] = useState([]);
  // I consuntivi che non stanno sulla prenotazione: le fatture dicono il ricavo, i periodi chiusi
  // di fornitori e campi il costo pagato. Il voucher serve perche' la parte che copre non si
  // rifattura: senza il suo valore una partita pagata col voucher non risulterebbe mai fatturata.
  const [fatture, setFatture] = useState([]);
  const [valoriVoucher, setValoriVoucher] = useState({});
  // I voucher regalati da noi: una partita coperta da uno di questi non e' un ricavo, perche' in
  // cassa non e' mai entrato niente. Serve solo sapere quali sono, non quanto valgono.
  const [omaggiVoucher, setOmaggiVoucher] = useState(() => new Set());
  const [consPeriodi, setConsPeriodi] = useState([]);
  const [campi, setCampi] = useState([]);
  // Il catalogo: da qui arrivano nome, famiglia e centro di ricavo di ogni gioco, risolti per id.
  // Risolverli qui invece di congelarli sulla prenotazione è il punto: sposti un gioco di famiglia
  // e il resoconto si riscrive anche sullo storico, che è come deve comportarsi un resoconto.
  const [giochi, setGiochi] = useState([]);
  // Le sedi servono a una cosa sola: sapere come si chiama la nostra, per attribuirle le partite
  // giocate sui campi. Il nome non lo scrivo nel codice perché è un dato, e i dati si rinominano.
  const [sedi, setSedi] = useState([]);
  // Il costo di un operatore non sta su nessuna colonna delle prenotazioni: si calcola dai
  // parametri, dalle ore e da chi c'era. Serve tutto e tre.
  const [parametriCompensi, setParametriCompensi] = useState(null);
  const [opVoci, setOpVoci] = useState([]);
  const [opPeriodi, setOpPeriodi] = useState([]);
  // Il listino e i preventivi servono a rispondere a una domanda sola: da quale sede e' partito
  // il gioco di una prenotazione che il dettaglio non ce l'ha. La risposta c'e' quasi sempre,
  // basta seguire gli id invece di arrendersi al primo campo vuoto.
  const [listino, setListino] = useState([]);
  const [preventivi, setPreventivi] = useState([]);

  useEffect(() => { fetchTutto(); }, []);

  const fetchTutto = async () => {
    const [pr, ca, pag, gi, se, cp, ov, op, li, pv, ft, vc, cpe] = await Promise.all([
      supabase.from('prenotazioni').select('*').order('data', { ascending: false }),
      supabase.from('pren_campi').select('*').order('nome'),
      supabase.from('pagamenti').select('*').eq('tipo', 'prenotazione').order('data'),
      supabase.from('giochi').select('*').order('nome'),
      supabase.from('sedi').select('*'),
      supabase.from('compensi_parametri').select('*').eq('id', 1).maybeSingle(),
      supabase.from('op_voci').select('*'),
      supabase.from('op_periodi').select('*'),
      supabase.from('gonfiabili').select('id, giocoId, locationId'),
      supabase.from('preventivi').select('codice, gonfiabili, stato, dataEmissione, periodo, mostraComeOpzioni, totaleVendita, costoVivoTotale, kmAndata, destinazione, nomeReferente, categoriaAnnullamento, motivoAnnullamento'),
      supabase.from('fatture').select('riferimento, importo').eq('tipo', 'prenotazione'),
      supabase.from('voucher').select('codice, importo, omaggio'),
      supabase.from('cons_periodi').select('controparte, controparte_id, righe'),
    ]);
    // Fatture e periodi arrivano da script SQL che potrebbero non essere ancora stati eseguiti: in
    // quel caso il cruscotto resta tutto a preventivo, che e' quello che si sa.
    setFatture(ft.data || []);
    setValoriVoucher(Object.fromEntries((vc.data || []).map(v => [String(v.codice), parseFloat(v.importo) || 0])));
    setOmaggiVoucher(new Set((vc.data || []).filter(v => v.omaggio).map(v => String(v.codice))));
    setConsPeriodi(cpe.data || []);
    // I pagamenti stanno nella tabella unica "pagamenti" (condivisa con i voucher), non più
    // nella colonna jsonb prenotazioni.pagamenti: vengono agganciati qui a ogni prenotazione.
    // Una partita annullata non ha prodotto niente, e quella diventata voucher lo produrra' un
    // altro giorno: contarle qui vorrebbe dire mettere a bilancio ricavi che non ci sono e costi
    // che non sono stati sostenuti. Restano nel modulo prenotazioni, che e' dove servono.
    if (pr.data) {
      const conPagamenti = pr.data.map(p => ({
        ...p,
        pagamenti: (pag.data || []).filter(x => x.riferimento === p.id).map(x => ({ data: x.data, importo: x.importo, nominativo: x.nominativo || "" }))
      }));
      setTutteLePrenotazioni(conPagamenti);
      setPrenotazioni(conPagamenti.filter(p => !nonInPiedi(p)));
    }
    if (ca.data) setCampi(ca.data);
    if (gi.data) setGiochi(gi.data);
    if (se.data) setSedi(se.data);
    if (cp.data) setParametriCompensi(cp.data);
    if (ov.data) setOpVoci(ov.data);
    if (op.data) setOpPeriodi(op.data);
    if (li.data) setListino(li.data);
    if (pv.data) setPreventivi(pv.data);
  };

  const giocoPerId = useMemo(() => Object.fromEntries(giochi.map(g => [g.id, g])), [giochi]);
  // Il centro di ricavo viene dal gioco, non più dal pacchetto. Da quando il pacchetto dice solo
  // la modalità -- Party Basic, Noleggio -- non ha più niente da dire su dove finisce il ricavo,
  // mentre il gioco sì: è l'unica cosa che si vende davvero, e il suo centro sta a catalogo.
  const centroRicavoDiRiga = useCallback((r) => (r.giocoId != null ? giocoPerId[r.giocoId]?.centro_ricavo : null)
    || (eServizioAccessorio(r) ? SERVIZI_ACCESSORI : 'Non assegnato'), [giocoPerId]);
  const centroCostoDi = useCallback((p) => (p.campoId
    ? (campi.find(c => c.id === p.campoId)?.centroCosto || 'Non assegnato')
    : COSTI_NOLEGGI), [campi]);
  const campoNomeDi = useCallback((p) => campi.find(c => c.id === p.campoId)?.nome || '—', [campi]);
  // Come si chiama una partita: il gioco e la modalità con cui è stata venduta. Il gioco arriva
  // dal catalogo per id, il pacchetto è quello congelato sulla prenotazione.
  // I giochi di una prenotazione: quelli del dettaglio quando c'e', altrimenti il suo. In una
  // colonna di tabella si usa il nome breve del catalogo, e due giochi che lo condividono
  // contano per uno -- oltre due l'elenco non ci sta e diventa "Vari".
  // I giochi che teniamo noi: non un flag da mantenere allineato, ma un fatto che sta gia' nel
  // listino -- esiste una riga presso la nostra sede.
  const giochiNostri = useMemo(() => {
    const nostre = new Set(sedi.filter(s => s.bfm).map(s => s.id));
    return new Set(listino.filter(g => nostre.has(g.locationId)).map(g => g.giocoId));
  }, [listino, sedi]);

  const etichettaDi = useCallback((p) => {
    const vocePerGioco = (id) => ({
      nome: giocoPerId[id]?.nome_breve || giocoPerId[id]?.nome || '',
      nostro: giochiNostri.has(id),
    });
    const voci = Array.isArray(p.voci) ? p.voci.filter(v => v && v.giocoId != null) : [];
    const elenco = voci.length > 0 ? voci.map(v => vocePerGioco(v.giocoId)) : (p.giocoId != null ? [vocePerGioco(p.giocoId)] : []);
    return etichettaPartita(p.pacchettoNome, etichettaGiochiBreve(elenco)) || '—';
  }, [giocoPerId, giochiNostri]);

  // Quello che ci aspettiamo di pagare agli operatori, con i parametri di oggi, su tutte le
  // partite: e' una previsione, quindi vale anche dove il periodo e' gia' stato chiuso.
  //
  // Le partite sono quelle in piedi piu' le annullate per cui gli operatori si pagano lo stesso: sono
  // nel calcolo dei compensi, quindi ci devono essere anche qui, o i blocchi della giornata e il tetto
  // giornaliero verrebbero ripartiti diversamente dal modulo compensi.
  const partiteConCompenso = useMemo(
    () => tutteLePrenotazioni.filter(p => !nonInPiedi(p) || generaCompenso(p)),
    [tutteLePrenotazioni]
  );
  // Ogni quota si porta dietro l'aliquota con cui va letta. Una giornata gia' consuntivata si calcola
  // con i parametri congelati nel suo periodo, non con quelli di oggi: il confronto fra previsione e
  // consuntivo deve restare quello del giorno in cui e' stata pagata, o ritoccare una tariffa
  // riscriverebbe da sola gli scostamenti di mesi fa. Le giornate ancora aperte, invece, seguono le
  // tariffe di adesso: la previsione e' su quelle che si pagherebbe chiudendo oggi.
  const quotePerOp = useMemo(() => {
    if (!parametriCompensi) return {};
    const perPartita = {};
    const aggiungi = (quote, aliquota) => Object.entries(quote).forEach(([id, perOp]) => {
      const suo = (perPartita[id] = perPartita[id] || {});
      Object.entries(perOp).forEach(([opId, q]) => { suo[opId] = { ...q, aliquota }; });
    });
    // Un periodo copre giornate intere (un intervallo, o le giornate scelte), quindi una giornata o e' tutta dentro o e' tutta fuori:
    // dividere il calcolo qui non spezza ne' i blocchi consecutivi ne' il tetto giornaliero, che
    // vivono dentro la giornata.
    const chiusa = (opId, data) => opPeriodi.some(per => String(per.operatore_id) === String(opId)
      && giornataDelPeriodo(per, data));
    aggiungi(compensoPerOperatore(partiteConCompenso, opVoci, parametriCompensi, chiusa), parametriCompensi.aliquota_ritenuta);
    opPeriodi.forEach(per => {
      const par = per.parametri || parametriCompensi;
      const sue = partiteConCompenso.filter(p => generaCompenso(p) && giornataDelPeriodo(per, p.data)
        && (p.operatori || []).some(o => String(o.id) === String(per.operatore_id)));
      const sueVoci = opVoci.filter(v => String(v.operatore_id) === String(per.operatore_id)
        && giornataDelPeriodo(per, v.data));
      aggiungi(
        compensoPerOperatore(sue, sueVoci, par, (opId) => String(opId) !== String(per.operatore_id)),
        par.aliquota_ritenuta
      );
    });
    // Restano fuori le partite che cadono dentro un periodo chiuso ma che quel periodo non paga: una
    // FORSE mai confermata, per esempio. Il primo giro le ha saltate con la giornata, il secondo non
    // le prende perché non generano compenso. Si calcolano qui, con le tariffe di oggi: non sono
    // state pagate, quindi la loro è una previsione come tutte le altre.
    const orfane = partiteConCompenso.filter(p => (p.operatori || []).some(o => !perPartita[p.id]?.[String(o.id)]));
    if (orfane.length > 0) {
      const idOrfane = new Set(orfane.map(p => String(p.id)));
      aggiungi(
        compensoPerOperatore(orfane, opVoci.filter(v => idOrfane.has(String(v.riferimento || ''))), parametriCompensi),
        parametriCompensi.aliquota_ritenuta
      );
    }
    return perPartita;
  }, [partiteConCompenso, opVoci, parametriCompensi, opPeriodi]);
  // Il cruscotto confronta previsione e consuntivo, quindi la sua previsione si ferma alle ore e alle
  // recensioni: le rettifiche sono la differenza che vuole mostrare.
  const compensoPrevistoPerOp = useMemo(() => Object.fromEntries(Object.entries(quotePerOp).map(([id, perOp]) => [
    id,
    Object.fromEntries(Object.entries(perOp).map(([opId, q]) => [opId, previstoDaQuota(q, q.aliquota)])),
  ])), [quotePerOp]);
  // Le altre schede invece vogliono il costo pieno di oggi, rettifiche e rimborsi compresi.
  const compensoPrevisto = useMemo(() => Object.fromEntries(Object.entries(quotePerOp).map(([id, perOp]) => [
    id,
    Object.values(perOp).reduce((s, q) => s + costoCorrenteDaQuota(q, q.aliquota), 0),
  ])), [quotePerOp]);

  // Quello che e' stato davvero pagato. Si ricostruisce un periodo per volta, e ogni periodo con
  // i parametri congelati dentro di lui: ritoccare la tariffa domani non deve riscrivere un
  // consuntivo gia' liquidato. Una partita che nessun periodo copre resta a zero, ed e' la
  // verita' -- non e' ancora stata pagata, non e' gratis.
  //
  // `coperte` dice quali operatori di quale partita stanno dentro un periodo chiuso: e' questo, e
  // non un importo diverso da zero, a dire che il compenso e' consuntivato.
  const { compensoConsuntivatoPerOp, coperte } = useMemo(() => {
    const totale = {};
    const coperte = {};
    opPeriodi.forEach(per => {
      const par = per.parametri || parametriCompensi;
      if (!par) return;
      // Solo le partite che il modulo compensi paga: una FORSE non entra in un periodo chiuso.
      const sue = partiteConCompenso.filter(p => generaCompenso(p) && giornataDelPeriodo(per, p.data)
        && (p.operatori || []).some(o => String(o.id) === String(per.operatore_id)));
      const copri = (id) => { (coperte[id] = coperte[id] || new Set()).add(String(per.operatore_id)); };
      sue.forEach(p => copri(p.id));
      // Il consuntivo lo dicono le righe congelate nel periodo: gli importi che sono stati pagati,
      // con dentro la ritenuta calcolata sull'imponibile del documento di rimborso. Non si ricalcola
      // niente, così una voce toccata dopo o una tariffa ritoccata domani non riscrivono il passato.
      //
      // I periodi chiusi prima che le righe esistessero non ce le hanno: lì si ricostruisce con i
      // parametri congelati e le voci di allora, ed è il meglio che si può dire. Lo script
      // sql/compensi_righe_partita.sql spiega come riempirli.
      const aggiungi = (id, opId, quota) => {
        const suo = (totale[id] = totale[id] || {});
        const gia = suo[opId] || { operatore: 0, ritenuta: 0, imponibile: 0, trasferta: 0, stimata: false, ricostruita: false };
        suo[opId] = {
          operatore: gia.operatore + quota.operatore,
          ritenuta: gia.ritenuta + quota.ritenuta,
          imponibile: gia.imponibile + quota.imponibile,
          trasferta: gia.trasferta + quota.trasferta,
          stimata: gia.stimata || quota.stimata,
          ricostruita: gia.ricostruita || quota.ricostruita,
        };
      };

      if ((per.righe || []).length > 0) {
        // Anche una partita che oggi non risulta più sua resta consuntivata: è stata pagata.
        per.righe.forEach(r => copri(r.riferimento));
        per.righe.forEach(r => aggiungi(r.riferimento, per.operatore_id, {
          operatore: parseFloat(r.incassaOperatore) || ((parseFloat(r.base) || 0) + (parseFloat(r.rettifiche) || 0) + (parseFloat(r.spese) || 0)),
          ritenuta: parseFloat(r.ritenuta) || 0,
          imponibile: parseFloat(r.imponibile) || 0,
          trasferta: parseFloat(r.trasferta) || 0,
          stimata: !per.evaso_il,
          ricostruita: false,
        }));
        return;
      }

      const sueVoci = opVoci.filter(v => String(v.operatore_id) === String(per.operatore_id)
        && giornataDelPeriodo(per, v.data));
      const quote = compensoPerOperatore(sue, sueVoci, par, (opId) => String(opId) !== String(per.operatore_id));
      const dataDi = (id) => sue.find(p => String(p.id) === String(id))?.data;
      const perData = {};
      Object.entries(quote).forEach(([id, perOp]) => {
        const q = perOp[per.operatore_id];
        const data = dataDi(id);
        if (q && data) (perData[data] = perData[data] || []).push({ id, q });
      });
      const trasferte = trasfertePerData(per.rimborso);
      Object.entries(perData).forEach(([data, elenco]) => {
        const righe = righeConsuntivo(
          elenco.map(({ id, q }) => ({ riferimento: id, data, base: q.base, rettifiche: q.rettifiche, spese: q.spese })),
          { aliquota: per.rimborso?.aliquota ?? par?.aliquota_ritenuta, trasfertePerData: trasferte }
        );
        righe.forEach(r => aggiungi(r.riferimento, per.operatore_id, {
          operatore: r.incassaOperatore, ritenuta: r.ritenuta, imponibile: r.imponibile, trasferta: r.trasferta,
          stimata: !per.rimborso, ricostruita: true,
        }));
      });
    });
    return { compensoConsuntivatoPerOp: totale, coperte };
  }, [opPeriodi, partiteConCompenso, opVoci, parametriCompensi]);
  const compensoConsuntivato = useMemo(() => sommaOperatori(compensoConsuntivatoPerOp), [compensoConsuntivatoPerOp]);

  // Da quale sede e' partito il gioco di una prenotazione, e quanto costa ogni fornitore. La regola
  // sta in lib/fornitori perche' la usa anche la consuntivazione dei fornitori: le due pagine
  // devono attribuire lo stesso costo alla stessa sede, o chi paga e chi guarda il margine
  // leggerebbero due cifre diverse sulla stessa partita.
  const risolutore = useMemo(() => risolutoreSedi({ sedi, listino, preventivi }), [sedi, listino, preventivi]);
  // Il nome di una sede dal suo id. Le righe di preventivi e prenotazioni scrivono l'id accanto al
  // nome, e l'id e' quello che conta: il nome congelato resta come ripiego per le righe piu' vecchie.
  const nomeSedeDiId = useMemo(() => Object.fromEntries(sedi.map(s => [String(s.id), s.nome])), [sedi]);
  const { sedeDiRipiego, nostra } = risolutore;

  // Il costo ereditato di una partita, contato come lo conta la scheda "Per gioco": la logistica
  // di un gioco che parte da una nostra sede non e' un costo. Il prezzo a listino serve a
  // calcolare la vendita, e l'uscita vera e' il rimborso all'operatore, che arriva dal compenso.
  // Contarla qui e non di la' faceva dire alle due schede due margini diversi sulla stessa
  // prenotazione -- e chi apre un modulo di costi non deve scegliere a quale delle due credere.

  // ====================== CRUSCOTTO (tutte le partite, preventivo o consuntivo) ======================
  // Ogni importo di una partita esiste in due versioni: il preventivo, scritto o calcolato sulla
  // prenotazione, e il consuntivo, che arriva quando quella voce e' stata chiusa altrove -- la
  // fattura per il ricavo, il periodo consuntivato per compensi, fornitori e campi. Il cruscotto
  // mostra per ogni voce il consuntivo se c'e' e il preventivo se no, e lo dice con lo stile.
  //
  // Si ragiona voce per voce, non per partita: su una partita con due operatori uno puo' essere
  // gia' stato liquidato e l'altro no, e aspettare il secondo per mostrare il primo vorrebbe dire
  // tenere nascosto un numero vero.

  // Le righe dei periodi chiusi, indicizzate per controparte, partita e lato. Sono congelate nel
  // periodo: se la prenotazione cambia dopo, il consuntivo resta quello pagato.
  const righeConsuntivate = useMemo(() => {
    const indice = {};
    consPeriodi.forEach(pe => (pe.righe || []).forEach(r => {
      const k = `${pe.controparte}|${r.riferimento}|${r.lato}`;
      (indice[k] = indice[k] || []).push({ controparteId: String(pe.controparte_id), ...r });
    }));
    return indice;
  }, [consPeriodi]);

  const fatturatoPer = useMemo(() => {
    const m = {};
    fatture.forEach(f => { (m[String(f.riferimento)] = m[String(f.riferimento)] || []).push(f); });
    return m;
  }, [fatture]);

  const analisiPartite = useMemo(() => {
    const sedePerNome = Object.fromEntries(sedi.map(s => [s.nome, s]));
    const nomeSedePerId = Object.fromEntries(sedi.map(s => [String(s.id), s.nome]));
    const consuntivate = (controparte, p, lato) => righeConsuntivate[`${controparte}|${p.id}|${lato}`] || [];
    const sommaCons = (righe) => righe.reduce((s, r) => s + (parseFloat(r.consuntivato) || 0), 0);
    const risultato = {};

    tutteLePrenotazioni.forEach(p => {
      // --- Ricavo ---
      // Una partita commissionata da un fornitore o da un campo non si fattura: il suo ricavo si
      // consuntiva compensandolo nel periodo di quella controparte.
      let ricavo;
      const annullata = p.stato === STATO_PREN.ANNULLATA;
      const segnati = costiAnnullamentoDi(p);
      if (annullata && annullataConPenale(p)) {
        // Annullata fuori termine: la partita non si è giocata, ma i soldi incassati sono rimasti
        // a noi e vanno fatturati. È un ricavo vero, solo più piccolo del prezzo del pacchetto:
        // vale il trattenuto, riportato al netto con lo stesso rapporto della prenotazione (che
        // non è sempre 1,22 — un cliente estero non paga IVA).
        const lordo = parseFloat(p.prezzoVendita) || 0;
        const trattenuto = incassoTrattenutoDi(p);
        const netto = lordo > 0 ? trattenuto * (nettoRicavo(p) / lordo) : trattenuto / 1.22;
        const fatturato = sommaImporti(fatturatoPer[String(p.id)]);
        const coperta = statoFatturazione(daFatturarePrenotazione(p), fatturato) === 'fatturata';
        ricavo = {
          prev: netto,
          cons: coperta ? (lordo > 0 ? fatturato * (nettoRicavo(p) / lordo) : fatturato / 1.22) : null,
          nota: coperta ? 'Penale fatturata' : 'Penale da fatturare',
          titolo: 'Annullata fuori termine: il cliente ha perso l\'acconto, e quei soldi sono un nostro ricavo da fatturare',
        };
      } else if (annullata) {
        // Annullata vuol dire senza ricavo: se un incasso c'era, se n'è andato nel voucher.
        ricavo = { prev: 0, cons: null, nessuno: true, nota: 'Nessun ricavo', titolo: 'Annullata senza incasso' };
      } else if (p.clienteSedeId || p.clienteCampoId) {
        const righe = consuntivate(p.clienteSedeId ? 'fornitore' : 'campo', p, 'ricavo');
        ricavo = {
          prev: nettoRicavo(p), cons: righe.length ? sommaCons(righe) : null,
          nota: righe.length ? 'Compensato' : 'Da compensare',
          titolo: "Partita commissionata da un fornitore o da un campo: non si fattura, si compensa con quello che gli dobbiamo",
        };
      } else {
        // Altrimenti il ricavo e' consuntivato quando le fatture coprono tutto il dovuto. Le fatture
        // sono lorde: si riportano al netto con lo stesso rapporto della prenotazione, che non e'
        // sempre 1,22 (un cliente estero non paga IVA). Il voucher si somma perche' e' stato
        // fatturato quando e' stato venduto.
        //
        // Tranne un voucher omaggio: quello non l'ha comprato nessuno, e la parte di partita che
        // copre non e' un ricavo -- in cassa non e' mai entrato niente. Quindi si toglie dal
        // prezzo, e resta ricavo solo quello che il cliente paga davvero: zero se l'omaggio copre
        // tutto, la differenza se copre in parte. I costi restano interi: sono quello che
        // l'omaggio e' costato.
        const lordo = parseFloat(p.prezzoVendita) || 0;
        const voucher = p.voucherCodice ? (valoriVoucher[String(p.voucherCodice)] || 0) : 0;
        const regalato = !!p.voucherCodice && omaggiVoucher.has(String(p.voucherCodice));
        const voucherRicavo = regalato ? 0 : voucher;
        // Il rapporto netto/lordo della partita, che vale anche sulla parte regalata.
        const alNetto = (v) => (lordo > 0 ? v * (nettoRicavo(p) / lordo) : 0);
        const fatturato = sommaImporti(fatturatoPer[String(p.id)]);
        const stato = statoFatturazione(daFatturarePrenotazione(p, voucher), fatturato);
        const chiuso = lordo > 0 && (stato === 'fatturata' || (stato === 'nonDovuta' && voucher > 0));
        ricavo = {
          prev: alNetto(lordo - (regalato ? Math.min(voucher, lordo) : 0)),
          cons: chiuso ? alNetto(fatturato + voucherRicavo) : null,
          nessuno: regalato && voucher + 0.01 >= lordo,
          nota: { fatturata: 'Fatturato', nonDovuta: voucher > 0 ? (regalato ? 'Regalata col voucher' : 'Coperto da voucher') : 'Niente da fatturare', parziale: 'Fatturato in parte', daFatturare: 'Da fatturare' }[stato],
          titolo: {
            fatturata: `Fatture per €${fatturato.toFixed(2)} lordi${voucher > 0 ? ` più il voucher ${p.voucherCodice} da €${voucher.toFixed(2)}` : ''}`,
            nonDovuta: voucher > 0
              ? (regalato
                ? `Regalata con il voucher omaggio ${p.voucherCodice} (€${voucher.toFixed(2)}): nessun ricavo, solo i costi`
                : `Coperto dal voucher ${p.voucherCodice} (€${voucher.toFixed(2)}), già fatturato quando è stato venduto`)
              : undefined,
            parziale: `Fatture per €${fatturato.toFixed(2)} lordi su €${daFatturarePrenotazione(p, voucher).toFixed(2)} da fatturare`,
            daFatturare: undefined,
          }[stato],
        };
      }

      // --- Costi ---
      const costi = [];
      // Campo: affitto e rinfresco, che si consuntivano insieme allo stesso centro sportivo.
      // Di un'annullata contano solo le parti segnate all'annullamento, come in consuntivazione.
      const righeCampo = consuntivate('campo', p, 'costo');
      const affittoPrev = !annullata || segnati.has(COSTO_ANNULLAMENTO.CAMPO) ? nettoCampo(p) : 0;
      const rinfrescoPrev = !annullata || segnati.has(COSTO_ANNULLAMENTO.RINFRESCO) ? nettoRinf(p) : 0;
      const prevCampo = affittoPrev + rinfrescoPrev;
      if (prevCampo > 0.005 || righeCampo.length) {
        // Col bar di un'altra società affitto e rinfresco si chiudono in due periodi diversi: le
        // righe si sommano, ma il campo è consuntivato solo quando lo sono tutte e due le parti.
        // Una riga chiusa prima della separazione porta già il rinfresco con sé.
        const sommaDett = (campo) => righeCampo.reduce((s, r) => s + (parseFloat(r.dettaglio?.[campo]) || 0), 0);
        const d = righeCampo.some(r => r.dettaglio) ? { affitto: sommaDett('affitto'), rinfresco: sommaDett('rinfresco') } : null;
        const campo = campi.find(c => String(c.id) === String(p.campoId));
        const haAffitto = righeCampo.some(r => r.controparteId === String(p.campoId));
        const haRinfresco = righeCampo.some(r => r.controparteId === idBar(p.campoId)
          || (r.controparteId === String(p.campoId) && (!r.dettaglio || (parseFloat(r.dettaglio.rinfresco) || 0) > 0.005)));
        const completo = righeCampo.length > 0 && (!barSeparato(campo)
          || ((affittoPrev <= 0.005 || haAffitto) && (rinfrescoPrev <= 0.005 || haRinfresco)));
        // Il rinfresco si nomina solo se c'e': "+ rinfresco €0.00" su una partita senza merenda e' rumore.
        const parti = (affitto, rinfresco) => `€${(+affitto || 0).toFixed(2)}${(+rinfresco || 0) > 0.005 ? ` + rinfresco €${(+rinfresco).toFixed(2)}` : ''}`;
        costi.push({
          tipo: 'Campo', nome: campoNomeDi(p), prev: prevCampo, cons: completo ? sommaCons(righeCampo) : null,
          nota: rinfrescoPrev > 0.005 ? 'Affitto e rinfresco' : 'Affitto',
          titolo: `Preventivati ${parti(affittoPrev, rinfrescoPrev)}${d ? ` · consuntivati ${parti(d.affitto, d.rinfresco)}` : ''}`,
        });
      }

      // Fornitori, sede per sede. Una sede consuntivata che oggi la prenotazione non attribuisce
      // piu' (il costo e' stato spostato dopo il pagamento) resta: e' un'uscita che c'e' stata.
      const righeForn = consuntivate('fornitore', p, 'costo');
      const sediViste = new Set();
      // Un'annullata non ha noleggi da pagare: fra i costi segnabili ci sono campo, rinfresco e operatori.
      Object.entries(annullata ? {} : risolutore.costiPerSede(p)).forEach(([nome, c]) => {
        const id = sedePerNome[nome]?.id;
        const proprie = id != null ? righeForn.filter(r => r.controparteId === String(id)) : [];
        if (id != null) sediViste.add(String(id));
        if (c.costo < 0.005 && proprie.length === 0) return;
        costi.push({
          tipo: 'Fornitore', nome: nome === '—' ? 'Extra senza fornitore' : nome,
          prev: c.costo, cons: proprie.length ? sommaCons(proprie) : null,
          // Un extra senza fornitore (il pernotto di un nostro operatore) non ha nessun periodo in
          // cui chiudersi: resta a preventivo, ma non deve impedire alla partita di dirsi consuntivata.
          nonConsuntivabile: nome === '—',
          nota: c.giochi.length ? c.giochi.join(', ')
            : nome === '—' ? 'Senza fornitore'
              : id == null ? 'Fornitore non riconosciuto' : 'Noleggio',
          titolo: nome === '—' ? 'Nessun fornitore a cui pagarlo: resta a preventivo'
            : id == null ? 'Collega il preventivo o indica la sede nelle righe della prenotazione' : undefined,
        });
      });
      righeForn.filter(r => !sediViste.has(r.controparteId)).forEach(r => {
        costi.push({ tipo: 'Fornitore', nome: nomeSedePerId[r.controparteId] || r.controparteId, prev: 0, cons: parseFloat(r.consuntivato) || 0, nota: 'Non più attribuito', titolo: 'Pagato a suo tempo, ma oggi la prenotazione non attribuisce più niente a questa sede' });
      });

      // Operatori: la quota del compenso di ognuno, lorda di ritenuta e con i rimborsi.
      const prevOp = compensoPrevistoPerOp[p.id] || {};
      const consOp = compensoConsuntivatoPerOp[p.id] || {};
      const chiusi = coperte[p.id] || new Set();
      const idOperatori = [...new Set([...(p.operatori || []).map(o => String(o.id)), ...Object.keys(prevOp), ...chiusi])];
      idOperatori.forEach(opId => {
        const prev = prevOp[opId];
        const chiuso = chiusi.has(opId);
        const cons = chiuso ? consOp[opId] : null;
        if (costoDelCompenso(prev) < 0.005 && !chiuso) return;
        const nome = (p.operatori || []).find(o => String(o.id) === opId)?.nome || `Operatore ${opId}`;
        // Due righe, perché sono due uscite diverse: quella verso l'operatore e quella verso l'Erario.
        // Solo la seconda si muove quando una fetta di compenso viene messa a rimborso trasferta.
        // L'operatore si dice una volta sola: la seconda riga è sua, e a distinguerle è la nota.
        // Finché il periodo non è chiuso, rettifiche e spese già registrate non compaiono in nessuna
        // delle due colonne: sono fuori dalla previsione e non sono ancora state pagate. Dirlo qui
        // evita di farle sparire dagli occhi di chi guarda una partita ancora aperta.
        const daPagare = (prev?.rettifiche || 0) + (prev?.spese || 0);
        costi.push({
          tipo: 'Operatore', nome, prev: prev?.operatore || 0, cons: cons ? cons.operatore : null,
          nota: cons ? 'Compenso' : daPagare > 0.005 ? `Compenso · €${daPagare.toFixed(2)} da consuntivare` : 'Compenso',
          titolo: cons
            ? 'Ore, recensioni, rettifiche e rimborsi: quello che ha incassato in mano'
            : daPagare > 0.005
              ? `Previsione su ore e recensioni. Registrate rettifiche e spese per €${daPagare.toFixed(2)}, non ancora consuntivate`
              : 'Ore e recensioni: quello che la partita vale a tariffa',
        });
        costi.push({
          tipo: '', nome: '', prev: prev?.ritenuta || 0, cons: cons ? cons.ritenuta : null,
          nota: cons ? (cons.stimata ? 'Ritenuta stimata' : cons.ricostruita ? 'Ritenuta ricostruita' : 'Ritenuta') : 'Ritenuta',
          titolo: cons
            ? cons.stimata
              ? "Il rimborso non è ancora stato elaborato: la ritenuta è calcolata, non ancora decisa"
              : `Calcolata sull'imponibile del documento di rimborso${cons.trasferta > 0.005 ? `: €${cons.trasferta.toFixed(2)} di trasferta sono esenti` : ''}${cons.ricostruita ? '. Il periodo è stato chiuso prima che le righe venissero congelate, quindi è ricostruita' : ''}`
            : "Versata all'Erario per lui, sopra al compenso",
        });
      });

      const arrotondata = (v) => ({ ...v, prev: arrotonda2(v.prev), cons: v.cons == null ? null : arrotonda2(v.cons) });
      const ricavoA = arrotondata(ricavo);
      const costiA = costi.map(arrotondata);
      const efficace = (v) => v.cons ?? v.prev;
      const costoPrev = costiA.reduce((s, v) => s + v.prev, 0);
      const costoEff = costiA.reduce((s, v) => s + efficace(v), 0);
      const statoCosto = statoConsuntivo(costiA.filter(v => !v.nonConsuntivabile));
      const statoRicavo = ricavoA.nessuno ? 'vuoto' : ricavoA.cons != null ? 'cons' : 'prev';
      // Il margine e' consuntivo solo quando lo sono entrambi i lati: meta' e meta' e' ancora una stima.
      // Senza ricavo (un'annullata) il margine e' solo il costo, e ne segue lo stato.
      const statoMargine = statoRicavo === 'vuoto' ? statoCosto
        : statoRicavo === 'cons' && (statoCosto === 'cons' || statoCosto === 'vuoto') ? 'cons'
          : (statoRicavo === 'cons' || statoCosto === 'cons' || statoCosto === 'misto') ? 'misto' : 'prev';
      risultato[p.id] = {
        ricavo: ricavoA, costi: costiA,
        ricavoEff: efficace(ricavoA), costoPrev, costoEff,
        margineEff: efficace(ricavoA) - costoEff, marginePrev: ricavoA.prev - costoPrev,
        statoRicavo, statoCosto, statoMargine,
      };
    });
    return risultato;
  }, [tutteLePrenotazioni, righeConsuntivate, fatturatoPer, valoriVoucher, omaggiVoucher, sedi, campi, risolutore, campoNomeDi,
    compensoPrevistoPerOp, compensoConsuntivatoPerOp, coperte]);

  // Una cella di importo del cruscotto: "—" quando la voce non c'e' (nessun ricavo, nessun costo).
  const cellaImportoCr = (valore, stato, colore) => (stato === 'vuoto' ? <span style={{ color: '#94a3b8' }}>—</span> : importoCr(valore, stato, colore));

  const [periodoCr, setPeriodoCr] = useState(() => ({ ...periodoIniziale(), tipo: 'tutto' })); // dell'evento
  const [crStato, setCrStato] = useState("");
  const [crNome, setCrNome] = useState("");
  const [crConsuntivo, setCrConsuntivo] = useState("");
  const [crOperatore, setCrOperatore] = useState("");
  const [crEspansa, setCrEspansa] = useState(null);

  // I bubbler dell'elenco sono quelli che compaiono sulle partite, non l'anagrafica intera: filtrare
  // per uno che non ha mai lavorato darebbe una tabella vuota senza spiegare perché.
  const operatoriDisponibili = useMemo(() => {
    const per = new Map();
    tutteLePrenotazioni.forEach(p => (p.operatori || []).forEach(o => {
      if (o?.id != null && !per.has(String(o.id))) per.set(String(o.id), o.nome || `Operatore ${o.id}`);
    }));
    return [...per.entries()].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  }, [tutteLePrenotazioni]);

  const intervalloCr = periodoCr.tipo === 'tutto' ? null : intervalloPeriodo(periodoCr);

  // Il filtro sul consuntivo guarda la partita intera: "consuntivata" vuol dire che il margine lo e'.
  const righeCruscotto = tutteLePrenotazioni.filter(p => {
    const a = analisiPartite[p.id];
    if (!a) return false;
    // Un'annullata che non ha mosso niente -- nessun ricavo, nessun costo segnato -- nel cruscotto
    // e' solo rumore: resta nel modulo prenotazioni, con il suo motivo. Quella fuori termine ha
    // mosso eccome: l'acconto trattenuto e' un ricavo, e sta qui anche senza costi.
    if (p.stato === STATO_PREN.ANNULLATA && a.statoCosto === 'vuoto' && a.statoRicavo === 'vuoto') return false;
    if (fuoriSettimana(intervalloCr, p.data || '')) return false;
    if (crStato && !corrispondeStatoPren(p, crStato)) return false;
    if (crNome && !`${p.id} ${p.nominativo || ''}`.toLowerCase().includes(crNome.toLowerCase())) return false;
    if (crConsuntivo && a.statoMargine !== crConsuntivo) return false;
    if (crOperatore && !(p.operatori || []).some(o => String(o.id) === crOperatore)) return false;
    return true;
  });

  const COLONNE_CRUSCOTTO = [
    { chiave: 'data', label: 'Data evento', valore: (p) => `${p.data || ''}T${p.oraInizio || ''}` },
    { chiave: 'stato', label: 'Stato', valore: (p) => p.stato || '' },
    { chiave: 'id', label: 'ID', valore: (p) => String(p.id || '') },
    { chiave: 'nominativo', label: 'Nominativo', valore: (p) => p.nominativo || '' },
    { chiave: 'partita', label: 'Partita', valore: (p) => etichettaDi(p) },
    { chiave: 'location', label: 'Location', valore: (p) => p.campoNome || [p.locationCitta, p.locationProvincia].filter(Boolean).join(' ') || '' },
    { chiave: 'ricavo', label: 'Ricavo', destra: true, valore: (p) => analisiPartite[p.id]?.ricavoEff ?? 0 },
    { chiave: 'costo', label: 'Costi', destra: true, valore: (p) => analisiPartite[p.id]?.costoEff ?? 0 },
    { chiave: 'margine', label: 'Margine', destra: true, valore: (p) => analisiPartite[p.id]?.margineEff ?? 0 },
  ];
  const ordinamentoCruscotto = useOrdinamentoTabella(Object.fromEntries(COLONNE_CRUSCOTTO.map(c => [c.chiave, c.valore])));

  // Il dettaglio si legge a pagine da 50; i totali in fondo restano su tutte le partite filtrate.
  const pagineCruscotto = usePaginazione(righeCruscotto.length, [periodoCr, crStato, crNome, crConsuntivo, crOperatore]);
  const totaliCruscotto = righeCruscotto.filter(p => !fuoriDaiTotali(p)).reduce((t, p) => {
    const a = analisiPartite[p.id];
    return { n: t.n + 1, ricavo: t.ricavo + a.ricavoEff, costo: t.costo + a.costoEff, margine: t.margine + a.margineEff };
  }, { n: 0, ricavo: 0, costo: 0, margine: 0 });

  // Un importo detto con lo stile del suo stato: in tondo e in evidenza il consuntivo, in corsivo e
  // piu' tenue il preventivo. Il segno ◐ resta solo dove il peso non basta, cioe' quando una parte e'
  // consuntivata e una no.
  const CLASSE_IMPORTO = { cons: 'importo-consuntivo', misto: 'importo-misto', prev: 'importo-preventivo' };
  const SEGNO_IMPORTO = { misto: '◐' };
  const importoCr = (valore, stato, colore) => (
    <span className={CLASSE_IMPORTO[stato] || 'importo-preventivo'} style={{ color: colore }} title={ETICHETTA_CONSUNTIVO[stato]}>
      {SEGNO_IMPORTO[stato] && <span className="importo-segno">{SEGNO_IMPORTO[stato]}</span>}€{valore.toFixed(2)}
    </span>
  );

  const esportaCruscotto = () => {
    if (righeCruscotto.length === 0) return alert("Nessuna partita da esportare.");
    const ws = XLSX.utils.json_to_sheet(ordinamentoCruscotto.ordina(righeCruscotto).map(p => {
      const a = analisiPartite[p.id];
      return {
        Codice: p.id, 'Data evento': p.data, Nominativo: p.nominativo || '', Partita: etichettaDi(p), Stato: etichettaStatoPrenDi(p),
        'Ricavo preventivo': a.ricavo.prev, 'Ricavo consuntivo': a.ricavo.cons ?? '',
        'Costi preventivo': +a.costoPrev.toFixed(2), 'Costi consuntivo': a.statoCosto === 'cons' ? +a.costoEff.toFixed(2) : '',
        Ricavo: +a.ricavoEff.toFixed(2), Costi: +a.costoEff.toFixed(2), Margine: +a.margineEff.toFixed(2),
        Consuntivo: ETICHETTA_CONSUNTIVO[a.statoMargine],
      };
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Cruscotto");
    XLSX.writeFile(wb, "Cruscotto_Dettaglio.xlsx");
  };

  // Il dettaglio esploso: qui preventivo e consuntivo stanno affiancati, voce per voce, con lo
  // scostamento dove il consuntivo c'e'.
  const dettaglioCruscotto = (p, a) => {
    const scostamento = (v) => (v.cons == null ? null : v.cons - v.prev);
    const cellaScostamento = (d, perCosto) => {
      if (d == null || Math.abs(d) < 0.005) return <span style={{ color: '#94a3b8' }}>{d == null ? '—' : '€0.00'}</span>;
      // Un costo che sale e un ricavo che scende sono entrambi una cattiva notizia.
      const buono = perCosto ? d < 0 : d > 0;
      return <span style={{ color: buono ? '#15803d' : '#b91c1c' }}>{d > 0 ? '+' : '−'}€{Math.abs(d).toFixed(2)}</span>;
    };
    const cons = (v) => (v.cons == null ? <span style={{ color: '#94a3b8' }}>—</span> : `€${v.cons.toFixed(2)}`);
    const consCosti = a.costi.filter(v => v.cons != null);
    const scostCosti = consCosti.length ? consCosti.reduce((s, v) => s + scostamento(v), 0) : null;
    const vuoto = <span style={{ color: '#94a3b8' }}>—</span>;
    const riga = (chiave, tipo, voce, nota, prev, consCella, scostCella, classe, titolo) => (
      <tr key={chiave} className={classe}>
        <td className="cella-tipo">{tipo}</td>
        <td>{voce}</td>
        <td className="cella-nota" title={titolo || undefined}>{nota || vuoto}</td>
        <td>€{prev.toFixed(2)}</td>
        <td>{consCella}</td>
        <td>{scostCella}</td>
      </tr>
    );
    const parziale = consCosti.length > 0 && consCosti.length < a.costi.length;
    return (
      <tr className="riga-espandibile-dettaglio" style={{ borderLeft: `3px solid ${coloreStatoPren(p.stato)}` }}>
        <td colSpan={COLONNE_CRUSCOTTO.length} onClick={(e) => e.stopPropagation()}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', fontSize: '0.8rem', color: '#334155', marginBottom: '8px' }}>
            <span><span style={{ color: '#94a3b8' }}>Codice </span><strong>{p.id}</strong></span>
            <span><span style={{ color: '#94a3b8' }}>Data </span>{formattaDataGGMMAAAA(p.data)}{p.oraInizio ? ` ${p.oraInizio}` : ''}{p.oraFine ? `–${p.oraFine}` : ''}</span>
            <span><span style={{ color: '#94a3b8' }}>Stato </span><span className={`badge-stato badge-mini ${classeBadgeStatoDi(p)}`}>{etichettaStatoPrenDi(p)}</span></span>
            {p.stato === STATO_PREN.ANNULLATA && (costiAnnullamentoDi(p).size > 0
              ? <em style={{ color: '#991b1b' }}>Annullata con costi da sostenere: {[...costiAnnullamentoDi(p)].map(c => ETICHETTA_COSTO_ANNULLAMENTO[c] || c).join(', ').toLowerCase()}.</em>
              : null)}
            {trasformataInVoucher(p) && <em style={{ color: '#5b21b6' }}>Diventata il voucher {p.voucherGenerato}: il ricavo conterà sulla prenotazione nuova.</em>}
            {annullataConPenale(p) && <em style={{ color: '#b45309' }}>Annullata fuori termine: €{incassoTrattenutoDi(p).toFixed(2)} trattenuti, da fatturare.</em>}
          </div>
          <table className="tabella-dettaglio-cruscotto">
            <colgroup>
              <col style={{ width: '90px' }} /><col /><col style={{ width: '210px' }} /><col style={{ width: '110px' }} /><col style={{ width: '130px' }} /><col style={{ width: '110px' }} />
            </colgroup>
            <thead>
              <tr><th>Tipo</th><th>Voce</th><th>Note</th><th>Preventivo</th><th>Consuntivo</th><th>Scostamento</th></tr>
            </thead>
            <tbody>
              <tr className="riga-gruppo-cruscotto"><td colSpan={6}>Ricavi</td></tr>
              {a.statoRicavo === 'vuoto'
                ? <tr><td className="cella-tipo">Vendita</td><td>{etichettaDi(p)}</td><td className="cella-nota" title={a.ricavo.titolo || undefined}>{a.ricavo.nota}</td><td>{vuoto}</td><td>{vuoto}</td><td>{vuoto}</td></tr>
                : riga('ricavo', 'Vendita', etichettaDi(p), a.ricavo.nota, a.ricavo.prev, cons(a.ricavo), cellaScostamento(scostamento(a.ricavo), false), undefined, a.ricavo.titolo)}
              <tr className="riga-gruppo-cruscotto"><td colSpan={6}>Costi</td></tr>
              {a.costi.length === 0 && <tr><td colSpan={6} style={{ color: '#94a3b8', textAlign: 'center' }}>Nessun costo su questa partita.</td></tr>}
              {a.costi.map((v, i) => riga(`costo-${i}`, v.tipo, v.nome, v.nota, v.prev, cons(v), cellaScostamento(scostamento(v), true), undefined, v.titolo))}
            </tbody>
            <tfoot>
              {riga('totale-costi', '', 'Totale costi', parziale ? `${consCosti.length} voci su ${a.costi.length} consuntivate` : null,
                a.costoPrev,
                consCosti.length ? `€${consCosti.reduce((s, v) => s + v.cons, 0).toFixed(2)}` : vuoto,
                cellaScostamento(scostCosti, true), 'riga-totale-cruscotto')}
              <tr className="riga-totale-cruscotto riga-margine-cruscotto">
                <td className="cella-tipo"></td>
                <td>Margine</td>
                <td className="cella-nota">{ETICHETTA_CONSUNTIVO[a.statoMargine]}</td>
                <td style={{ color: a.marginePrev >= 0 ? '#2e7d32' : '#c62828' }}>€{a.marginePrev.toFixed(2)}</td>
                <td style={{ color: a.margineEff >= 0 ? '#2e7d32' : '#c62828' }}>{a.statoMargine === 'prev' || a.statoMargine === 'vuoto' ? vuoto : `€${a.margineEff.toFixed(2)}`}</td>
                <td>{a.statoMargine === 'prev' || a.statoMargine === 'vuoto' ? vuoto : cellaScostamento(a.margineEff - a.marginePrev, false)}</td>
              </tr>
            </tfoot>
          </table>
        </td>
      </tr>
    );
  };

  // ====================== ANDAMENTO (grafici) ======================  // ====================== ANDAMENTO (grafici) ======================
  const annoCorrente = String(new Date().getFullYear());
  // Andamento e Per gioco hanno lo stesso periodo; si parte dall'anno in corso.
  const [periodoAnd, setPeriodoAnd] = useState(periodoAnnoCorrente);
  const { anno: annoSel, mese: meseSel, settimana: settimanaAnd } = scomponiPeriodo(periodoAnd);
  // Una FORSE non e' ancora una partita: i suoi numeri sono un'ipotesi. Tenerla fuori serve a
  // guardare l'andamento di quello che e' stato venduto davvero; tenerla dentro serve a vedere
  // dove si sta andando. Le due domande sono diverse, quindi si sceglie.
  // Accesa all'apertura: di norma si guarda quello che e' stato venduto davvero, e una FORSE e'
  // un'ipotesi. Chi vuole vedere anche il futuro la spegne.
  const [centroCostoSel, setCentroCostoSel] = useState("");
  const [centroRicavoSel, setCentroRicavoSel] = useState("");

  const centriCostoDisponibili = useMemo(() => [...new Set(campi.map(c => c.centroCosto).filter(Boolean))].sort(), [campi]);
  const centriRicavoDisponibili = useMemo(() => [...new Set(giochi.map(g => g.centro_ricavo).filter(Boolean))].sort(), [giochi]);

  // ====================== PREVENTIVI (statistiche dell'offerta) ======================
  // Un preventivo finisce in uno di tre esiti, ed e' su questo che si misura tutto il resto:
  //   vinto    confermato dal cliente, o gia' diventato una prenotazione
  //   perso    annullato, oppure scaduto senza risposta -- un'offerta che non e' stata raccolta
  //   aperto   emesso da poco, ancora dentro la validita' dell'offerta: non si sa ancora
  // Gli aperti restano fuori dal calcolo della conversione: contarli fra i persi farebbe sembrare
  // disastroso il mese in corso, dove metà dei preventivi ha appena preso la strada del cliente.
  // (La regola dell'esito sta a inizio file, in esitoDi: la usa anche chi legge le righe.)
  //
  // Un preventivo ha due date, e rispondono a due domande diverse: quando l'abbiamo mandato, e
  // quando si sarebbe giocato. Si sceglie quale far valere per anno, mese e settimana, invece di
  // avere due serie di filtri che si intralciano.
  const [riferimentoPrev, setRiferimentoPrev] = useState('emissione'); // 'emissione' | 'evento'
  const dataPrevDi = useCallback((p) => (riferimentoPrev === 'evento'
    ? estraiDateDaPeriodo(p.periodo).inizio
    : String(p.dataEmissione || '').slice(0, 10)), [riferimentoPrev]);
  // Le offerte "con opzioni" propongono al cliente piu' soluzioni fra cui scegliere: una sola
  // diventera' una partita, quindi contarle tutte gonfia il valore offerto e abbassa la conversione.
  const [senzaOpzioni, setSenzaOpzioni] = useState(false);
  // I preventivi di prima del gestionale (vedi INIZIO_GESTIONALE) restano fuori, finche' non si toglie
  // la spunta. Vale sulla data di emissione anche quando il periodo si sceglie sulla data dell'evento.
  const [soloGestionale, setSoloGestionale] = useState(true);

  // Il periodo, sulla data scelta sopra; si parte dall'anno in corso.
  const [periodoPrevC, setPeriodoPrevC] = useState(periodoAnnoCorrente);
  const { anno: annoPrevSel, mese: mesePrevSel, settimana: settimanaPrevSel } = scomponiPeriodo(periodoPrevC);

  // Da quale sede parte un gioco a listino, e come si chiama: servono a dire quali giochi e quali
  // fornitori compaiono nelle offerte, che il preventivo scrive per id di listino e non per nome.
  const rigaListino = useMemo(() => {
    const nomeSede = Object.fromEntries(sedi.map(s => [String(s.id), s.nome]));
    return Object.fromEntries(listino.map(g => [String(g.id), {
      gioco: giocoPerId[g.giocoId]?.nome || 'Gioco non a catalogo',
      sede: nomeSede[String(g.locationId)] || 'Sede non indicata',
    }]));
  }, [listino, sedi, giocoPerId]);

  const statPreventivi = useMemo(() => {
    const settimana = settimanaPrevSel ? { da: settimanaPrevSel[0], a: settimanaPrevSel[1] } : null;
    const nelPeriodo = preventivi.filter(p => {
      if (senzaOpzioni && p.mostraComeOpzioni) return false;
      if (soloGestionale && !emessoNelGestionale(p)) return false;
      if (esitoDi(p) === null) return false;
      const data = dataPrevDi(p);
      if (!data) return false;
      if (annoPrevSel && data.slice(0, 4) !== annoPrevSel) return false;
      if (mesePrevSel && parseInt(data.slice(5, 7), 10) !== parseInt(mesePrevSel, 10)) return false;
      if (settimana && !(data >= settimana.da && data <= settimana.a)) return false;
      return true;
    });
    const valore = (p) => parseFloat(p.totaleVendita) || 0;
    const costo = (p) => parseFloat(p.costoVivoTotale) || 0;

    const vuoto = () => ({ n: 0, valore: 0 });
    const totali = { emessi: vuoto(), vinto: vuoto(), perso: vuoto(), aperto: vuoto(), margine: 0 };
    const perMese = MESI.map((label, i) => ({ periodo: label, mese: i + 1, emessi: 0, vinto: 0, perso: 0, aperto: 0, valoreVinto: 0, valorePerso: 0, valoreAperto: 0, valore: 0 }));
    const perAnno = {};
    const perGruppo = { gioco: {}, sede: {} };
    let scadutiSenzaRisposta = 0;

    nelPeriodo.forEach(p => {
      const esito = esitoDi(p);
      totali.emessi.n++; totali.emessi.valore += valore(p);
      totali[esito].n++; totali[esito].valore += valore(p);
      totali.margine += valore(p) - costo(p);

      const anno = dataPrevDi(p).slice(0, 4);
      if (!perAnno[anno]) perAnno[anno] = { periodo: anno, emessi: 0, vinto: 0, perso: 0, aperto: 0, valoreVinto: 0, valorePerso: 0, valoreAperto: 0, valore: 0 };
      const riga = annoPrevSel ? perMese[parseInt(dataPrevDi(p).slice(5, 7), 10) - 1] : perAnno[anno];
      if (riga) {
        riga.emessi++; riga[esito]++; riga.valore += valore(p);
        riga[esito === ESITO.VINTO ? 'valoreVinto' : esito === ESITO.PERSO ? 'valorePerso' : 'valoreAperto'] += valore(p);
      }

      if (statoPreventivoDi(p) === STATO_PREVENTIVO.AZIONE_RICHIESTA) scadutiSenzaRisposta++;

      // Un preventivo conta una volta per ogni gioco e per ogni sede che contiene: e' l'offerta a
      // essere vinta o persa, non la singola riga, quindi il valore non si spezza e non si somma
      // qui -- si contano le offerte.
      const righe = Array.isArray(p.gonfiabili) ? p.gonfiabili.filter(Boolean) : [];
      const visti = { gioco: new Set(), sede: new Set() };
      righe.forEach(g => {
        // I preventivi piu' vecchi non agganciano il listino: la riga porta solo il nome scritto
        // allora, e quello si usa. La sede invece non c'era proprio, e non si inventa.
        const info = rigaListino[String(g.gonfiabileId)] || {};
        const sedeScritta = g.sedePartenza === SENZA_SEDE ? 'Senza sede di partenza' : (nomeSedeDiId[String(g.sedeId)] || g.sedePartenza);
        const nomi = {
          gioco: info.gioco || g.nome || 'Gioco non riconosciuto',
          sede: sedeScritta || info.sede || 'Sede non indicata',
        };
        ['gioco', 'sede'].forEach(dim => {
          const nome = nomi[dim];
          if (visti[dim].has(nome)) return;
          visti[dim].add(nome);
          const per = (perGruppo[dim][nome] = perGruppo[dim][nome] || { nome, emessi: 0, vinto: 0, perso: 0, aperto: 0, valoreVinto: 0 });
          per.emessi++; per[esito]++;
          if (esito === ESITO.VINTO) per.valoreVinto += valore(p);
        });
      });
    });

    // La conversione si misura su quello che una risposta ce l'ha: vinti su vinti piu' persi.
    const conversione = (v, pr) => (v + pr > 0 ? (v / (v + pr)) * 100 : null);
    const conRapporto = (righe) => righe.map(r => ({ ...r, conversione: conversione(r.vinto, r.perso) }));
    const gruppi = (dim) => Object.values(perGruppo[dim])
      .map(r => ({ ...r, conversione: conversione(r.vinto, r.perso) }))
      .sort((a, b) => b.emessi - a.emessi);

    const annullati = nelPeriodo.filter(p => statoPreventivoDi(p) === STATO_PREVENTIVO.ANNULLATO);

    return {
      totali: {
        ...totali,
        conversione: conversione(totali.vinto.n, totali.perso.n),
        medio: totali.emessi.n > 0 ? totali.emessi.valore / totali.emessi.n : 0,
        medioVinto: totali.vinto.n > 0 ? totali.vinto.valore / totali.vinto.n : 0,
        marginePerc: totali.emessi.valore > 0 ? (totali.margine / totali.emessi.valore) * 100 : null,
      },
      periodi: conRapporto(annoPrevSel ? perMese : Object.values(perAnno).sort((a, b) => a.periodo.localeCompare(b.periodo))),
      giochi: gruppi('gioco'),
      sedi: gruppi('sede'),
      motivi: raggruppaPerCategoria(annullati),
      scadutiSenzaRisposta,
      annullati: annullati.length,
    };
  }, [preventivi, annoPrevSel, mesePrevSel, periodoPrevC, senzaOpzioni, soloGestionale, dataPrevDi, rigaListino, nomeSedeDiId]);

  const percentuale = (v) => (v == null ? '—' : `${v.toFixed(0)}%`);

  // ====================== ANNULLATI (perche' le cose non si fanno) ======================
  // Due sottoschede, una per le partite e una per le offerte, con la stessa domanda: quanto si
  // perde, e perche'. Il perche' e' la categoria scelta annullando (CATEGORIE_ANNULLAMENTO); la
  // nota scritta a mano accompagna la riga nell'elenco.
  //
  // Sulle partite lo stato ANNULLATA tiene insieme due storie che non si sommano. Una partita
  // senza incasso prenotata non lo e' mai stata davvero: e' una richiesta sfumata, e quello che
  // ha da dire e' perche' non si e' chiuso -- e' di queste che parla la scheda. Una con l'incasso
  // invece era una prenotazione vera, annullata dopo: li' non c'e' niente da imparare sul perche'
  // non vendiamo, c'e' del denaro da seguire (un voucher, o una penale trattenuta). Mescolarle
  // vorrebbe dire contare fra le occasioni perse una partita che e' stata venduta.
  //
  // Le richieste non valide restano nell'elenco ma fuori dalle percentuali, e con quelle passate a
  // un'altra nostra formula fuori dal valore perso: annullate si', perse no.
  //
  // La data che conta e' quella della partita per le prenotazioni, quella di emissione per i
  // preventivi: il giorno dell'annullamento non e' scritto da nessuna parte.
  const vediAnnullati = (v) => puoVedere(user, 'costiricavi', 'annullati', v);
  const [vistaAnnullati, setVistaAnnullati] = useState(() => ['pren_annullate', 'prev_annullati', 'prev_analisi'].find(vediAnnullati) || 'pren_annullate');
  const annullatiPren = vistaAnnullati === 'pren_annullate';
  // Gli annullamenti sono pochi: si parte da tutti gli anni, che e' dove i motivi si ripetono.
  const [periodoAnn, setPeriodoAnn] = useState(() => ({ ...periodoIniziale(), tipo: 'tutto' }));
  const { anno: annoAnn, mese: meseAnnSel, settimana: settimanaAnn } = scomponiPeriodo(periodoAnn);
  // '' = le sfumate (la vista di casa), 'annullate' = quelle annullate dopo l'incasso, 'tutte'.
  const [statoAnn, setStatoAnn] = useState(""); // solo per le prenotazioni
  const [motivoAnn, setMotivoAnn] = useState(null); // categoria scelta ('' = non classificati), null = tutte
  // Vale solo per i preventivi: una prenotazione annullata non porta i km.
  const [soloVicini, setSoloVicini] = useState(false);
  // Anche questo vale solo per i preventivi: un'offerta con piu' soluzioni alternative sfuma tutta
  // insieme, e contare ogni opzione come un preventivo perso gonfia quello che abbiamo perso
  // davvero. E' lo stesso filtro della scheda Preventivi, ma con la sua spunta: due schede che si
  // cambiano i filtri a vicenda, senza dirlo, sono peggio di due spunte da mettere.
  const [senzaOpzioniAnn, setSenzaOpzioniAnn] = useState(false);
  // Come nella scheda Preventivi, con la sua spunta: fuori i preventivi di prima del gestionale.
  const [soloGestionaleAnn, setSoloGestionaleAnn] = useState(true);

  const dataAnnullatoDi = useCallback((p) => String((annullatiPren ? p.data : p.dataEmissione) || '').slice(0, 10), [annullatiPren]);
  // L'elenco degli sfumati si legge a pagine da 50; cambiando i filtri si riparte dalla prima.
  const statAnnullati = useMemo(() => {
    const nelPeriodo = (annullatiPren ? tutteLePrenotazioni : preventivi).filter(p => {
      const data = dataAnnullatoDi(p);
      if (!data) return false;
      if (annoAnn && data.slice(0, 4) !== annoAnn) return false;
      if (meseAnnSel && parseInt(data.slice(5, 7), 10) !== parseInt(meseAnnSel, 10)) return false;
      if (fuoriSettimana(settimanaAnn, data)) return false;
      if (!annullatiPren && senzaOpzioniAnn && p.mostraComeOpzioni) return false;
      if (!annullatiPren && soloGestionaleAnn && !emessoNelGestionale(p)) return false;
      // Senza distanza non si sa da che parte della soglia stia, quindi resta fuori dai vicini.
      if (!annullatiPren && soloVicini) {
        const km = kmDi(p);
        if (km == null || km > SOGLIA_VICINI_KM) return false;
      }
      return true;
    });
    const perData = (a, b) => dataAnnullatoDi(b).localeCompare(dataAnnullatoDi(a));
    const fuori = (p) => !!categoriaAnnullamentoDi(p)?.fuoriStatistiche;
    const valore = annullatiPren ? nettoRicavo : (p) => parseFloat(p.totaleVendita) || 0;
    const dopoIncasso = annullatiPren
      ? nelPeriodo.filter(p => p.stato === STATO_PREN.ANNULLATA && !sfumata(p))
      : [];
    const annullati = annullatiPren
      ? nelPeriodo.filter(p => p.stato === STATO_PREN.ANNULLATA
          && (statoAnn === 'annullate' ? !sfumata(p) : statoAnn === 'tutte' ? true : sfumata(p)))
      : nelPeriodo.filter(p => statoPreventivoDi(p) === STATO_PREVENTIVO.ANNULLATO);
    const motivi = raggruppaPerCategoria(annullati, valore);
    const scelto = motivoAnn == null ? null : motivi.find(m => m.chiave === motivoAnn);
    // Il quadro del periodo: tutto quello che e' entrato, diviso per com'e' andato a finire. Le voci
    // si sommano al totale, cosi' si legge subito quanto e' ancora in sospeso. Le richieste non
    // valide restano fuori anche qui: non c'erano davvero.
    const valide = nelPeriodo.filter(p => !fuori(p));
    const voce = (righe) => ({ n: righe.length, valore: righe.reduce((s, p) => s + valore(p), 0) });
    const quadro = annullatiPren
      ? [
        { id: 'confermate', etichetta: 'Confermate', colore: '#16a34a', ...voce(valide.filter(giocata)), sotto: 'giocate o da giocare' },
        { id: 'forse', etichetta: 'Forse', colore: '#f59e0b', ...voce(valide.filter(p => p.stato === STATO_PREN.FORSE)), sotto: 'in attesa di acconto o conferma' },
        { id: 'sfumate', etichetta: 'Sfumate', colore: COLORE_SFUMATE, ...voce(valide.filter(sfumata)), sotto: 'mai prenotate: nessun incasso' },
        // Una prenotazione vera annullata dopo l'incasso non e' ne' confermata ne' sfumata: ha una
        // voce sua, che compare solo quando c'e'.
        { id: 'annullate', etichetta: 'Annullate dopo l\'incasso', colore: COLORE_ANNULLATE_INCASSO, ...voce(valide.filter(p => p.stato === STATO_PREN.ANNULLATA && !sfumata(p))), sotto: 'diventate voucher o con penale', facoltativa: true },
      ]
      : (() => {
        const stato = (...stati) => valide.filter(p => stati.includes(statoPreventivoDi(p)));
        const scaduti = stato(STATO_PREVENTIVO.AZIONE_RICHIESTA).length;
        const inRecall = stato(STATO_PREVENTIVO.RECALL).length;
        const altraFormula = stato(STATO_PREVENTIVO.ANNULLATO).filter(annullatoMaNonPerso).length;
        return [
          { id: 'confermati', etichetta: 'Confermati', colore: '#16a34a', ...voce(stato(STATO_PREVENTIVO.CONFERMATO, STATO_PREVENTIVO.PRENOTATO)), sotto: 'accettati dal cliente o già prenotati' },
          { id: 'forse', etichetta: 'Forse', colore: '#f59e0b', ...voce(stato(STATO_PREVENTIVO.REGISTRATO, STATO_PREVENTIVO.AZIONE_RICHIESTA, STATO_PREVENTIVO.RECALL)), sotto: (scaduti > 0 || inRecall > 0) ? `di cui ${[scaduti > 0 && `${scaduti} in Azione richiesta`, inRecall > 0 && `${inRecall} in recall`].filter(Boolean).join(', ')}` : 'ancora nella validità dell\'offerta' },
          { id: 'sfumati', etichetta: 'Sfumati', colore: COLORE_SFUMATE, ...voce(stato(STATO_PREVENTIVO.ANNULLATO)), sotto: altraFormula > 0 ? `di cui ${altraFormula} passati a un'altra nostra formula` : 'chiusi senza diventare niente' },
        ];
      })();
    const comune = {
      quadro: quadro.filter(v => !v.facoltativa || v.n > 0),
      escluse: voce(nelPeriodo.filter(fuori)),
      // Il totale su cui si calcolano le percentuali: le richieste non valide non c'erano davvero.
      totale: nelPeriodo.filter(p => !fuori(p)).length,
      annullati, motivi,
      nonPersi: annullati.filter(annullatoMaNonPerso),
      daClassificare: annullati.filter(p => !categoriaAnnullamentoDi(p)).length,
      righe: (scelto ? scelto.righe : annullati).slice().sort(perData),
    };

    if (annullatiPren) {
      // Le sfumate seguono la vista scelta; le annullate dopo l'incasso si contano sempre su tutto
      // il periodo, perche' il loro riquadro c'e' anche quando la scheda sta guardando altro. Una
      // vale quanto c'e' dentro il voucher o quanto si e' trattenuto, non il prezzo della partita.
      const sfumate = annullati.filter(sfumata);
      const trasformate = dopoIncasso.filter(trasformataInVoucher);
      const conPenale = dopoIncasso.filter(annullataConPenale);
      return {
        ...comune,
        sfumate: sfumate.filter(p => !fuori(p)),
        trasformate: trasformate.filter(p => !fuori(p)),
        conPenale: conPenale.filter(p => !fuori(p)),
        dopoIncasso: dopoIncasso.filter(p => !fuori(p)),
        ricavoPerso: sfumate.filter(p => !annullatoMaNonPerso(p)).reduce((s, p) => s + nettoRicavo(p), 0),
        parcheggiato: trasformate.reduce((s, p) => s + (valoriVoucher[p.voucherGenerato] || 0), 0),
        trattenuto: conPenale.reduce((s, p) => s + incassoTrattenutoDi(p), 0),
        conCosti: annullati.filter(p => costiAnnullamentoDi(p).size > 0),
      };
    }

    const persi = annullati.filter(p => !annullatoMaNonPerso(p));
    return {
      ...comune,
      persi,
      valorePerso: persi.reduce((s, p) => s + valore(p), 0),
      // Gli scaduti senza risposta sono persi anche loro, ma una categoria non ce l'hanno ancora: chi
      // li annulla gliela da'. Si contano per dire quanti potrebbero ancora arrivare in questa lista.
      azioneRichiesta: nelPeriodo.filter(p => statoPreventivoDi(p) === STATO_PREVENTIVO.AZIONE_RICHIESTA).length,
    };
  }, [annullatiPren, tutteLePrenotazioni, preventivi, dataAnnullatoDi, annoAnn, meseAnnSel, periodoAnn, statoAnn, motivoAnn, soloVicini, senzaOpzioniAnn, soloGestionaleAnn, valoriVoucher]);
  const pagineAnnullati = usePaginazione(statAnnullati.righe.length, [annullatiPren, periodoAnn, statoAnn, motivoAnn, soloVicini, soloGestionaleAnn]);

  // Che fine ha fatto una partita annullata, in due parole. Lo stato da solo direbbe "ANNULLATA"
  // su tutte e tre le storie, che e' il motivo per cui questa scheda le teneva mescolate.
  const esitoAnnullata = (p) => (trasformataInVoucher(p)
    ? { testo: `voucher ${p.voucherGenerato}`, colore: '#5b21b6' }
    : annullataConPenale(p)
      ? { testo: `fuori termine · €${incassoTrattenutoDi(p).toFixed(2)} trattenuti`, colore: '#b45309' }
      : { testo: 'sfumata: mai prenotata', colore: '#94a3b8' });

  const esportaAnnullati = () => {
    if (statAnnullati.righe.length === 0) return alert("Niente da esportare.");
    const righe = annullatiPren
      ? statAnnullati.righe.map(p => ({
        Codice: p.id, 'Data evento': p.data, Nominativo: p.nominativo || '', Partita: etichettaDi(p),
        Stato: etichettaStatoPrenDi(p), Esito: esitoAnnullata(p).testo,
        Categoria: etichettaCategoriaAnnullamento(p), Nota: p.motivoAnnullamento || '',
        'Costi da sostenere': [...costiAnnullamentoDi(p)].map(c => ETICHETTA_COSTO_ANNULLAMENTO[c] || c).join(', '),
        'Ricavo netto': +nettoRicavo(p).toFixed(2),
      }))
      : statAnnullati.righe.map(p => ({
        Codice: p.codice, Emissione: String(p.dataEmissione || '').slice(0, 10), Evento: estraiDateDaPeriodo(p.periodo).inizio || '',
        Referente: p.nomeReferente || '', Destinazione: p.destinazione || '', 'Km andata': kmDi(p) == null ? '' : Math.round(kmDi(p)),
        Categoria: etichettaCategoriaAnnullamento(p), Nota: p.motivoAnnullamento || '',
        Valore: +(parseFloat(p.totaleVendita) || 0).toFixed(2),
      }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(righe), 'Elenco');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(statAnnullati.motivi.map(m => ({ Categoria: m.nome, Quanti: m.n, Valore: +m.valore.toFixed(2) }))), 'Categorie');
    XLSX.writeFile(wb, `Cruscotto_${annullatiPren ? 'Prenotazioni' : 'Preventivi'}_annullati${annoAnn ? `_${annoAnn}` : ''}.xlsx`);
  };

  const esportaPreventivi = () => {
    if (statPreventivi.totali.emessi.n === 0) return alert("Nessun preventivo da esportare.");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(statPreventivi.periodi.map(r => ({
      Periodo: r.periodo, Emessi: r.emessi, Vinti: r.vinto, Persi: r.perso, Aperti: r.aperto,
      'Conversione %': r.conversione == null ? '' : +r.conversione.toFixed(1),
      'Valore emesso': +r.valore.toFixed(2), 'Valore vinto': +r.valoreVinto.toFixed(2), 'Valore perso': +r.valorePerso.toFixed(2),
    }))), 'Per periodo');
    const perDimensione = (righe) => righe.map(r => ({
      Nome: r.nome, Preventivi: r.emessi, Vinti: r.vinto, Persi: r.perso, Aperti: r.aperto,
      'Conversione %': r.conversione == null ? '' : +r.conversione.toFixed(1), 'Valore vinto': +r.valoreVinto.toFixed(2),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perDimensione(statPreventivi.giochi)), 'Per gioco');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perDimensione(statPreventivi.sedi)), 'Per sede');
    XLSX.writeFile(wb, `Cruscotto_Preventivi${annoPrevSel ? `_${annoPrevSel}` : ''}.xlsx`);
  };

  // ====================== PER GIOCO ======================
  // Una prenotazione e' una vendita sola, ma le domande a cui questa scheda deve rispondere --
  // quanto rende l'Archery, quanto pesa una sede, come va la famiglia Gonfiabili -- si fanno sul
  // gioco, non sulla vendita. Quindi ogni prenotazione viene aperta nelle sue righe.
  //
  // Dove il dettaglio c'e', una riga per voce. Dove non c'e' -- e oggi e' quasi sempre cosi', il
  // dettaglio e' appena nato -- una riga sola, con il gioco della prenotazione e i suoi totali:
  // il resoconto vale su tutto lo storico, non solo sulle prenotazioni fatte da domani.
  //
  // Due cose sui numeri. Lo sconto e' una percentuale sul totale e sulle voci non compare, quindi
  // le righe vengono riportate in proporzione al netto davvero incassato: senza, questa scheda
  // direbbe importi piu' alti della scheda Tabella sulle stesse partite. Campo e rinfresco non
  // sono di nessun gioco in particolare e vanno sul gioco che identifica la prenotazione: e'
  // un'approssimazione voluta -- quei costi si controllano per campo e per data -- e tiene i
  // totali quadrati con il resto del modulo invece di inventare una categoria che non esiste.
  const [raggruppaPer, setRaggruppaPer] = useState('centro');

  // Le righe si costruiscono due volte sulle stesse regole: una per quello che la scheda mostra,
  // una per le sole FORSE, che il grafico vuole anche quando il resto guarda solo le confermate.
  // Il filtro di stato arriva da fuori; periodo, voci, sconto e compensi restano scritti una volta.
  const righeDa = useCallback((tieni) => {
    const righe = [];
    prenotazioni.forEach(p => {
      if (!p.data) return;
      if (annoSel && p.data.slice(0, 4) !== annoSel) return;
      if (annoSel && meseSel && parseInt(p.data.slice(5, 7), 10) !== parseInt(meseSel, 10)) return;
      if (fuoriSettimana(settimanaAnd, p.data)) return;
      if (!tieni(p)) return;
      const voci = Array.isArray(p.voci) ? p.voci.filter(Boolean) : [];
      const costoStruttura = nettoCampo(p) + nettoRinf(p);
      // Il compenso sta sulla prenotazione, non sul singolo gioco: va sul gioco che la identifica,
      // come campo e rinfresco.
      const compPrev = compensoPrevisto[p.id] || 0;
      const compCons = compensoConsuntivato[p.id] || 0;
      const base = (extra) => ({ pren: p, giocoId: p.giocoId ?? null, nome: '', sede: sedeDiRipiego(p), ricavo: 0, costo: 0, compPrev: 0, compCons: 0, ...extra });
      if (voci.length > 0) {
        const sommaVoci = voci.reduce((t, v) => t + (parseFloat(v.ricavo) || 0), 0);
        // Le righe di un pacchetto a prezzo fisso non portano importi: il prezzo sta sul
        // pacchetto, non su di loro. Senza questo caso il ricavo di quelle prenotazioni sparirebbe
        // dal resoconto -- moltiplicato per zero -- invece di dividersi fra i giochi che lo hanno
        // prodotto. "Due giochi (2h)" e' un'ora per uno, quindi la divisione e' in parti uguali.
        const inPartiUguali = sommaVoci === 0;
        const proporzione = inPartiUguali ? (nettoRicavo(p) / voci.length) : (nettoRicavo(p) / sommaVoci);
        voci.forEach(v => righe.push({
          pren: p,
          giocoId: v.giocoId ?? null,
          nome: v.nome || '',
          sede: nomeSedeDiId[String(v.sedeId)] || v.sede || sedeDiRipiego(p),
          ricavo: inPartiUguali ? proporzione : (parseFloat(v.ricavo) || 0) * proporzione,
          // Un gioco che parte da una nostra sede non ci costa niente di suo: il prezzo a listino
          // serve al preventivatore per calcolare la vendita, e il costo che il preventivo gli
          // attribuisce e' la logistica -- cioe' il rimborso all'operatore, che qui arriva dal
          // compenso. Lasciarlo qui vorrebbe dire pagarlo due volte.
          costo: nostra(v.sede || sedeDiRipiego(p)) ? 0 : (parseFloat(v.costo) || 0),
          compPrev: 0, compCons: 0,
        }));
        righe.push(base({ costo: costoStruttura, compPrev, compCons }));
      } else {
        righe.push(base({ ricavo: nettoRicavo(p), costo: nettoEreditato(p) + costoStruttura, compPrev, compCons }));
      }
    });
    return righe;
  }, [prenotazioni, annoSel, meseSel, periodoAnd, sedeDiRipiego, nostra, nomeSedeDiId, compensoPrevisto, compensoConsuntivato]);

  // Le righe sono quelle giocate davvero -- le pregresse della vecchia gestione comprese. Le
  // partite ancora da confermare non entrano qui: i loro numeri sono un'ipotesi, e sporcherebbero
  // costi e margini. Nel grafico si vedono comunque, a parte, in cima alla colonna.
  const righePerGioco = useMemo(() => righeDa(giocata), [righeDa]);
  // Le FORSE a parte, sempre: sono l'ipotesi che sta in cima alla colonna dell'andamento.
  const righeForse = useMemo(() => righeDa(p => p.stato === STATO_PREN.FORSE), [righeDa]);

  // Anche i grafici guardano le righe, non le vendite intere. Un grafico intitolato "ricavi per
  // centro di ricavo" che non sa mostrare i 600 euro di Archery Tag, perche' sono stati venduti
  // dentro una partita di Bubble Football, sta rispondendo a una domanda diversa da quella che
  // ha scritto in cima. Anno e mese sono gia' applicati a monte: qui restano i due centri.
  const neiCentri = useCallback((r) => {
    if (centroCostoSel && centroCostoDi(r.pren) !== centroCostoSel) return false;
    if (centroRicavoSel && centroRicavoDiRiga(r) !== centroRicavoSel) return false;
    return true;
  }, [centroCostoSel, centroRicavoSel, centroCostoDi, centroRicavoDiRiga]);
  const righeAndamento = useMemo(() => righePerGioco.filter(neiCentri), [righePerGioco, neiCentri]);
  const righeForseAndamento = useMemo(() => righeForse.filter(neiCentri), [righeForse, neiCentri]);

  const datiBarre = useMemo(() => {
    // Qui il costo e' quello preventivo: e' l'unico che esiste su tutte le partite, e un grafico
    // di andamento che si svuota man mano che si indietreggia nel tempo non racconta niente.
    const somma = (dove, r) => {
      const costo = r.costo + r.compPrev;
      dove.ricavo += r.ricavo; dove.costo += costo; dove.margine += (r.ricavo - costo);
    };
    // Il forse e' solo ricavo: il suo costo non si somma a quello vero, perche' finche' la partita
    // non e' confermata quel costo non lo abbiamo sostenuto.
    const forsePer = {};
    righeForseAndamento.forEach(r => {
      const k = annoSel ? String(parseInt(r.pren.data.slice(5, 7), 10) - 1) : r.pren.data.slice(0, 4);
      forsePer[k] = (forsePer[k] || 0) + r.ricavo;
    });
    if (!annoSel) {
      const per = {};
      const slot = (anno) => {
        if (!per[anno]) per[anno] = { periodo: anno, ricavo: 0, costo: 0, margine: 0, forse: 0 };
        return per[anno];
      };
      righeAndamento.forEach(r => somma(slot(r.pren.data.slice(0, 4)), r));
      // Un anno fatto di sole FORSE -- la stagione che viene -- esiste solo qui: va creato.
      Object.entries(forsePer).forEach(([anno, v]) => { slot(anno).forse = v; });
      return Object.values(per).sort((a, b) => a.periodo.localeCompare(b.periodo));
    }
    const per = MESI.map(label => ({ periodo: label, ricavo: 0, costo: 0, margine: 0, forse: 0 }));
    righeAndamento.forEach(r => {
      const mIdx = parseInt(r.pren.data.slice(5, 7), 10) - 1;
      if (mIdx < 0 || mIdx > 11) return;
      somma(per[mIdx], r);
    });
    Object.entries(forsePer).forEach(([i, v]) => { if (per[i]) per[i].forse = v; });
    return per;
  }, [righeAndamento, righeForseAndamento, annoSel]);

  // Dove arriva l'asse: ai 30.000 fissi, o al primo scatto da 5.000 che contiene la colonna piu'
  // alta. Sotto lo zero scende allo stesso modo, quando un periodo chiude in perdita.
  const asseRicavo = useMemo(() => {
    const cime = datiBarre.map(d => d.costo + Math.max(d.margine, 0) + (d.forse || 0));
    const fondi = datiBarre.map(d => Math.min(d.margine, 0));
    const max = Math.ceil(Math.max(TETTO_ASSE, ...cime) / PASSO_ASSE) * PASSO_ASSE;
    const min = Math.floor(Math.min(0, ...fondi) / PASSO_ASSE) * PASSO_ASSE;
    const ticks = [];
    for (let v = min; v <= max; v += PASSO_ASSE) ticks.push(v);
    return { dominio: [min, max], ticks };
  }, [datiBarre]);

  const mappaColoriCosto = useMemo(() => mappaColoriCentri(campi.map(c => c.centroCosto)), [campi]);
  // Il ricavo si divide in due storie che non si confrontano fra loro. Una partita su un nostro
  // campo si guarda per campo, perche' e' il campo che la rende possibile; un noleggio giocato dal
  // cliente non ha campo, e quello che conta e' da dove parte il gioco. Insieme in una torta sola
  // finivano dieci campi e una fetta informe: separate, ognuna risponde alla sua domanda, e le due
  // insieme fanno tutto il ricavo del periodo.
  // Dove si sta guardando: ogni passo del percorso e' un filtro ("solo i noleggi", "solo
  // Laquilone"), la divisione dice come tagliare quello che resta. Due cose separate di proposito:
  // i pulsanti cambiano il taglio senza perdere il posto, e la briciola di pane riporta su.
  const [percorsoTorta, setPercorsoTorta] = useState([]);
  const [divisioneTorta, setDivisioneTorta] = useState('famiglia');
  const provinciaDelCampo = useCallback((p) => campi.find(c => c.id === p.campoId)?.provincia || 'Provincia non indicata', [campi]);
  const nomeGiocoDiRiga = useCallback((r) => (r.giocoId != null ? giocoPerId[r.giocoId]?.nome : null) || r.nome || 'Non assegnato', [giocoPerId]);
  // Come si chiama una riga secondo il punto di vista scelto. Campo e provincia non esistono per un
  // noleggio, e invece di inventare un "non indicato" lo dicono per quello che e': un noleggio.
  const valoreTorta = useCallback((r, dim) => {
    if (dim === 'famiglia') return r.pren.campoId ? FAMIGLIA_CAMPI : COSTI_NOLEGGI;
    if (dim === 'campo') return centroCostoDi(r.pren);
    if (dim === 'provincia') return r.pren.campoId ? provinciaDelCampo(r.pren) : COSTI_NOLEGGI;
    if (dim === 'sede') return r.sede || SEDE_NON_INDICATA_ETICHETTA;
    if (dim === 'gioco') return nomeGiocoDiRiga(r);
    return centroRicavoDiRiga(r);
  }, [centroCostoDi, provinciaDelCampo, nomeGiocoDiRiga, centroRicavoDiRiga]);
  const righeTorta = useMemo(
    () => righeAndamento.filter(r => percorsoTorta.every(t => valoreTorta(r, t.dim) === t.nome)),
    [righeAndamento, percorsoTorta, valoreTorta]
  );
  const datiTorta = useMemo(
    () => raggruppaPerCentro(righeTorta, (r) => valoreTorta(r, divisioneTorta), (r) => r.ricavo),
    [righeTorta, divisioneTorta, valoreTorta]
  );
  const totaleTorta = useMemo(() => datiTorta.reduce((t, v) => t + v.valore, 0), [datiTorta]);
  // Al centro della ciambella, sotto il totale: quante partite ci sono dentro. Si contano le
  // prenotazioni, non le righe -- una partita con due giochi resta una partita.
  const partiteTorta = useMemo(() => new Set(righeTorta.map(r => r.pren.id)).size, [righeTorta]);
  const mappaColoriSedi = useMemo(() => mappaColoriCentri(sedi.map(x => x.nome)), [sedi]);
  const mappaColoriRicavo = useMemo(() => mappaColoriCentri(giochi.map(g => g.centro_ricavo)), [giochi]);
  const mappaColoriGiochi = useMemo(() => mappaColoriCentri(giochi.map(g => g.nome)), [giochi]);
  const mappaColoriProvince = useMemo(() => mappaColoriCentri(campi.map(c => c.provincia)), [campi]);
  const mappaColoriDivisione = { campo: mappaColoriCosto, provincia: mappaColoriProvince, sede: mappaColoriSedi, gioco: mappaColoriGiochi, centro: mappaColoriRicavo };
  const coloreFetta = (nome) => (divisioneTorta === 'famiglia'
    ? (COLORI_FAMIGLIA[nome] || COLORE_ALTRO)
    : coloreCentro(mappaColoriDivisione[divisioneTorta], nome));

  const scendiNellaTorta = (nome) => {
    if (!nome || !fettaApribile(nome)) return;
    setPercorsoTorta(prima => [...prima, { dim: divisioneTorta, nome }]);
    setDivisioneTorta(prossimaDivisione(divisioneTorta, nome));
  };
  const risaliNellaTorta = (quanti) => {
    const resta = percorsoTorta.slice(0, quanti);
    const ultimo = resta[resta.length - 1];
    setPercorsoTorta(resta);
    setDivisioneTorta(ultimo ? prossimaDivisione(ultimo.dim, ultimo.nome) : 'famiglia');
  };


  // A che gruppo appartiene una riga, secondo la dimensione scelta. Il nome arriva dal catalogo
  // per id; un servizio accessorio, che gioco non e', tiene il suo nome quando si guarda per
  // gioco e resta fuori dalle categorie che non ha.
  const gruppoDi = useCallback((r) => {
    const g = r.giocoId != null ? giocoPerId[r.giocoId] : null;
    if (raggruppaPer === 'gioco') return g?.nome || r.nome || 'Non assegnato';
    if (raggruppaPer === 'sede') return r.sede || 'Non indicata';
    if (eServizioAccessorio(r)) return SERVIZI_ACCESSORI;
    if (raggruppaPer === 'famiglia') return g?.famiglia || 'Non assegnata';
    return g?.centro_ricavo || 'Non assegnato';
  }, [giocoPerId, raggruppaPer]);

  // Ogni gruppo porta due costi e due margini: il preventivo dice quanto ci aspettiamo che costi,
  // il consuntivo quanto e' costato davvero. Differiscono solo sul compenso degli operatori --
  // fornitori, campo e rinfresco sono gli stessi -- e finche' un periodo non viene consuntivato
  // il secondo resta piu' basso del primo, perche' quel compenso non e' ancora stato liquidato.
  const gruppiPerGioco = useMemo(() => {
    const per = {};
    righePerGioco.forEach(r => {
      const k = gruppoDi(r);
      if (!per[k]) per[k] = { nome: k, ricavo: 0, costo: 0, compPrev: 0, compCons: 0, partite: new Set(), noleggi: new Set(), buffet: new Set() };
      per[k].ricavo += r.ricavo;
      per[k].costo += r.costo;
      per[k].compPrev += r.compPrev;
      per[k].compCons += r.compCons;
      per[k].partite.add(r.pren.id);
      // Si contano le partite, non le righe: una prenotazione con due giochi e' un noleggio solo.
      if (eNoleggio(r.pren)) per[k].noleggi.add(r.pren.id);
      if (conBuffet(r.pren)) per[k].buffet.add(r.pren.id);
    });
    return Object.values(per)
      .map(v => ({
        ...v,
        partite: v.partite.size,
        noleggi: v.noleggi.size,
        buffet: v.buffet.size,
        costoPrev: v.costo + v.compPrev,
        costoCons: v.costo + v.compCons,
        marginePrev: v.ricavo - v.costo - v.compPrev,
        margineCons: v.ricavo - v.costo - v.compCons,
      }))
      .sort((a, b) => b.ricavo - a.ricavo);
  }, [righePerGioco, gruppoDi]);

  // Le partite totali si contano sulle prenotazioni, non sommando i gruppi: una prenotazione con
  // due giochi di centri diversi compare in due gruppi ed e' giusto cosi', ma resta una partita.
  const partiteTotali = useMemo(() => new Set(righePerGioco.map(r => r.pren.id)).size, [righePerGioco]);
  // Noleggi e buffet si contano sulle prenotazioni per lo stesso motivo. Non sono due categorie che
  // si escludono: un noleggio col rinfresco sta in tutti e due, e non devono sommare alle partite.
  const noleggiTotali = useMemo(() => new Set(righePerGioco.filter(r => eNoleggio(r.pren)).map(r => r.pren.id)).size, [righePerGioco]);
  const buffetTotali = useMemo(() => new Set(righePerGioco.filter(r => conBuffet(r.pren)).map(r => r.pren.id)).size, [righePerGioco]);
  const totaliPerGioco = useMemo(() => gruppiPerGioco.reduce(
    (a, v) => ({
      ricavo: a.ricavo + v.ricavo,
      costoPrev: a.costoPrev + v.costoPrev, costoCons: a.costoCons + v.costoCons,
      marginePrev: a.marginePrev + v.marginePrev, margineCons: a.margineCons + v.margineCons,
    }),
    { ricavo: 0, costoPrev: 0, costoCons: 0, marginePrev: 0, margineCons: 0 }
  ), [gruppiPerGioco]);

  const ETICHETTE_RAGGRUPPAMENTO = { centro: 'Centro di ricavo', famiglia: 'Famiglia', gioco: 'Gioco', sede: 'Sede' };

  const esportaPerGioco = () => {
    if (gruppiPerGioco.length === 0) return alert("Nessun dato da esportare.");
    const ws = XLSX.utils.json_to_sheet(gruppiPerGioco.map(v => ({
      [ETICHETTE_RAGGRUPPAMENTO[raggruppaPer]]: v.nome,
      Partite: v.partite,
      'di cui noleggi': v.noleggi,
      'di cui buffet': v.buffet,
      Ricavo: +v.ricavo.toFixed(2),
      'Costo preventivo': +v.costoPrev.toFixed(2),
      'Costo consuntivo': +v.costoCons.toFixed(2),
      'Margine preventivo': +v.marginePrev.toFixed(2),
      'Margine consuntivo': +v.margineCons.toFixed(2),
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PerGioco");
    XLSX.writeFile(wb, `Costi_Ricavi_per_${raggruppaPer}.xlsx`);
  };

  // La percentuale sta dentro la fetta, in bianco: i nomi li dice la legenda, che ha anche gli
  // importi, e le linee che uscivano dalla torta rubavano meta' del riquadro. Sotto il sette per
  // cento la fetta e' troppo sottile perche' due cifre ci stiano dentro, e resta muta.
  const etichettaFetta = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }) => {
    if (percent <= 0.07) return null;
    const raggio = innerRadius + (outerRadius - innerRadius) / 2;
    const rad = -midAngle * (Math.PI / 180);
    return (
      <text
        x={cx + raggio * Math.cos(rad)} y={cy + raggio * Math.sin(rad)}
        fill="#fff" textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight={600}
      >{`${Math.round(percent * 100)}%`}</text>
    );
  };

  // La torta dell'andamento: una sola, che si guarda da piu' punti di vista. I pulsanti scelgono il
  // taglio, il clic su una fetta scende dentro quella fetta, la briciola di pane riporta su.
  // minWidth 0 e' quello che la tiene dentro il riquadro: senza, un grafico in un contenitore flex
  // non si restringe sotto la sua larghezza di partenza e sborda a destra.
  const tortaModulabile = () => {
    const dentro = percorsoTorta.length ? percorsoTorta[percorsoTorta.length - 1].nome : null;
    const passoBriciola = { background: 'none', border: 'none', padding: '2px 4px', font: 'inherit', borderRadius: '4px' };
    return (
      <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px 8px' }}>
        <h3 style={{ margin: '0 0 2px 14px', fontSize: '1rem' }}>
          Ricavo {dentro ? <>di <strong>{dentro}</strong></> : 'del periodo'}
        </h3>
        <p style={{ margin: '0 0 10px 14px', fontSize: '0.78rem', color: INK_MUTED }}>
          Scegli come dividerlo, oppure clicca una fetta per guardare solo quella. «Altro» è la coda delle voci piccole, non un posto: non si apre.
        </p>

        <nav style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px', margin: '0 0 8px 14px', fontSize: '0.85rem' }} aria-label="Dove stai guardando">
          <button
            type="button" onClick={() => risaliNellaTorta(0)} disabled={percorsoTorta.length === 0}
            style={{ ...passoBriciola, color: percorsoTorta.length === 0 ? '#0f172a' : '#0288d1', fontWeight: percorsoTorta.length === 0 ? 600 : 400, textDecoration: percorsoTorta.length === 0 ? 'none' : 'underline', cursor: percorsoTorta.length === 0 ? 'default' : 'pointer' }}
          >Tutto</button>
          {percorsoTorta.map((t, i) => {
            const ultimo = i === percorsoTorta.length - 1;
            return (
              <Fragment key={`${t.dim}-${t.nome}`}>
                <span style={{ color: '#94a3b8' }}>›</span>
                <button
                  type="button" onClick={() => risaliNellaTorta(i + 1)} disabled={ultimo}
                  title={`${ETICHETTA_DIVISIONE[t.dim]}: ${t.nome}`}
                  style={{ ...passoBriciola, color: ultimo ? '#0f172a' : '#0288d1', fontWeight: ultimo ? 600 : 400, textDecoration: ultimo ? 'none' : 'underline', cursor: ultimo ? 'default' : 'pointer' }}
                >{t.nome}</button>
              </Fragment>
            );
          })}
        </nav>

        <div className="subnav-segmented" style={{ margin: '0 0 6px 14px' }}>
          {DIVISIONI_TORTA.map(d => (
            <button
              key={d.id} type="button" className={`nav-btn ${divisioneTorta === d.id ? 'active' : ''}`}
              style={{ fontSize: '0.8rem', padding: '6px 11px' }}
              onClick={() => setDivisioneTorta(d.id)}
            >{d.etichetta}</button>
          ))}
        </div>

        {datiTorta.length === 0 ? (
          <div style={{ textAlign: 'center', color: '#666', padding: '24px' }}>
            <p style={{ margin: '0 0 10px' }}>Niente da mostrare qui: i filtri in alto hanno svuotato questo ramo.</p>
            {percorsoTorta.length > 0 && (
              <button type="button" onClick={() => risaliNellaTorta(0)} style={{ padding: '6px 14px', border: '1px solid #cbd5e1', borderRadius: '6px', background: '#fff', cursor: 'pointer' }}>Torna a tutto</button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
            {/* Il totale sta al centro del buco: e' il numero che si cerca per primo, e la ciambella
                glielo tiene libero. Va scritto dopo il grafico, o il disegno gli passa sopra, e non
                prende i clic, cosi' le fette sotto restano vive anche al centro. */}
            <div style={{ flex: '1 1 320px', minWidth: 0, position: 'relative' }}>
              <ResponsiveContainer width="100%" height={schermoStretto ? 280 : 320}>
                <PieChart margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                  {/* Recharts consegna il dato della fetta in piu' forme, a seconda di come ha costruito
                      il settore: si prende la prima che porta un nome. */}
                  <Pie
                    data={datiTorta} dataKey="valore" nameKey="nome" cx="50%" cy="50%"
                    innerRadius={schermoStretto ? '41%' : 58} outerRadius={schermoStretto ? '72%' : 100}
                    label={etichettaFetta} labelLine={false}
                    onClick={(d) => scendiNellaTorta(d?.nome || d?.payload?.nome || d?.payload?.payload?.nome)}
                  >
                    {datiTorta.map(v => (
                      <Cell key={v.nome} fill={coloreFetta(v.nome)} style={{ cursor: fettaApribile(v.nome) ? 'pointer' : 'default' }} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => formattaEuro(value)} />
                </PieChart>
              </ResponsiveContainer>
              <div style={{ position: 'absolute', inset: 0, zIndex: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', textAlign: 'center' }}>
                <span style={{ fontSize: '0.72rem', color: INK_MUTED, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{dentro || 'Ricavo'}</span>
                <span style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a' }}>{formattaEuro(totaleTorta)}</span>
                <span style={{ fontSize: '0.72rem', color: INK_MUTED }}>{partiteTorta} {partiteTorta === 1 ? 'partita' : 'partite'}</span>
              </div>
            </div>
            {/* La legenda e' anche il modo di scendere da tastiera, e dice gli importi: sulla fetta
                ci sta solo la percentuale. */}
            <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1px' }}>
              {datiTorta.map(v => {
                const apre = fettaApribile(v.nome);
                const quota = totaleTorta > 0 ? (v.valore / totaleTorta) * 100 : 0;
                return (
                  <button
                    key={v.nome} type="button" disabled={!apre} onClick={() => scendiNellaTorta(v.nome)}
                    title={apre ? `Guarda solo ${v.nome}` : 'La coda delle voci piccole: non è un posto solo'}
                    style={{
                      display: 'grid', gridTemplateColumns: '12px minmax(0, 1fr) auto 3.2em 10px', alignItems: 'center', gap: '10px',
                      background: 'none', border: 'none', padding: '6px 8px', borderRadius: '6px', font: 'inherit',
                      fontSize: '0.85rem', color: apre ? '#0f172a' : '#64748b', textAlign: 'left', cursor: apre ? 'pointer' : 'default',
                    }}
                  >
                    <span style={{ width: '12px', height: '12px', borderRadius: '3px', background: coloreFetta(v.nome) }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.nome}</span>
                    <strong>{formattaEuro(v.valore)}</strong>
                    <span style={{ color: '#64748b', textAlign: 'right' }}>{quota.toFixed(0)}%</span>
                    <span style={{ color: '#cbd5e1' }}>{apre ? '›' : ''}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <nav className="modulo-subnav no-print subnav-segmented">
        {puoVedere(user, 'costiricavi', 'andamento') && (
          <button className={`nav-btn ${currentView === 'andamento' ? 'active' : ''}`} onClick={() => setCurrentView("andamento")}><Icona nome="andamento" />Andamento</button>
        )}
        {puoVedere(user, 'costiricavi', 'pergioco') && (
          <button className={`nav-btn ${currentView === 'pergioco' ? 'active' : ''}`} onClick={() => setCurrentView("pergioco")}><Icona nome="giochi" />Per gioco</button>
        )}
        {puoVedere(user, 'costiricavi', 'cruscotto') && (
          <button className={`nav-btn ${currentView === 'cruscotto' ? 'active' : ''}`} onClick={() => setCurrentView("cruscotto")}><Icona nome="cruscotto" />Dettaglio</button>
        )}
        {puoVedere(user, 'costiricavi', 'preventivi') && (
          <button className={`nav-btn ${currentView === 'preventivi' ? 'active' : ''}`} onClick={() => setCurrentView("preventivi")}><Icona nome="preventivatore" />Preventivi</button>
        )}
        {puoVedere(user, 'costiricavi', 'annullati') && (
          <button className={`nav-btn ${currentView === 'annullati' ? 'active' : ''}`} onClick={() => setCurrentView("annullati")}><Icona nome="annulla" />Sfumati</button>
        )}
      </nav>

      {/* ===================== CRUSCOTTO ===================== */}
      {currentView === "cruscotto" && puoVedere(user, 'costiricavi', 'cruscotto') && (
        <div className="schermata-storico no-print">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ margin: 0 }}>Dettaglio partite <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>(valori senza IVA)</span></h2>
            <button onClick={esportaCruscotto} style={{ padding: '8px 16px', backgroundColor: '#10b981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>📊 Esporta Excel</button>
          </div>
          <p className="descrizione-pagina">
            Tutte le partite, in qualunque stato. Ogni importo è il consuntivo quando c'è, altrimenti il preventivo:
            {' '}<span className="importo-consuntivo">€0.00</span> consuntivato,
            {' '}<span className="importo-preventivo">€0.00</span> preventivo,
            {' '}<span className="importo-misto"><span className="importo-segno">◐</span>€0.00</span> in parte consuntivato.
            Il ricavo è consuntivato quando è fatturato per intero; costi di operatori, fornitori e campi quando il loro periodo è chiuso.
            Apri una riga per vedere preventivo e consuntivo voce per voce. Le annullate compaiono solo se all'annullamento si sono segnati costi (campo, rinfresco, operatori): non hanno ricavo, ma quei costi contano.
          </p>

          <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
            <div className="filtro-group" style={{ flex: '2 1 320px' }}>
              <label>Periodo dell'evento:</label>
              <div><FiltroPeriodo periodo={periodoCr} onChange={setPeriodoCr} conTutto /></div>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 200px' }}>
              <label>Cerca:</label>
              <input type="text" placeholder="Nominativo o codice" value={crNome} onChange={(e) => setCrNome(e.target.value)} />
            </div>
            <div className="filtro-group" style={{ flex: '1 1 150px' }}>
              <label>Stato:</label>
              <select value={crStato} onChange={(e) => setCrStato(e.target.value)}>
                <option value="">Tutti</option>
                {OPZIONI_STATO_PREN.map(o => <option key={o.valore} value={o.valore}>{o.etichetta}</option>)}
              </select>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 180px' }}>
              <label>Consuntivo:</label>
              <select value={crConsuntivo} onChange={(e) => setCrConsuntivo(e.target.value)}>
                <option value="">Tutte</option>
                <option value="cons">Consuntivate</option>
                <option value="misto">In parte consuntivate</option>
                <option value="prev">Solo preventivo</option>
              </select>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 160px' }}>
              <label>Bubbler:</label>
              <select value={crOperatore} onChange={(e) => setCrOperatore(e.target.value)}>
                <option value="">Tutti</option>
                {operatoriDisponibili.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </select>
            </div>
          </div>

          <div className="admin-table-box-full" style={{ marginTop: '20px', overflowX: 'auto' }}>
            <table className="storico-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem', background: '#fff' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  {COLONNE_CRUSCOTTO.map(c => {
                    const { style: stileOrdinabile, ...propsOrdinabile } = ordinamentoCruscotto.propsTestata(c.chiave);
                    return (
                      <th key={c.chiave} {...propsOrdinabile} style={{ padding: '8px 10px', fontSize: '0.78rem', color: '#64748b', textAlign: c.destra ? 'right' : 'left', ...stileOrdinabile }}>
                        {c.label}{ordinamentoCruscotto.frecciaOrdinamento(c.chiave)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {righeCruscotto.length === 0
                  ? <tr><td colSpan={COLONNE_CRUSCOTTO.length} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>Nessuna partita.</td></tr>
                  : pagineCruscotto.fetta(ordinamentoCruscotto.ordina(righeCruscotto)).map(p => {
                    const a = analisiPartite[p.id];
                    const espansa = crEspansa === p.id;
                    const esclusa = fuoriDaiTotali(p);
                    return (
                      <Fragment key={p.id}>
                        <tr
                          onClick={() => setCrEspansa(prev => prev === p.id ? null : p.id)}
                          title={esclusa ? 'Esclusa dai totali' : undefined}
                          style={{ cursor: 'pointer', background: espansa ? '#f8fafc' : undefined, borderBottom: espansa ? 'none' : '1px solid #eee', borderLeft: `3px solid ${coloreStatoPren(p.stato)}`, opacity: esclusa ? 0.6 : 1 }}
                        >
                          <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                            <span className="riga-espandibile-chevron" style={{ transform: espansa ? 'rotate(90deg)' : 'none' }}>›</span>
                            {formattaDataGGMMAAAA(p.data) || '—'}
                          </td>
                          <td style={{ padding: '8px 10px' }}><span className={`badge-stato badge-mini ${classeBadgeStatoDi(p)}`}>{etichettaStatoPrenDi(p)}</span></td>
                          <td style={{ padding: '8px 10px', fontSize: '0.82rem', color: '#64748b', whiteSpace: 'nowrap' }}>{p.id}</td>
                          <td style={{ padding: '8px 10px' }}><strong>{p.nominativo}</strong></td>
                          <td style={{ padding: '8px 10px', fontSize: '0.82rem', color: '#555' }}>{etichettaDi(p)}</td>
                          <td style={{ padding: '8px 10px', fontSize: '0.82rem', color: '#555' }}>{p.campoNome || [p.locationCitta, p.locationProvincia].filter(Boolean).join(' ') || '—'}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>{cellaImportoCr(a.ricavoEff, a.statoRicavo, '#1e293b')}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {a.statoCosto === 'vuoto' ? <span style={{ color: '#94a3b8' }}>—</span> : importoCr(a.costoEff, a.statoCosto, '#c62828')}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>{cellaImportoCr(a.margineEff, a.statoMargine, a.margineEff >= 0 ? '#2e7d32' : '#c62828')}</td>
                        </tr>
                        {espansa && dettaglioCruscotto(p, a)}
                      </Fragment>
                    );
                  })}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: '2px solid #ddd', background: '#f8fafc', fontWeight: 'bold' }}>
                  <td style={{ padding: '10px' }} colSpan={6}>
                    TOTALE ({totaliCruscotto.n})
                    {totaliCruscotto.n < righeCruscotto.length && <span style={{ fontWeight: 'normal', fontSize: '0.78rem', color: '#64748b' }}> · escluse {righeCruscotto.length - totaliCruscotto.n} senza movimenti</span>}
                  </td>
                  <td style={{ padding: '10px', textAlign: 'right' }}>€{totaliCruscotto.ricavo.toFixed(2)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: '#c62828' }}>€{totaliCruscotto.costo.toFixed(2)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: totaliCruscotto.margine >= 0 ? '#2e7d32' : '#c62828' }}>€{totaliCruscotto.margine.toFixed(2)}</td>
                </tr>
              </tfoot>
            </table>
            <Paginazione {...pagineCruscotto} />
          </div>
        </div>
      )}

      {/* ===================== ANDAMENTO ===================== */}
      {currentView === "andamento" && puoVedere(user, 'costiricavi', 'andamento') && (
        <div className="schermata-storico no-print">
          <h2 style={{ margin: '0 0 15px 0' }}>Andamento <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>(valori senza IVA)</span></h2>

          <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
            <div className="filtro-group" style={{ flex: '2 1 320px' }}>
              <label>Periodo:</label>
              <div><FiltroPeriodo periodo={periodoAnd} onChange={setPeriodoAnd} conTutto /></div>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 180px' }}>
              <label>Centro di costo:</label>
              <select value={centroCostoSel} onChange={(e) => setCentroCostoSel(e.target.value)}>
                <option value="">Tutti</option>
                {centriCostoDisponibili.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 180px' }}>
              <label>Centro di ricavo:</label>
              <select value={centroRicavoSel} onChange={(e) => setCentroRicavoSel(e.target.value)}>
                <option value="">Tutti</option>
                {centriRicavoDisponibili.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px 8px' }}>
            <h3 style={{ margin: '0 0 2px 14px', fontSize: '1rem' }}>Ricavo {annoSel ? `per mese (${annoSel})` : 'per anno'}</h3>
            {/* Una colonna sola: costo sotto, margine sopra, e la loro altezza insieme e' il ricavo.
                Un mese in perdita esce sotto lo zero, che e' il modo piu' onesto di dirlo. */}
            <p style={{ margin: '0 0 10px 14px', fontSize: '0.78rem', color: INK_MUTED }}>
              Ogni colonna è il ricavo del periodo, diviso in costo e margine. Sotto lo zero il costo ha superato il ricavo.
              {' '}In cima, in arancio, il ricavo delle partite ancora da confermare: è un'ipotesi, e non porta con sé il suo costo.
              {' '}L'asse sale a scatti di {PASSO_ASSE / 1000} mila fino a {TETTO_ASSE / 1000}, uguale con qualunque filtro, così due periodi si confrontano a occhio.
            </p>
            <ResponsiveContainer width="100%" height={340}>
              <BarChart data={datiBarre} margin={{ top: 10, right: 20, left: 0, bottom: 0 }} barCategoryGap="20%">
                <CartesianGrid vertical={false} stroke={STROKE_GRIGLIA} />
                <XAxis dataKey="periodo" stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 12 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} />
                <YAxis stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 12 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} domain={asseRicavo.dominio} ticks={asseRicavo.ticks} tickFormatter={etichettaAsse} />
                <Tooltip content={<TooltipPila />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                <Legend wrapperStyle={{ fontSize: '0.85rem' }} />
                <ReferenceLine y={0} stroke={STROKE_ASSE} />
                <Bar dataKey="costo" name="Costo" stackId="conto" fill={COLORE_COSTO} maxBarSize={36} />
                <Bar dataKey="margine" name="Margine" stackId="conto" fill={COLORE_MARGINE} radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="forse" name="Forse (ricavo)" stackId="conto" fill={COLORE_FORSE} stroke={BORDO_FORSE} strokeWidth={1} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {tortaModulabile()}
        </div>
      )}
      {/* ===================== PER GIOCO ===================== */}
      {currentView === "pergioco" && puoVedere(user, 'costiricavi', 'pergioco') && (
        <div className="schermata-storico no-print">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ margin: 0 }}>Per gioco <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>(valori senza IVA, per data dell'evento)</span></h2>
            <button onClick={esportaPerGioco} style={{ padding: '8px 16px', backgroundColor: '#10b981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>📊 Esporta Excel</button>
          </div>
          {partiteTotali > 0 && (
            <p style={{ margin: '0 0 10px', fontSize: '0.95rem', color: '#334155' }}>
              {/* Il titolo dice il periodo solo quando e' un anno intero: su un mese o una settimana
                  l'anno da solo direbbe una cosa falsa, e il periodo scelto si legge nel filtro. */}
              Partite {meseSel || settimanaAnd ? 'nel periodo' : (annoSel || 'di tutto lo storico')}: <strong>{partiteTotali}</strong>, di cui <strong>{noleggiTotali}</strong> {noleggiTotali === 1 ? 'noleggio' : 'noleggi'} e <strong>{buffetTotali}</strong> con buffet.
            </p>
          )}
          <p className="descrizione-pagina">
            Ogni prenotazione è aperta nei giochi che contiene. Una partita con più giochi compare in più gruppi ma resta una partita sola,
            quindi le partite dei gruppi possono sommare più del totale. Campo e rinfresco sono attribuiti al gioco della prenotazione.
            Le righe che non sono giochi — un pernotto, una personalizzazione — stanno in "{SERVIZI_ACCESSORI}": "Non assegnato" resta
            per le partite a cui manca davvero il gioco, e quelle vanno sistemate. Noleggi e buffet si contano a partite, non a righe, e
            non si escludono fra loro: un noleggio col rinfresco sta in entrambe le colonne, che quindi non sommano alle partite.
          </p>

          <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
            <div className="filtro-group" style={{ flex: '2 1 320px' }}>
              <label>Periodo:</label>
              <div><FiltroPeriodo periodo={periodoAnd} onChange={setPeriodoAnd} conTutto /></div>
            </div>
            <div className="filtro-group" style={{ flex: '1 1 200px' }}>
              <label>Raggruppa per:</label>
              <select value={raggruppaPer} onChange={(e) => setRaggruppaPer(e.target.value)}>
                {Object.entries(ETICHETTE_RAGGRUPPAMENTO).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </div>
          </div>

          <div className="admin-table-box-full" style={{ marginTop: '20px', overflowX: 'auto' }}>
            <table className="storico-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem', background: '#fff' }}>
              <thead>
                <tr style={{ background: '#f5f5f5', borderBottom: '2px solid #ddd' }}>
                  <th style={{ padding: '10px' }}>{ETICHETTE_RAGGRUPPAMENTO[raggruppaPer]}</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Partite</th>
                  <th style={{ padding: '10px', textAlign: 'right' }} title="Partite senza un nostro campo: il gioco parte e il cliente ci gioca dove vuole">di cui noleggi</th>
                  <th style={{ padding: '10px', textAlign: 'right' }} title="Partite con un rinfresco scelto, anche quando è compreso nel pacchetto">di cui buffet</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Ricavo</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Costo prev.</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Costo cons.</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Margine prev.</th>
                  <th style={{ padding: '10px', textAlign: 'right' }}>Margine cons.</th>
                </tr>
              </thead>
              <tbody>
                {gruppiPerGioco.length === 0
                  ? <tr><td colSpan="9" style={{ textAlign: 'center', padding: '20px', color: '#666' }}>Nessuna partita nel periodo selezionato.</td></tr>
                  : gruppiPerGioco.map(v => (
                    <tr key={v.nome} style={{ borderBottom: '1px solid #eee' }}>
                      <td style={{ padding: '10px' }}>{v.nome}</td>
                      <td style={{ padding: '10px', textAlign: 'right' }}>{v.partite}</td>
                      <td style={{ padding: '10px', textAlign: 'right', color: INK_MUTED }}>{v.noleggi || '—'}</td>
                      <td style={{ padding: '10px', textAlign: 'right', color: INK_MUTED }}>{v.buffet || '—'}</td>
                      <td style={{ padding: '10px', textAlign: 'right' }}>{formattaEuro(v.ricavo)}</td>
                      <td style={{ padding: '10px', textAlign: 'right', color: '#c62828' }}>{formattaEuro(v.costoPrev)}</td>
                      <td style={{ padding: '10px', textAlign: 'right', color: '#c62828' }}>{formattaEuro(v.costoCons)}</td>
                      <td style={{ padding: '10px', textAlign: 'right', fontWeight: 'bold', color: v.marginePrev >= 0 ? '#2e7d32' : '#c62828' }}>{formattaEuro(v.marginePrev)}</td>
                      <td style={{ padding: '10px', textAlign: 'right', fontWeight: 'bold', color: v.margineCons >= 0 ? '#2e7d32' : '#c62828' }}>{formattaEuro(v.margineCons)}</td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: '2px solid #ddd', background: '#f8fafc', fontWeight: 'bold' }}>
                  <td style={{ padding: '10px' }}>TOTALE</td>
                  <td style={{ padding: '10px', textAlign: 'right' }}>{partiteTotali}</td>
                  <td style={{ padding: '10px', textAlign: 'right' }}>{noleggiTotali}</td>
                  <td style={{ padding: '10px', textAlign: 'right' }}>{buffetTotali}</td>
                  <td style={{ padding: '10px', textAlign: 'right' }}>{formattaEuro(totaliPerGioco.ricavo)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: '#c62828' }}>{formattaEuro(totaliPerGioco.costoPrev)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: '#c62828' }}>{formattaEuro(totaliPerGioco.costoCons)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: totaliPerGioco.marginePrev >= 0 ? '#2e7d32' : '#c62828' }}>{formattaEuro(totaliPerGioco.marginePrev)}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: totaliPerGioco.margineCons >= 0 ? '#2e7d32' : '#c62828' }}>{formattaEuro(totaliPerGioco.margineCons)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {gruppiPerGioco.length > 0 && (
            <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px 8px' }}>
              <h3 style={{ margin: '0 0 2px 14px', fontSize: '1rem' }}>Ricavo per {ETICHETTE_RAGGRUPPAMENTO[raggruppaPer].toLowerCase()}</h3>
              <p style={{ margin: '0 0 10px 14px', fontSize: '0.78rem', color: INK_MUTED }}>
                Ogni colonna è il ricavo del gruppo, diviso in costo e margine preventivi. Sotto lo zero il costo ha superato il ricavo.
              </p>
              <ResponsiveContainer width="100%" height={340}>
                <BarChart data={gruppiPerGioco.slice(0, 12)} margin={{ top: 10, right: 20, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid vertical={false} stroke={STROKE_GRIGLIA} />
                  <XAxis dataKey="nome" stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 11 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} interval={0} />
                  <YAxis stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 12 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} tickFormatter={(v) => '€' + v} />
                  <Tooltip content={<TooltipPila campi={{ costo: 'costoPrev', margine: 'marginePrev' }} />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                  <Legend wrapperStyle={{ fontSize: '0.85rem' }} />
                  <ReferenceLine y={0} stroke={STROKE_ASSE} />
                  <Bar dataKey="costoPrev" name="Costo preventivo" stackId="conto" fill={COLORE_COSTO} maxBarSize={36} />
                  <Bar dataKey="marginePrev" name="Margine preventivo" stackId="conto" fill={COLORE_MARGINE} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* ===================== PREVENTIVI ===================== */}
      {currentView === "preventivi" && puoVedere(user, 'costiricavi', 'preventivi') && (() => {
        const t = statPreventivi.totali;
        const riquadro = (titolo, valore, sotto, colore) => (
          <div className="admin-table-box-full" style={{ flex: '1 1 180px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{titolo}</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: colore || '#0f172a' }}>{valore}</div>
            <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{sotto}</div>
          </div>
        );
        const tabellaGruppi = (righe, intestazione, vuoto) => (
          <div className="admin-table-box-full" style={{ flex: '1 1 420px', minWidth: 0, overflowX: 'auto' }}>
            <table className="storico-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem', background: '#fff' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  {[intestazione, 'Preventivi', 'Vinti', 'Persi', 'Conversione', 'Valore vinto'].map((c, i) => (
                    <th key={c} style={{ padding: '8px 10px', fontSize: '0.78rem', color: '#64748b', textAlign: i === 0 ? 'left' : 'right' }}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {righe.length === 0
                  ? <tr><td colSpan={6} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>{vuoto}</td></tr>
                  : righe.map(r => (
                    <tr key={r.nome} style={{ borderBottom: '1px solid #eee' }}>
                      <td style={{ padding: '8px 10px' }}>{r.nome}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right' }}>{r.emessi}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#15803d' }}>{r.vinto}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#b91c1c' }}>{r.perso}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600 }}>{percentuale(r.conversione)}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right' }}>{formattaEuro(r.valoreVinto)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        );
        return (
          <div className="schermata-storico no-print">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <h2 style={{ margin: 0 }}>Preventivi <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>(importi di vendita, per data di {riferimentoPrev})</span></h2>
              <button onClick={esportaPreventivi} style={{ padding: '8px 16px', backgroundColor: '#10b981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>📊 Esporta Excel</button>
            </div>
            <p className="descrizione-pagina">
              Quanto si offre e quanto si porta a casa. Un preventivo è <strong>vinto</strong> quando il cliente lo conferma (o è già diventato una
              prenotazione), <strong>perso</strong> quando viene annullato o scade senza risposta oltre i {GIORNI_VALIDITA_PREVENTIVO} giorni di validità,
              <strong> aperto</strong> finché quella validità dura. La conversione si calcola solo su quelli con una risposta, vinti su vinti più persi:
              gli aperti non sono ancora né l'uno né l'altro. Fuori dal conto restano gli annullati come richiesta non valida o passati a un'altra nostra formula.
            </p>

            <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
              <div className="filtro-group" style={{ flex: '2 1 320px' }}>
                <label>Periodo:</label>
                <div><FiltroPeriodo periodo={periodoPrevC} onChange={setPeriodoPrevC} conTutto /></div>
              </div>
              <div className="filtro-group" style={{ flex: '1 1 150px' }}>
                <label>Filtra per data di:</label>
                <select value={riferimentoPrev} onChange={(e) => setRiferimentoPrev(e.target.value)}>
                  <option value="emissione">Emissione</option>
                  <option value="evento">Evento</option>
                </select>
              </div>
              <div className="filtro-group" style={{ flex: '0 1 auto', justifyContent: 'flex-end' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title="Le offerte con più soluzioni alternative: una sola può diventare una partita">
                  <input type="checkbox" checked={senzaOpzioni} onChange={(e) => setSenzaOpzioni(e.target.checked)} />
                  Rimuovi preventivi con opzioni
                </label>
              </div>
              <div className="filtro-group" style={{ flex: '0 1 auto', justifyContent: 'flex-end' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title={`Toglie i preventivi emessi prima del ${ETICHETTA_INIZIO_GESTIONALE}, quando l'app non era ancora il gestionale: sono stati chiusi tutti a posteriori, senza essere seguiti`}>
                  <input type="checkbox" checked={soloGestionale} onChange={(e) => setSoloGestionale(e.target.checked)} />
                  Solo emessi dal {ETICHETTA_INIZIO_GESTIONALE}
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '20px' }}>
              {riquadro('Preventivi emessi', t.emessi.n, `${formattaEuro(t.emessi.valore)} offerti`)}
              {riquadro('Conversione', percentuale(t.conversione), `${t.vinto.n} vinti, ${t.perso.n} persi, ${t.aperto.n} aperti`, '#15803d')}
              {riquadro('Valore vinto', formattaEuro(t.vinto.valore), `${formattaEuro(t.perso.valore)} persi`, '#15803d')}
              {riquadro('Preventivo medio', formattaEuro(t.medio), `${formattaEuro(t.medioVinto)} sui vinti`)}
              {riquadro('Margine preventivato', formattaEuro(t.margine), t.marginePerc == null ? 'sul totale offerto' : `${t.marginePerc.toFixed(0)}% del valore offerto`)}
            </div>

            <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px 8px' }}>
              <h3 style={{ margin: '0 0 2px 14px', fontSize: '1rem' }}>Valore offerto {annoPrevSel ? `per mese (${annoPrevSel})` : 'per anno'}{mesePrevSel ? `, filtrato su ${MESI[parseInt(mesePrevSel, 10) - 1]}` : ''}</h3>
              <p style={{ margin: '0 0 10px 14px', fontSize: '0.78rem', color: INK_MUTED }}>
                Ogni colonna è il valore dei preventivi emessi nel periodo, diviso per esito.
              </p>
              <ResponsiveContainer width="100%" height={320}>
                <BarChart data={statPreventivi.periodi} margin={{ top: 10, right: 20, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid vertical={false} stroke={STROKE_GRIGLIA} />
                  <XAxis dataKey="periodo" stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 12 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} />
                  <YAxis stroke={STROKE_ASSE} tick={{ fill: INK_MUTED, fontSize: 12 }} axisLine={{ stroke: STROKE_ASSE }} tickLine={false} tickFormatter={(v) => `€${v}`} />
                  <Tooltip formatter={(value) => formattaEuro(value)} contentStyle={{ fontSize: '0.85rem' }} />
                  <Legend wrapperStyle={{ fontSize: '0.85rem' }} />
                  <Bar dataKey="valoreVinto" name="Vinto" stackId="esito" fill={COLORE_MARGINE} maxBarSize={36} />
                  <Bar dataKey="valorePerso" name="Perso" stackId="esito" fill={COLORE_COSTO} maxBarSize={36} />
                  <Bar dataKey="valoreAperto" name="Aperto" stackId="esito" fill={COLORE_ALTRO} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="admin-table-box-full" style={{ marginTop: '20px', overflowX: 'auto' }}>
              <table className="storico-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem', background: '#fff' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                    {['Periodo', 'Emessi', 'Vinti', 'Persi', 'Aperti', 'Conversione', 'Valore offerto', 'Valore vinto'].map((c, i) => (
                      <th key={c} style={{ padding: '8px 10px', fontSize: '0.78rem', color: '#64748b', textAlign: i === 0 ? 'left' : 'right' }}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {statPreventivi.periodi.filter(r => r.emessi > 0).length === 0
                    ? <tr><td colSpan={8} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>Nessun preventivo nel periodo.</td></tr>
                    : statPreventivi.periodi.filter(r => r.emessi > 0).map(r => (
                      <tr key={r.periodo} style={{ borderBottom: '1px solid #eee' }}>
                        <td style={{ padding: '8px 10px' }}>{r.periodo}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right' }}>{r.emessi}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#15803d' }}>{r.vinto}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#b91c1c' }}>{r.perso}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#64748b' }}>{r.aperto}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600 }}>{percentuale(r.conversione)}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right' }}>{formattaEuro(r.valore)}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#15803d' }}>{formattaEuro(r.valoreVinto)}</td>
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid #ddd', background: '#f8fafc', fontWeight: 'bold' }}>
                    <td style={{ padding: '10px' }}>TOTALE</td>
                    <td style={{ padding: '10px', textAlign: 'right' }}>{t.emessi.n}</td>
                    <td style={{ padding: '10px', textAlign: 'right', color: '#15803d' }}>{t.vinto.n}</td>
                    <td style={{ padding: '10px', textAlign: 'right', color: '#b91c1c' }}>{t.perso.n}</td>
                    <td style={{ padding: '10px', textAlign: 'right', color: '#64748b' }}>{t.aperto.n}</td>
                    <td style={{ padding: '10px', textAlign: 'right' }}>{percentuale(t.conversione)}</td>
                    <td style={{ padding: '10px', textAlign: 'right' }}>{formattaEuro(t.emessi.valore)}</td>
                    <td style={{ padding: '10px', textAlign: 'right', color: '#15803d' }}>{formattaEuro(t.vinto.valore)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <p className="descrizione-pagina" style={{ marginTop: '20px' }}>
              Un preventivo conta una volta per ogni gioco e per ogni sede che contiene: a essere vinta o persa è l'offerta intera, non la singola riga,
              quindi le righe qui sotto possono sommare più dei preventivi emessi. I preventivi più vecchi non dicono da quale sede parte il gioco e
              finiscono in "Sede non indicata"; "Senza sede di partenza" sono invece gli extra, che da nessun magazzino partono.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px' }}>
              {tabellaGruppi(statPreventivi.giochi, 'Gioco', 'Nessun gioco nei preventivi del periodo.')}
              {tabellaGruppi(statPreventivi.sedi, 'Sede di partenza', 'Nessuna sede nei preventivi del periodo.')}
            </div>

            <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px' }}>
              <h3 style={{ margin: '0 0 10px 0', fontSize: '1rem' }}>Perché si perdono</h3>
              <p style={{ margin: '0 0 12px 0', fontSize: '0.82rem', color: '#64748b' }}>
                {statPreventivi.annullati} annullati, divisi per categoria; {statPreventivi.scadutiSenzaRisposta} scaduti senza risposta del cliente, ancora da annullare.
              </p>
              {statPreventivi.motivi.length === 0
                ? <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: 0 }}>Nessun preventivo annullato nel periodo.</p>
                : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {statPreventivi.motivi.map(m => (
                      <div key={m.nome} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.85rem' }}>
                        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.nome}>{m.nome}</div>
                        <div style={{ width: `${Math.max((m.n / statPreventivi.motivi[0].n) * 140, 8)}px`, height: '10px', borderRadius: '5px', background: COLORE_COSTO }} />
                        <strong style={{ width: '28px', textAlign: 'right' }}>{m.n}</strong>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          </div>
        );
      })()}

      {/* ===================== ANNULLATI ===================== */}
      {currentView === "annullati" && puoVedere(user, 'costiricavi', 'annullati') && (() => {
        const s = statAnnullati;
        const riquadro = (titolo, valore, sotto, colore) => (
          <div className="admin-table-box-full" style={{ flex: '1 1 180px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{titolo}</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: colore || '#0f172a' }}>{valore}</div>
            <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{sotto}</div>
          </div>
        );
        const cambiaVista = (v) => { setVistaAnnullati(v); setMotivoAnn(null); };
        const sottoschede = [{ id: 'pren_annullate', label: 'Prenotazioni', icona: 'prenotazioni' }, { id: 'prev_annullati', label: 'Preventivi', icona: 'preventivatore' }, { id: 'prev_analisi', label: 'Dove vinciamo', icona: 'analisi' }].filter(v => vediAnnullati(v.id));
        const massimo = Math.max(1, ...s.motivi.map(m => m.n));
        // La barra: 160 pixel su desktop, dove la colonna e' fissa. Su telefono la colonna si
        // allarga con lo schermo, quindi la barra si misura in percentuale di quello che c'e'.
        const largaBarra = (n) => (schermoStretto ? `${(n / massimo) * 100}%` : `${(n / massimo) * 160}px`);
        const sceltoNome = s.motivi.find(m => m.chiave === motivoAnn)?.nome;
        const cella = { padding: '8px 10px', verticalAlign: 'top' };
        const motivoInCella = (p) => (
          <>
            <strong style={{ color: categoriaAnnullamentoDi(p) ? '#334155' : '#a16207' }}>{etichettaCategoriaAnnullamento(p)}</strong>
            {p.motivoAnnullamento && <div style={{ color: '#64748b', fontStyle: 'italic', fontSize: '0.8rem' }}>{p.motivoAnnullamento}</div>}
          </>
        );
        const intestazioni = annullatiPren
          ? ['Data', 'Codice', 'Nominativo', 'Partita', 'Stato', 'Motivo', 'Costi da sostenere', 'Ricavo']
          : ['Emissione', 'Codice', 'Evento', 'Referente', 'Destinazione', 'Distanza', 'Motivo', 'Valore'];
        return (
          <div className="schermata-storico no-print">
            <nav className="modulo-subnav subnav-segmented" style={{ margin: '0 0 14px' }}>
              {sottoschede.map(v => (
                <button key={v.id} className={`nav-btn ${vistaAnnullati === v.id ? 'active' : ''}`} onClick={() => cambiaVista(v.id)}><Icona nome={v.icona} />{v.label}</button>
              ))}
            </nav>
            {sottoschede.length === 0 ? <p className="descrizione-pagina">Nessuna sottoscheda abilitata per il tuo ruolo.</p> : vistaAnnullati === 'prev_analisi' ? (
              // Stessi filtri della vista Preventivi (periodo, vicini, opzioni): passando da una
              // all'altra si guarda lo stesso insieme da due lati, il perche' si perde e dove si vince.
              <AnalisiPreventivi
                preventivi={preventivi} esitoDi={esitoDi} kmDi={kmDi} sogliaKm={SOGLIA_VICINI_KM} schermoStretto={schermoStretto}
                periodo={periodoAnn} onPeriodo={setPeriodoAnn}
                soloVicini={soloVicini} onSoloVicini={setSoloVicini}
                senzaOpzioni={senzaOpzioniAnn} onSenzaOpzioni={setSenzaOpzioniAnn}
                soloGestionale={soloGestionaleAnn} onSoloGestionale={setSoloGestionaleAnn}
              />
            ) : (<>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <h2 style={{ margin: 0 }}>
                  {annullatiPren
                    ? (statoAnn === 'annullate' ? 'Partite annullate' : statoAnn === 'tutte' ? 'Partite sfumate e annullate' : 'Partite sfumate')
                    : 'Preventivi sfumati'}
                  {' '}<span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>({annullatiPren ? 'per data della partita, ricavi senza IVA' : 'per data di emissione, importi di vendita'})</span>
                </h2>
                <button onClick={esportaAnnullati} style={{ padding: '8px 16px', backgroundColor: '#10b981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>📊 Esporta Excel</button>
              </div>
              <p className="descrizione-pagina">
                {annullatiPren
                  ? <>Una richiesta che non è mai diventata una prenotazione — nessun euro incassato, nessuna partita giocata — è <strong>sfumata</strong>: è di queste che parla la scheda, e la domanda è perché non si è chiuso. Quando invece un acconto era entrato la prenotazione c'era davvero, e annullarla è un'altra storia: quei soldi <strong>diventano un voucher</strong>, oppure, fuori dai termini, <strong>restano a noi</strong> e si fatturano. Quelle si leggono nella vista «Annullate dopo l'incasso». Il perché è la categoria scelta annullando; la nota scritta a mano è nell'elenco in fondo.</>
                  : <>Le offerte che non sono diventate niente, con la categoria scelta chiudendole. Un preventivo non si annulla — non c'era niente da annullare, era una proposta — o si vince o <strong>sfuma</strong>. Quelli scaduti senza risposta non sono qui finché qualcuno non li chiude.</>}
                {' '}Le richieste non valide restano fuori dalle percentuali; con quelle passate a un'altra nostra formula, anche dal valore perso. Clicca una categoria per vedere solo le sue righe.
              </p>
              {/* Le annullate dopo l'incasso non stanno in questi numeri, ma non devono nemmeno
                  sparire: una riga lo dice e porta dall'altra parte con un clic. */}
              {annullatiPren && statoAnn === '' && s.dopoIncasso.length > 0 && (
                <p style={{ margin: '-6px 0 14px', fontSize: '0.82rem', color: '#64748b' }}>
                  Fra i perché qui sotto non ci sono: <strong>{s.dopoIncasso.length}</strong> {s.dopoIncasso.length === 1 ? 'partita era prenotata davvero ed è stata annullata' : 'partite erano prenotate davvero e sono state annullate'} dopo l'incasso
                  {s.trasformate.length > 0 && <> — {s.trasformate.length} {s.trasformate.length === 1 ? 'diventata voucher' : 'diventate voucher'} ({formattaEuro(s.parcheggiato)})</>}
                  {s.conPenale.length > 0 && <> — {s.conPenale.length} fuori termine ({formattaEuro(s.trattenuto)} trattenuti)</>}.
                  {' '}<button type="button" onClick={() => { setStatoAnn('annullate'); setMotivoAnn(null); }} style={{ background: 'none', border: 'none', padding: 0, color: '#0288d1', cursor: 'pointer', fontSize: '0.82rem', textDecoration: 'underline' }}>Guardale</button>
                </p>
              )}

              <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
                <div className="filtro-group" style={{ flex: '2 1 320px' }}>
                  <label>Periodo:</label>
                  <div><FiltroPeriodo periodo={periodoAnn} onChange={(p) => { setPeriodoAnn(p); setMotivoAnn(null); }} conTutto /></div>
                </div>
                {!annullatiPren && (
                  <div className="filtro-group" style={{ flex: '0 1 auto' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title={`Tiene solo i preventivi con destinazione entro ${SOGLIA_VICINI_KM} km di sola andata; quelli senza distanza calcolata restano fuori`}>
                      <input type="checkbox" checked={soloVicini} onChange={(e) => { setSoloVicini(e.target.checked); setMotivoAnn(null); }} />
                      Entro i {SOGLIA_VICINI_KM} km
                    </label>
                  </div>
                )}
                {!annullatiPren && (
                  <div className="filtro-group" style={{ flex: '0 1 auto' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title="Le offerte con più soluzioni alternative: sfumano tutte insieme, e contarle una per una gonfia il perso">
                      <input type="checkbox" checked={senzaOpzioniAnn} onChange={(e) => { setSenzaOpzioniAnn(e.target.checked); setMotivoAnn(null); }} />
                      Rimuovi preventivi con opzioni
                    </label>
                  </div>
                )}
                {!annullatiPren && (
                  <div className="filtro-group" style={{ flex: '0 1 auto' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title={`Toglie i preventivi emessi prima del ${ETICHETTA_INIZIO_GESTIONALE}, quando l'app non era ancora il gestionale: sono stati chiusi tutti a posteriori, senza essere seguiti`}>
                      <input type="checkbox" checked={soloGestionaleAnn} onChange={(e) => { setSoloGestionaleAnn(e.target.checked); setMotivoAnn(null); }} />
                      Solo emessi dal {ETICHETTA_INIZIO_GESTIONALE}
                    </label>
                  </div>
                )}
                {annullatiPren && (
                  <div className="filtro-group" style={{ flex: '1 1 200px' }}>
                    <label>Vista:</label>
                    <select value={statoAnn} onChange={(e) => { setStatoAnn(e.target.value); setMotivoAnn(null); }}>
                      <option value="">Sfumate (mai prenotate)</option>
                      <option value="annullate">Annullate dopo l'incasso</option>
                      <option value="tutte">Tutte e due</option>
                    </select>
                  </div>
                )}
              </div>

              {(() => {
                // Il quadro del periodo: quante ne sono entrate e come sono andate a finire, in
                // numero e in valore. La barra e' in proporzione al numero.
                const totN = s.quadro.reduce((t, v) => t + v.n, 0);
                const totValore = s.quadro.reduce((t, v) => t + v.valore, 0);
                return (
                  <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{annullatiPren ? 'Prenotazioni inserite' : 'Preventivi emessi'}</span>
                      <span style={{ fontSize: '1.5rem', fontWeight: 700, color: '#0f172a' }}>{totN}</span>
                      <span style={{ fontSize: '0.95rem', color: '#475569' }}>{formattaEuro(totValore)}</span>
                    </div>
                    <div style={{ display: 'flex', height: '12px', borderRadius: '6px', overflow: 'hidden', background: '#f1f5f9', margin: '10px 0 14px' }}>
                      {totN > 0 && s.quadro.filter(v => v.n > 0).map(v => (
                        <div key={v.id} title={`${v.etichetta}: ${v.n}`} style={{ width: `${(v.n / totN) * 100}%`, background: v.colore }} />
                      ))}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                      {s.quadro.map(v => (
                        <div key={v.id} style={{ flex: '1 1 170px', borderLeft: `4px solid ${v.colore}`, padding: '2px 0 2px 10px' }}>
                          <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{v.etichetta}</div>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
                            <span style={{ fontSize: '1.35rem', fontWeight: 700, color: '#0f172a' }}>{v.n}</span>
                            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>{percentuale(totN > 0 ? (v.n / totN) * 100 : null)}</span>
                          </div>
                          <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#334155' }}>{formattaEuro(v.valore)}</div>
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{v.sotto}</div>
                        </div>
                      ))}
                    </div>
                    {s.escluse.n > 0 && (
                      <div style={{ marginTop: '12px', fontSize: '0.78rem', color: '#64748b' }}>
                        <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', boxSizing: 'border-box', border: `1px solid ${COLORE_SFUMATE}`, background: TRATTEGGIO_FUORI_STATISTICHE, marginRight: '6px', verticalAlign: 'middle' }} />
                        Esclus{annullatiPren ? 'e' : 'i'} dal totale: {s.escluse.n} {s.escluse.n === 1 ? 'richiesta non valida' : 'richieste non valide'} ({formattaEuro(s.escluse.valore)}).
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Quello che serve solo quando c'e': i soldi delle annullate dopo l'incasso, i costi
                  rimasti, gli annullamenti ancora da classificare. */}
              {((annullatiPren && statoAnn !== '') || (annullatiPren && s.conCosti.length > 0) || s.daClassificare > 0) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '12px' }}>
                  {annullatiPren && statoAnn !== '' && riquadro('Diventate voucher', s.trasformate.length, `${formattaEuro(s.parcheggiato)} da riusare`, '#6d28d9')}
                  {annullatiPren && statoAnn !== '' && riquadro('Fuori termine', s.conPenale.length, `${formattaEuro(s.trattenuto)} trattenuti e da fatturare`, '#b45309')}
                  {annullatiPren && s.conCosti.length > 0 && riquadro('Con costi da sostenere', s.conCosti.length, 'annullate ma con campo, rinfresco o operatori da pagare')}
                  {s.daClassificare > 0 && riquadro('Da classificare', s.daClassificare, annullatiPren ? 'annullamenti senza categoria' : 'sfumati senza categoria', '#a16207')}
                </div>
              )}

              <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px' }}>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '1rem' }}>Perché</h3>
                {s.motivi.length === 0
                  ? <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: 0 }}>Niente di annullato nel periodo.</p>
                  : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {/* Su telefono la riga va a capo e le colonne non sono piu' incolonnate:
                          una testata che non sta sopra niente ingannerebbe. */}
                      {!schermoStretto && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.72rem', color: '#94a3b8', textTransform: 'uppercase', padding: '0 8px 4px' }}>
                          <div style={{ flex: 1 }}>Categoria</div>
                          <div style={{ width: '160px' }} />
                          <div style={{ width: '40px', textAlign: 'right' }}>Quanti</div>
                          <div style={{ width: '44px', textAlign: 'right' }}>%</div>
                          <div style={{ width: '100px', textAlign: 'right' }}>{annullatiPren ? 'Ricavo' : 'Valore'}</div>
                        </div>
                      )}
                      {s.motivi.map(m => {
                        const attivo = motivoAnn === m.chiave;
                        const fuoriStat = !!m.categoria?.fuoriStatistiche;
                        const nAnn = annullatiPren ? m.righe.filter(p => !trasformataInVoucher(p) && !annullataConPenale(p)).length : m.n;
                        // La percentuale si fa su quelle che contano: le non valide non hanno la loro.
                        const totaleMotivi = s.motivi.filter(x => !x.categoria?.fuoriStatistiche).reduce((t, x) => t + x.n, 0);
                        return (
                          <div key={m.chiave || '_'} onClick={() => setMotivoAnn(attivo ? null : m.chiave)}
                            style={{ display: 'flex', alignItems: 'center', flexWrap: schermoStretto ? 'wrap' : 'nowrap', gap: schermoStretto ? '3px 10px' : '10px', fontSize: '0.85rem', padding: '6px 8px', borderRadius: '6px', cursor: 'pointer', background: attivo ? '#f1f5f9' : 'transparent', outline: attivo ? '1px solid #cbd5e1' : 'none', ...(fuoriStat ? { borderTop: '1px dashed #cbd5e1', marginTop: '6px', paddingTop: '10px', color: '#64748b' } : {}) }}>
                            <div style={{ flex: schermoStretto ? '1 1 100%' : 1, minWidth: 0 }}>
                              <div style={{ color: m.chiave ? '#0f172a' : '#a16207', fontWeight: 600 }}>
                                {m.nome}
                                {m.categoria?.fuoriStatistiche && <span style={{ marginLeft: '6px', fontSize: '0.7rem', fontWeight: 'normal', color: '#64748b', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '0 5px' }}>fuori statistiche</span>}
                                {m.categoria?.nonPerso && <span style={{ marginLeft: '6px', fontSize: '0.7rem', fontWeight: 'normal', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: '4px', padding: '0 5px' }}>non perso</span>}
                              </div>
                              <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{m.descrizione}</div>
                            </div>
                            <div style={{ ...(schermoStretto ? { flex: '1 1 60px', minWidth: 0 } : { width: '160px' }), display: 'flex' }}>
                              {fuoriStat
                                ? <div style={{ width: largaBarra(m.n), height: '10px', borderRadius: '5px', boxSizing: 'border-box', border: `1px solid ${COLORE_SFUMATE}`, background: TRATTEGGIO_FUORI_STATISTICHE }} />
                                : (<>
                                  <div style={{ width: largaBarra(nAnn), height: '10px', background: COLORE_SFUMATE, borderRadius: nAnn === m.n ? '5px' : '5px 0 0 5px' }} />
                                  <div style={{ width: largaBarra(m.n - nAnn), height: '10px', background: COLORE_ANNULLATE_INCASSO, borderRadius: nAnn === 0 ? '5px' : '0 5px 5px 0' }} />
                                </>)}
                            </div>
                            <strong style={{ width: schermoStretto ? 'auto' : '40px', textAlign: 'right', whiteSpace: 'nowrap' }}>{m.n}</strong>
                            <span style={{ width: schermoStretto ? 'auto' : '44px', textAlign: 'right', color: '#64748b', whiteSpace: 'nowrap' }}>{fuoriStat ? '—' : percentuale((m.n / totaleMotivi) * 100)}</span>
                            <span style={{ width: schermoStretto ? 'auto' : '100px', textAlign: 'right', whiteSpace: 'nowrap' }}>{formattaEuro(m.valore)}</span>
                          </div>
                        );
                      })}
                      {((annullatiPren && statoAnn !== '' && s.dopoIncasso.length > 0) || s.motivi.some(m => m.categoria?.fuoriStatistiche)) && (
                        <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '0.75rem', color: '#64748b', padding: '8px 8px 0' }}>
                          <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', background: COLORE_SFUMATE, marginRight: '5px', verticalAlign: 'middle' }} />{annullatiPren ? 'Sfumate' : 'Sfumati'}</span>
                          {annullatiPren && statoAnn !== '' && s.dopoIncasso.length > 0 && <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', background: COLORE_ANNULLATE_INCASSO, marginRight: '5px', verticalAlign: 'middle' }} />Annullate dopo l'incasso</span>}
                          {s.motivi.some(m => m.categoria?.fuoriStatistiche) && <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', boxSizing: 'border-box', border: `1px solid ${COLORE_SFUMATE}`, background: TRATTEGGIO_FUORI_STATISTICHE, marginRight: '5px', verticalAlign: 'middle' }} />Fuori statistiche</span>}
                        </div>
                      )}
                    </div>
                  )}
              </div>

              <div className="admin-table-box-full" style={{ marginTop: '20px', overflowX: 'auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px 4px', flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Elenco ({s.righe.length})</h3>
                  {sceltoNome && (
                    <button type="button" className="btn-chiudi" style={{ float: 'none', padding: '4px 10px', fontSize: '0.78rem' }} onClick={() => setMotivoAnn(null)} title="Torna a tutti i motivi">
                      Solo «{sceltoNome}» ✕
                    </button>
                  )}
                </div>
                <table className="storico-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem', background: '#fff' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                      {intestazioni.map((c, i) => (
                        <th key={c} style={{ padding: '8px 10px', fontSize: '0.78rem', color: '#64748b', textAlign: i === intestazioni.length - 1 ? 'right' : 'left' }}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.righe.length === 0
                      ? <tr><td colSpan={intestazioni.length} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>Niente di annullato nel periodo.</td></tr>
                      : annullatiPren
                        ? pagineAnnullati.fetta(s.righe).map(p => (
                          <tr key={p.id} style={{ borderBottom: '1px solid #eee' }}>
                            <td style={{ ...cella, whiteSpace: 'nowrap' }}>{formattaDataGGMMAAAA(p.data)}</td>
                            <td style={cella}>{p.id}</td>
                            <td style={cella}><strong>{p.nominativo}</strong></td>
                            <td style={cella}>{etichettaDi(p)}</td>
                            <td style={cella}>
                              <span className={`badge-stato badge-mini ${classeBadgeStatoDi(p)}`}>{etichettaStatoPrenDi(p)}</span>
                              <div style={{ fontSize: '0.75rem', color: esitoAnnullata(p).colore, marginTop: '2px' }}>{esitoAnnullata(p).testo}</div>
                            </td>
                            <td style={cella}>{motivoInCella(p)}</td>
                            <td style={{ ...cella, color: '#64748b' }}>{[...costiAnnullamentoDi(p)].map(c => ETICHETTA_COSTO_ANNULLAMENTO[c] || c).join(', ') || '—'}</td>
                            <td style={{ ...cella, textAlign: 'right' }}>{formattaEuro(nettoRicavo(p))}</td>
                          </tr>
                        ))
                        : pagineAnnullati.fetta(s.righe).map(p => (
                          <tr key={p.codice} style={{ borderBottom: '1px solid #eee' }}>
                            <td style={{ ...cella, whiteSpace: 'nowrap' }}>{formattaDataGGMMAAAA(String(p.dataEmissione || '').slice(0, 10))}</td>
                            <td style={cella}>{p.codice}</td>
                            <td style={{ ...cella, whiteSpace: 'nowrap' }}>{estraiDateDaPeriodo(p.periodo).inizio ? formattaDataGGMMAAAA(estraiDateDaPeriodo(p.periodo).inizio) : '—'}</td>
                            <td style={cella}><strong>{p.nomeReferente || '—'}</strong></td>
                            <td style={cella}>{p.destinazione || '—'}</td>
                            <td style={{ ...cella, whiteSpace: 'nowrap', color: '#64748b' }} title={kmDi(p) == null ? 'Il preventivo non dice i km' : 'Km di sola andata'}>
                              {kmDi(p) == null ? '—' : `${Math.round(kmDi(p))} km`}
                            </td>
                            <td style={cella}>{motivoInCella(p)}</td>
                            <td style={{ ...cella, textAlign: 'right' }}>{formattaEuro(parseFloat(p.totaleVendita) || 0)}</td>
                          </tr>
                        ))}
                  </tbody>
                </table>
                <Paginazione {...pagineAnnullati} />
              </div>
            </>)}
          </div>
        );
      })()}
    </>
  );
}

export default Cruscotto
