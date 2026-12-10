import { MOLTIPLICATORE_TARGET, SIGLE_PROVINCE, STATO_PREN, incassoTrattenutoDi, trasformataInVoucher } from './costanti.js';

// Confronto "morbido" fra nomi di provincia: senza accenti, spazi, trattini e apostrofi, così
// "Forlì-Cesena", "forli cesena" e "FORLI-CESENA" finiscono tutti sulla stessa chiave.
const chiaveProvincia = (v) => (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const SIGLE_PER_CHIAVE = Object.fromEntries(Object.entries(SIGLE_PROVINCE).map(([nome, sigla]) => [chiaveProvincia(nome), sigla]));

const SIGLE_VALIDE = new Set(Object.values(SIGLE_PROVINCE));

// Provincia in sigla, come la vogliono fattura elettronica e gestionale: "Pavia" -> "PV".
// Quello che non si riconosce (province estere, refusi) torna indietro in maiuscolo così com'è,
// senza essere buttato via: meglio un dato strano visibile che un campo svuotato di nascosto.
// Una provincia va bene se è una delle 107 sigle italiane, oppure "EE" (clienti esteri). Il campo
// vuoto è ammesso: la provincia non serve per salvare una prenotazione, solo per completarla.
export const provinciaValida = (valore) => {
  const sigla = siglaProvincia(valore);
  return sigla === '' || sigla === 'EE' || SIGLE_VALIDE.has(sigla);
};

export const siglaProvincia = (valore) => {
  const testo = (valore || '').trim();
  if (!testo) return '';
  // "Provincia di Pavia" e "Città Metropolitana di Milano" arrivano così da alcune fonti.
  const chiave = chiaveProvincia(testo).replace(/^(provinciadi|cittametropolitanadi|liberoconsorziocomunaledi)/, '');
  if (SIGLE_PER_CHIAVE[chiave]) return SIGLE_PER_CHIAVE[chiave];
  if (/^[a-z]{2}$/.test(chiave)) return chiave.toUpperCase();
  return testo.toUpperCase();
};

// Formatta una data in formato italiano (gg/mm/aaaa)
export const formattaDataIT = (dataStr) => {
  if (!dataStr) return "N/D";
  const opzioni = { year: 'numeric', month: '2-digit', day: '2-digit' };
  return new Date(dataStr).toLocaleDateString('it-IT', opzioni);
};

// Calcola il numero di giorni di noleggio (inclusivo); minimo 1
export const calcolaGiorni = (dataInizio, dataFine) => {
  if (!dataInizio || !dataFine) return 1;
  const inizio = new Date(dataInizio);
  const fine = new Date(dataFine);
  const diffTime = fine - inizio;
  return diffTime < 0 ? 1 : Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
};

// "HH:MM" -> minuti dalla mezzanotte (null se vuoto o non valido).
// Sta qui perché la usano preventivatore, prenotazioni e compensi: un solo modo di leggere un orario,
// altrimenti due moduli possono contare ore diverse sulla stessa partita — e sui compensi sono soldi.
export const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
};

// Ore di servizio ricavate dagli orari giornalieri (gestisce l'attraversamento della mezzanotte).
// Restituisce null finché non sono stati indicati entrambi gli orari.
export const oreDaOrari = (oraInizio, oraFine) => {
  const a = toMinutes(oraInizio);
  const b = toMinutes(oraFine);
  if (a == null || b == null) return null;
  let diff = b - a;
  if (diff <= 0) diff += 24 * 60;
  return Math.round((diff / 60) * 100) / 100;
};

// Arrotondamento automatico alla decina superiore
export const arrotondaAllaDecina = (valore) => {
  return Math.ceil(valore / 10) * 10;
};

// Sedi "di proprietà" (flag BFM in anagrafica sedi): il prezzo indicato nell'anagrafica
// gonfiabili è già il prezzo di vendita, quindi non si applica il moltiplicatore target
// e il costo del gonfiabile resta a zero.
export const isPartenzaBFM = (partenza) => !!partenza?.bfm;

// Su una riga a prezzo concordato l'importo è stato pattuito con il fornitore, quindi è un costo
// a tutti gli effetti anche se la sede è di proprietà: si applica il moltiplicatore pieno.
export const moltiplicatoreTargetPer = (partenza, concordata = false) =>
  (!concordata && isPartenzaBFM(partenza)) ? 1 : MOLTIPLICATORE_TARGET;

// Costo vivo di una soluzione logistica: per le sedi di proprietà il prezzo del gonfiabile
// non è un costo (resta a zero), mentre la logistica concorre sempre.
export const costoVivoDi = (sol) => {
  if (!sol) return 0;
  // Il costo concordato a mano vale così com'è: comprende già trasporto e noleggio.
  if (sol.concordata) return sol.totaleOpzione || 0;
  return isPartenzaBFM(sol.partenza) ? (sol.costoKmTotale || 0) : (sol.totaleOpzione || 0);
};

// --- VALIDAZIONE CODICE FISCALE (con carattere di controllo) ---
const CF_DISPARI = { '0': 1, '1': 0, '2': 5, '3': 7, '4': 9, '5': 13, '6': 15, '7': 17, '8': 19, '9': 21, 'A': 1, 'B': 0, 'C': 5, 'D': 7, 'E': 9, 'F': 13, 'G': 15, 'H': 17, 'I': 19, 'J': 21, 'K': 2, 'L': 4, 'M': 18, 'N': 20, 'O': 11, 'P': 3, 'Q': 6, 'R': 8, 'S': 12, 'T': 14, 'U': 16, 'V': 10, 'W': 22, 'X': 25, 'Y': 24, 'Z': 23 };
const CF_PARI = { '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, 'A': 0, 'B': 1, 'C': 2, 'D': 3, 'E': 4, 'F': 5, 'G': 6, 'H': 7, 'I': 8, 'J': 9, 'K': 10, 'L': 11, 'M': 12, 'N': 13, 'O': 14, 'P': 15, 'Q': 16, 'R': 17, 'S': 18, 'T': 19, 'U': 20, 'V': 21, 'W': 22, 'X': 23, 'Y': 24, 'Z': 25 };

// Il codice fiscale ha due forme. Quello di 16 caratteri e' delle persone fisiche. Quello di 11
// cifre e' dei soggetti che persone non sono -- associazioni, parrocchie, oratori, ASD, condomini --
// e ha la stessa struttura della partita IVA, cifra di controllo compresa: chi prenota per un
// oratorio o un'associazione senza partita IVA ha solo questo. Rifiutarlo voleva dire non poter
// fatturare a quei clienti, oppure scrivere un codice falso per far passare il modulo.
const validaCFNumerico = (cf) => {
  if (!/^[0-9]{11}$/.test(cf)) return false;
  let somma = 0;
  for (let i = 0; i < 10; i++) {
    let cifra = Number(cf[i]);
    if (i % 2 === 1) { cifra *= 2; if (cifra > 9) cifra -= 9; }
    somma += cifra;
  }
  return (10 - (somma % 10)) % 10 === Number(cf[10]);
};

// Una partita IVA sono 11 cifre, con la stessa cifra di controllo del codice fiscale numerico, ma
// non comincia mai per 9: gli 11 numeri che iniziano così sono codici fiscali di enti (associazioni,
// parrocchie, oratori, condomini). Scritti nel campo partita IVA fanno rifiutare la fattura dal
// gestionale, che chiede di spostarli nel codice fiscale lasciando vuota la partita IVA.
export const errorePIva = (valoreRaw) => {
  const iva = (valoreRaw || "").trim();
  if (!iva) return null;
  if (!/^[0-9]{11}$/.test(iva)) return "La partita IVA è di 11 cifre.";
  if (iva.startsWith('9')) return "Un numero che inizia per 9 è il codice fiscale di un ente, non una partita IVA: spostalo nel campo Codice Fiscale e lascia vuota la partita IVA.";
  if (!validaCFNumerico(iva)) return "Cifra di controllo errata: la partita IVA non è valida.";
  return null;
};

export const validaCF = (cfRaw) => {
  const cf = (cfRaw || "").trim().toUpperCase();
  if (/^[0-9]{11}$/.test(cf)) return validaCFNumerico(cf);
  if (!/^[A-Z0-9]{15}[A-Z]$/.test(cf)) return false;
  let somma = 0;
  for (let i = 0; i < 15; i++) somma += (i % 2 === 0) ? CF_DISPARI[cf[i]] : CF_PARI[cf[i]];
  return String.fromCharCode('A'.charCodeAt(0) + (somma % 26)) === cf[15];
};

// Campi di fatturazione ancora da compilare, con l'etichetta che hanno nel form: lista vuota = tutto a posto.
// CAP e provincia sono richiesti come il resto dell'indirizzo: senza non si emette la fattura elettronica.
// È la fonte unica del "cosa manca": `fatturazioneCompletaDi` ne è solo la lettura in sì/no.
export const campiFatturazioneMancanti = (p) => (p.fattTipo === 'azienda'
  // Per un'azienda serve anche il codice SDI: è l'indirizzo a cui arriva la fattura elettronica.
  ? [[p.ragioneSociale, 'Ragione sociale'], [p.aziIndirizzo, 'Indirizzo'], [p.aziCap, 'CAP'], [p.aziCitta, 'Città'],
     [p.aziProvincia, 'Provincia'], [(p.pIva || '').trim() || (p.cfAzienda || '').trim(), 'P. IVA o Codice Fiscale'],
     [(p.sdi || '').trim(), 'Codice SDI']]
  : p.fattStraniero
    // Cliente straniero: CAP e provincia non si chiedono (valgono sempre 00000 e EE, scritti al
    // salvataggio) e il codice fiscale italiano non si applica; serve invece lo stato di appartenenza.
    ? [[p.fattNome, 'Nome'], [p.fattCognome, 'Cognome'], [p.fattIndirizzo, 'Indirizzo'], [p.fattCitta, 'Città'],
       [p.fattStato, 'Stato']]
    : [[p.fattNome, 'Nome'], [p.fattCognome, 'Cognome'], [p.fattIndirizzo, 'Indirizzo'], [p.fattCap, 'CAP'],
       [p.fattCitta, 'Città'], [p.fattProvincia, 'Provincia'],
       [validaCF(p.fattCF), p.fattCF ? 'Codice Fiscale (non valido)' : 'Codice Fiscale']]
).filter(([valore]) => !valore).map(([, etichetta]) => etichetta);

// Verifica se i dati di fatturazione sono completi: privato italiano con CF valido, privato straniero con
// lo stato di appartenenza, azienda con P.IVA. Serve sempre anche l'indirizzo per intero (CAP e provincia
// compresi, tranne per lo straniero, a cui l'app li impone).
export const fatturazioneCompletaDi = (p) => campiFatturazioneMancanti(p).length === 0;

// Come si chiama una partita in una riga sola: la modalità con cui è stata venduta e il gioco,
// "Party Basic · Bubble Football". Il pacchetto viene prima perché è quello che ordina l'elenco:
// le partite si leggono per tipo di vendita, e il gioco specifica.
// Vive qui perché la usano prenotazioni, compensi e costi/ricavi, e in una mail al cliente e in un
// riepilogo interno la stessa partita deve chiamarsi allo stesso modo.
// I nomi dei giochi arrivano già risolti dal catalogo: la prenotazione ne conserva solo gli id, e
// possono essere più d'uno — un noleggio che porta Bubble e Archery è una partita sola.
// Dove si gioca, in breve: il nome del campo, oppure città e provincia di una location libera.
// È la colonna Location dello storico prenotazioni, e la stessa regola vale ovunque la si mostri.
export const locationBreveDi = (p) => p?.campoNome || [p?.locationCitta, p?.locationProvincia].filter(Boolean).join(' ') || '';

export const etichettaPartita = (pacchettoNome, giochi) => {
  const nomi = Array.isArray(giochi) ? nomiDistinti(giochi).join(' + ') : giochi;
  return [pacchettoNome, nomi].filter(Boolean).join(' · ');
};

// Nomi distinti, nell'ordine in cui compaiono. Due giochi diversi possono avere lo stesso nome
// breve — il Biliardino 2vs2 e il 4vs4 sono "Biliardino" per chi guarda un calendario — e in
// etichetta valgono per uno.
export const nomiDistinti = (nomi) => [...new Set((nomi || []).filter(Boolean))];

// L'etichetta dei giochi per gli spazi stretti: celle di calendario, colonne di tabella.
//
// Giochi con lo stesso nome breve si contano invece di ripetersi: due Biliardino diversi sono
// "2 Biliardino", che occupa meno di elencarli e dice una cosa in più — quanti sono. Uno solo si
// chiama col suo nome, senza il "1" davanti, che non aggiungerebbe niente.
//
// I giochi nostri si vedono sempre. Sono quelli che dicono cosa esce dal magazzino e chi deve
// caricarlo, quindi nasconderli dietro una parola generica toglie proprio l'informazione per cui
// si guarda un calendario.
//
// Quelli di un fornitore diventano "Vari" quando sono di più tipi: in due centimetri non ci
// stanno, e per sapere quali sono si apre la prenotazione, dove il dettaglio li elenca tutti con
// il loro costo. Di un tipo solo si scrivono, contatore compreso.
export const etichettaGiochiBreve = (giochi) => {
  const gruppi = new Map();
  (giochi || []).forEach(g => {
    if (!g?.nome) return;
    const esistente = gruppi.get(g.nome);
    if (esistente) {
      esistente.quanti += 1;
      esistente.nostro = esistente.nostro || !!g.nostro;
    } else {
      gruppi.set(g.nome, { nome: g.nome, quanti: 1, nostro: !!g.nostro });
    }
  });
  const scritto = (v) => v.quanti > 1 ? `${v.quanti} ${v.nome}` : v.nome;
  const tutti = [...gruppi.values()];
  const nostri = tutti.filter(v => v.nostro);
  const altri = tutti.filter(v => !v.nostro);
  return [...nostri.map(scritto), ...(altri.length > 1 ? ['Vari'] : altri.map(scritto))].join(' + ');
};

// Giorni coperti da una prenotazione, in ordine. Possono essere più di uno e non consecutivi
// (es. un evento il sabato e il sabato dopo): "data" resta il primo giorno, "giorni" li elenca tutti
// ed è nulla sulle prenotazioni di un giorno solo.
export const giorniEventoDi = (p) => (Array.isArray(p.giorni) && p.giorni.length > 0
  ? p.giorni
  : [p.data].filter(Boolean));

// Ultimo giorno dell'evento: è quello che dice se la prenotazione è ormai passata.
export const fineEventoDi = (p) => giorniEventoDi(p).slice(-1)[0] || p.data;

// Prenotazione conclusa: confermata, evento ormai passato, saldata e con i dati di fatturazione a posto.
// Non è uno stato salvato: si ricava ogni volta dai dati della prenotazione e dalla data odierna
// (passata da fuori, così la funzione resta pura e testabile). Vive qui perché la usano sia il modulo
// prenotazioni sia costi/ricavi: una definizione sola, altrimenti le due schede si contraddicono.
// Una partita commissionata da un fornitore conta come saldata: non si incassa, si compensa con
// quello che gli dobbiamo, e quel lavoro sta nella consuntivazione dei fornitori.
// Una partita commissionata da un fornitore o da un campo non si fattura a un cliente: il suo
// importo si compensa con quello che dobbiamo alla controparte, nella sua consuntivazione.
// È la stessa condizione con cui la consuntivazione decide che cosa è fatturabile.
export const partitaInCompensazione = (p) => !!(p?.clienteSedeId || p?.clienteCampoId);

// Quando non c'è nessuna fattura da emettere l'anagrafica di fatturazione non serve, e pretenderla
// vuol dire tenere la prenotazione per sempre fra quelle da completare chiedendo dati che non
// useremo mai. Succede in due casi:
//   - la partita è in compensazione con un fornitore o un campo;
//   - è coperta per intero da un voucher, che è già stato fatturato quando è stato venduto (o, se
//     pregresso, nel vecchio sistema).
// I campi restano compilabili: semplicemente non sono più un requisito.
// "voucherValore" lo aggancia il modulo prenotazioni leggendo l'importo del voucher usato; la
// tolleranza di un centesimo è la stessa di lib/fatturazione.js, perché i lordi vengono da conti con l'IVA.
// Quanto di una prenotazione è stato incassato in contanti: soldi dati in mano a un operatore, che
// non passano da una fattura. Su quella quota l'IVA non si applica e il cliente paga il netto.
export const contantiIncassatiDi = (p) => (p?.pagamenti || [])
  .filter(pg => pg.contanti)
  .reduce((s, pg) => s + (parseFloat(pg.importo) || 0), 0);

// Di una partita annullata non c'e' niente da fatturare: non si e' giocata. Tranne quando e'
// stata annullata fuori termine -- li' la fattura ce l'ha eccome, ma per il denaro trattenuto,
// non per il prezzo del pacchetto. E tranne quando e' diventata un voucher: i soldi incassati e la
// loro fattura restano sulla partita (il voucher e' solo il buono), e un voucher nasce solo se un
// incasso c'era.
export const senzaFatturaDaEmettere = (p) => partitaInCompensazione(p)
  || (p?.stato === STATO_PREN.ANNULLATA
    ? !trasformataInVoucher(p) && incassoTrattenutoDi(p) <= 0.01
    : (parseFloat(p?.prezzoVendita) || 0) - (parseFloat(p?.voucherValore) || 0) - contantiIncassatiDi(p) <= 0.01);

// L'anagrafica di fatturazione serve solo se una fattura va emessa.
export const anagraficaFatturazioneAPosto = (p) => senzaFatturaDaEmettere(p) || fatturazioneCompletaDi(p);

// Lo stato dell'incasso di una prenotazione. "statoPagamento" è una colonna salvata, scritta al
// momento del salvataggio: una partita a prezzo zero registrata prima che esistesse "omaggio" si
// porta ancora dietro un "in attesa" che non significa niente — nessuno pagherà mai zero euro.
// Qui si corregge in lettura, così quelle vecchie non restano col banner rosso e la conferma
// bloccata finché qualcuno non le risalva.
// La data di oggi in ISO, per chi non ce l'ha già sottomano.
const isoDiOggi = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// I contanti di una partita non ancora giocata non sono un incasso: sono soldi che qualcuno dovrà
// farsi dare sul posto. Diventano "in mano all'operatore" solo a evento concluso.
export const contantiDaRitirareDi = (p, oggiIso = isoDiOggi()) =>
  fineEventoDi(p) >= oggiIso ? contantiIncassatiDi(p) : 0;

// Quanto è davvero entrato: pagamenti e voucher, meno i contanti che nessuno ha ancora ritirato.
// Quelli non sono soldi in cassa né in tasca a un operatore: sono una promessa per il giorno
// dell'evento, e contarli come incassati fa dire "saldato" a una partita che non ha ancora visto
// un euro.
export const incassatoDi = (p, oggiIso = isoDiOggi()) =>
  (p?.pagamenti || []).reduce((s, x) => s + (parseFloat(x.importo) || 0), 0)
  + (parseFloat(p?.voucherValore) || 0)
  - contantiDaRitirareDi(p, oggiIso);

// Quanto il cliente deve versare a noi. Di norma il prezzo di vendita; con lo split payment
// (scissione dei pagamenti) un ente pubblico paga solo l'imponibile e l'IVA la versa lui
// all'erario: da incassare resta il netto, e con quello la partita è saldata.
export const daIncassareDi = (p) => (p?.splitPayment
  ? (parseFloat(p.prezzoVenditaNetto) || 0)
  : (parseFloat(p?.prezzoVendita) || 0));

export const statoIncassoDi = (p, oggiIso = isoDiOggi()) => {
  if (p?.statoPagamento === 'compensazione') return p.statoPagamento;
  const daRitirare = contantiDaRitirareDi(p, oggiIso);
  const incassato = (p?.pagamenti || []).reduce((s, x) => s + (parseFloat(x.importo) || 0), 0)
    + (parseFloat(p?.voucherValore) || 0) - daRitirare;
  if ((parseFloat(p?.prezzoVendita) || 0) <= 0.01) return incassato > 0 ? 'saldato' : 'omaggio';
  // Finché i contanti non sono stati ritirati la partita non è saldata, per quanto tutto il resto
  // sia a posto: dire "saldato" su soldi che nessuno ha ancora in mano è la cosa più sbagliata
  // che questa casella possa fare.
  if (daRitirare > 0) return 'da ritirare';
  return p?.statoPagamento;
};

export const prenotazioneCompletata = (p, oggiIso) =>
  p.stato === STATO_PREN.CONFERMATO && fineEventoDi(p) < oggiIso
  && ['saldato', 'compensazione', 'omaggio'].includes(statoIncassoDi(p)) && anagraficaFatturazioneAPosto(p);

// Scompone un risultato Nominatim nei singoli campi indirizzo
export const parseIndirizzo = (luogo) => {
  const a = luogo.address || {};
  const via = a.road || a.pedestrian || a.suburb || "";
  const civico = a.house_number ? ` ${a.house_number}` : "";
  let prov = a.county || "";
  prov = prov.replace("Provincia di ", "").replace("Città Metropolitana di ", "");
  return {
    indirizzo: `${via}${civico}`.trim(),
    cap: a.postcode || "",
    citta: a.city || a.town || a.village || "",
    provincia: prov
  };
};

// Compone un indirizzo leggibile dai dati grezzi di Nominatim
export const formattaIndirizzoPulito = (luogo) => {
  const addr = luogo.address || {};
  const via = addr.road || addr.pedestrian || addr.suburb || "";
  const civico = addr.house_number ? ` ${addr.house_number}` : "";
  const cap = addr.postcode ? `, CAP ${addr.postcode}` : "";
  const citta = addr.city || addr.town || addr.village || "";
  let prov = addr.county || "";
  prov = prov.replace("Provincia di ", "").replace("Città Metropolitana di ", "");
  return `${via}${civico}${cap}, ${citta}${prov ? ` (${prov})` : ""}`.trim().replace(/^,/, '').trim();
};

// Residenza di una persona nelle due righe con cui compare in testa a un documento: via e civico,
// poi CAP, comune e provincia. Vive qui perché la usano sia il configuratore dei bubbler in
// Disponibilità sia il documento di rimborso in Compensi. Le righe vuote non escono.
// La provincia sparisce quando ripete il comune: "Milano (Milano)" si legge come un errore.
export const righeResidenza = ({ indirizzo, cap, citta, provincia } = {}) => {
  const uguali = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  const prov = provincia && !uguali(provincia, citta) ? `(${provincia})` : '';
  return [
    (indirizzo || '').trim(),
    [[cap, citta].filter(Boolean).join(', '), prov].filter(Boolean).join(' '),
  ].filter(Boolean);
};

// Data per intero "GG/MM/AAAA", per gli elenchi dove l'anno a due cifre si confonde: i pagamenti
// possono arrivare a cavallo d'anno, e "03/01/27" accanto a "28/12/26" costringe a rileggere.
// La data pura "YYYY-MM-DD" si formatta a stringa, senza passare da Date, per non farla spostare
// dal fuso orario. Sta qui perche' la usano prenotazioni e voucher.
export const formattaDataGGMMAAAA = (valore) => {
  if (!valore) return '';
  const soloData = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(valore);
  if (soloData) return `${soloData[3]}/${soloData[2]}/${soloData[1]}`;
  const d = new Date(valore);
  return isNaN(d) ? '' : d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

// Un utente può esistere senza poter entrare: è il bubbler creato dal configuratore di
// Disponibilità, a cui un amministratore non ha ancora dato password e ruolo, o quello a cui
// l'accesso è stato revocato. Servono entrambi: una credenziale senza ruolo aprirebbe una sessione
// senza permessi, un ruolo senza credenziale non corrisponde a nessun accesso.
// La credenziale è in Supabase Auth (sql/accesso_supabase_auth.sql): qui se ne vede solo il legame.
export const haAccesso = (u) => !!u?.auth_id && u?.ruolo_id != null && u?.ruolo_id !== '';

// La password più corta che si accetta, la stessa che chiedono le funzioni del database.
export const LUNGHEZZA_MINIMA_PASSWORD = 8;

// L'email con cui Supabase Auth riconosce chi scrive questa credenziale. Chi non ha un'email entra
// con l'username, che diventa un indirizzo finto: è la stessa trasformazione di
// riservato.email_di_accesso nel database, e le due devono restare identiche.
export const emailDiAccesso = (credenziale) => {
  const c = (credenziale || '').trim().toLowerCase();
  return c.includes('@') ? c : `${c.replace(/[^a-z0-9]+/g, '.')}@account.invalid`;
};

// Una password da dare a chi entra per la prima volta: niente caratteri che si confondono a voce o
// a vista (0/O, 1/l/I), così si può dettare al telefono. Tanto la cambierà al primo accesso.
export const generaPassword = (lunghezza = 12) => {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const casuali = crypto.getRandomValues(new Uint32Array(lunghezza));
  return Array.from(casuali, n => alfabeto[n % alfabeto.length]).join('');
};

// La data dell'evento di un preventivo non ha una colonna sua: vive nel testo del periodo stampato
// sul documento ("dal 12/07/2026 al 12/07/2026"). Si legge di li', e chi non lo trova non inventa.
// La usano il preventivatore e le statistiche del cruscotto, che devono leggerla allo stesso modo.
// Le due date si leggono una per una: un preventivo salvato senza la fine ("Dal 05/09/2026 al N/D")
// ha comunque il suo primo giorno, e prima lo perdeva insieme all'altra. Le due meta' stanno prima e
// dopo " al ": cosi' "Dal N/D al 05/09/2026" ha una fine e non un inizio.
const DATA_IT = /(\d{2})\/(\d{2})\/(\d{4})/;
const isoDaIT = (testo) => { const m = (testo || "").match(DATA_IT); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
export const estraiDateDaPeriodo = (periodo) => {
  const testo = periodo || "";
  const i = testo.search(/\sal\s/i);
  if (i < 0) {
    const date = [...testo.matchAll(new RegExp(DATA_IT, 'g'))].map(m => `${m[3]}-${m[2]}-${m[1]}`);
    return { inizio: date[0] || "", fine: date[1] || "" };
  }
  return { inizio: isoDaIT(testo.slice(0, i)), fine: isoDaIT(testo.slice(i)) };
};

// IBAN: si tiene senza spazi e in maiuscolo, come lo vuole il bonifico. Chi lo scrive lo copia
// quasi sempre da un documento dove è spezzato in gruppi di quattro, quindi gli spazi si tolgono
// qui invece di chiedere a chi lo incolla di farlo a mano.
export const normalizzaIBAN = (valore) => (valore || '').replace(/\s+/g, '').toUpperCase();

// Il controllo è quello standard (ISO 13616): si spostano in coda le prime quattro posizioni, si
// traducono le lettere in numeri (A=10 ... Z=35) e il resto della divisione per 97 deve dare 1.
// Prende un IBAN sbagliato in una cifra, che è l'errore con cui un bonifico parte e non arriva.
// Il campo vuoto non è valido: dove serve l'IBAN serve per intero.
export const validaIBAN = (valore) => {
  const iban = normalizzaIBAN(valore);
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const riordinato = iban.slice(4) + iban.slice(0, 4);
  // Il numero è più lungo di quanto Number regga: il resto si calcola a pezzi, cifra per cifra.
  let resto = 0;
  for (const carattere of riordinato) {
    const valoreCarattere = /[0-9]/.test(carattere) ? carattere : String(carattere.charCodeAt(0) - 55);
    for (const cifra of valoreCarattere) resto = (resto * 10 + Number(cifra)) % 97;
  }
  return resto === 1;
};

// Inserisce automaticamente i due punti mentre si digita l'orario: "1900" -> "19:00"
export const formattaOraInput = (raw) => {
  const d = (raw || "").replace(/\D/g, "").slice(0, 4);
  if (d.length <= 2) return d;
  return d.slice(0, 2) + ':' + d.slice(2);
};

// Normalizza un orario in formato 24h "HH:MM". I minuti si possono omettere: "16" e "16:"
// diventano "16:00", "930" diventa "09:30", "1600"/"16:00" restano "16:00".
// Digitare i minuti resta facoltativo, ma il valore registrato ha sempre la stessa forma "HH:MM".
// Ritorna "" se vuoto e null se non valido.
export const normalizzaOra24 = (raw) => {
  const s = (raw || "").trim();
  if (s === "") return "";
  let hh, mm;
  const conDuePunti = s.match(/^(\d{1,2}):(\d{0,2})$/);
  if (conDuePunti) {
    // "16:00", "16:" e "16:3" (minuti parziali letti come decine: 16:30)
    hh = parseInt(conDuePunti[1], 10);
    mm = conDuePunti[2] === "" ? 0 : parseInt(conDuePunti[2].padEnd(2, '0'), 10);
  } else if (/^\d{1,4}$/.test(s)) {
    // sole cifre: 1-2 sono le ore ("16" -> 16:00), 3-4 sono ore+minuti ("930" -> 09:30)
    if (s.length <= 2) { hh = parseInt(s, 10); mm = 0; }
    else {
      const d = s.padStart(4, '0');
      hh = parseInt(d.slice(0, 2), 10);
      mm = parseInt(d.slice(2, 4), 10);
    }
  } else return null;
  if (hh > 23 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};
