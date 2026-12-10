// ============================================================
// I corrispettivi del registratore di cassa (CSV dell'Agenzia delle Entrate) e il loro confronto
// con le giornate dell'app (Cruscotto > Corrispettivi). Solo funzioni pure: si provano in
// calcolo.prova.mjs.
// ============================================================
import { r2, num, quadratura, sommaRighe, accontiConfermati } from './calcolo.js'

// Oltre questa differenza (in euro) una giornata non torna.
export const TOLLERANZA_CORRISPETTIVI = 1;

// "01/12/2026 23:37:42" → "2026-12-01T23:37:42" (ora locale, senza fuso).
const dataOra = (testo) => {
  const m = String(testo || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`;
};
// "000000000117,54" → 117.54
const importoCsv = (testo) => {
  const t = String(testo || '').trim().replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? r2(n) : 0;
};
const pulito = (testo) => String(testo ?? '').trim().replace(/^'+|'+$/g, '').trim();

// La giornata a cui va un invio. Un giorno di inattività (il registratore non ha lavorato, o si è
// chiuso da solo a fine giornata) è quello del periodo di inattività, anche se trasmesso dopo.
// Altrimenti è la data della rilevazione, che è la competenza fiscale: a mezzanotte il registratore
// chiude da solo, e quello che si batte dopo è del giorno nuovo (anche se nell'app resta nella
// giornata dell'evento: quelle serate qui hanno una differenza, compensata il giorno dopo).
export function giornataCorrispettivo({ rilevato_il, inattivo_da }) {
  if (inattivo_da) return inattivo_da.slice(0, 10);
  return rilevato_il.slice(0, 10);
}

// Il CSV "dati rilevati" dei corrispettivi: righe separate da ';', l'Id e la matricola fra apici.
// Gli invii a zero senza periodo di inattività sono prove (accensioni, chiusure a vuoto): non
// dicono niente e si lasciano fuori. Lancia un errore se il file non è quello giusto.
export function leggiCorrispettivi(testo) {
  const righe = String(testo || '').replace(/^\uFEFF/, '').split(/\r?\n/).map(r => r.trim()).filter(Boolean);
  const intestazione = (righe[0] || '').toLowerCase();
  if (!intestazione.includes('id invio') || !intestazione.includes('ammontare')) {
    throw new Error('non è il CSV dei corrispettivi (manca la riga "Id invio;…;Ammontare delle vendite…")');
  }
  const invii = [];
  let prove = 0;
  righe.slice(1).forEach((riga, i) => {
    const c = riga.split(';');
    const id = pulito(c[0]);
    const rilevato = dataOra(c[2]);
    if (!id || !rilevato) throw new Error(`riga ${i + 2} non leggibile`);
    const invio = {
      id_invio: id,
      matricola: pulito(c[1]) || null,
      rilevato_il: rilevato,
      trasmesso_il: dataOra(c[3]),
      ammontare: importoCsv(c[4]),
      imposta: importoCsv(c[6]),
      inattivo_da: dataOra(c[7]),
      inattivo_a: dataOra(c[8]),
    };
    if (invio.ammontare === 0 && invio.imposta === 0 && !invio.inattivo_da) { prove++; return; }
    invii.push({ ...invio, data: giornataCorrispettivo(invio) });
  });
  return { invii, prove };
}

// Il transactions report di SumUp (CSV, ';', UTF-8, ore italiane): una riga per transazione. Ogni
// pagamento va alla data esatta del suo timestamp, anche dopo mezzanotte: il registratore a mezzanotte
// obbliga a cambiare giorno, e SumUp si confronta con quello. Contano
// i pagamenti in entrata completati; il resto (rimborsi, fallite, annullate) si conta e si lascia fuori.
// Lancia un errore se il file non è quello giusto.
export function leggiSumup(testo) {
  const righe = String(testo || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(r => r.trim());
  const testa = (righe[0] || '').split(';').map(x => x.trim().toLowerCase());
  const col = (nome) => testa.indexOf(nome);
  const [cTempo, cDir, cRif, cTipo, cStato, cImporto] = ['timestamp', 'direzione', 'riferimento', 'tipo transazione', 'stato', 'importo'].map(col);
  if ([cTempo, cRif, cImporto].some(i => i < 0)) throw new Error('non è il transactions report di SumUp (mancano Timestamp, Riferimento o Importo)');
  const transazioni = [];
  let escluse = 0;
  righe.slice(1).forEach((riga, i) => {
    const c = riga.split(';');
    const eseguito = String(c[cTempo] || '').trim().replace(' ', 'T');
    if (!c[cRif]?.trim() || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(eseguito)) throw new Error(`riga ${i + 2} non leggibile`);
    const pagamento = (cDir < 0 || c[cDir].trim() === 'CREDIT') && (cTipo < 0 || c[cTipo].trim() === 'Pagamento') && (cStato < 0 || c[cStato].trim() === 'Completata');
    if (!pagamento) { escluse++; return; }
    const t = { riferimento: c[cRif].trim(), eseguito_il: eseguito.length === 16 ? `${eseguito}:00` : eseguito.slice(0, 19),
      importo: r2(Number(c[cImporto])), commissione: r2(Number(c[col('importo commissione')]) || 0),
      circuito: c[col('circuito carta')]?.trim() || null, descrizione: c[col('descrizione')]?.trim() || null, id_versamento: c[col('id versamento')]?.trim() || null };
    transazioni.push({ ...t, data: t.eseguito_il.slice(0, 10) });
  });
  return { transazioni, escluse };
}

// Il venduto di un invio: l'ammontare è senza IVA.
export const lordoCorrispettivo = (c) => r2(num(c.ammontare) + num(c.imposta));

// Il confronto giorno per giorno, dal più recente. Per ogni giornata:
//   corrispettivo = la somma degli invii del registratore (IVA compresa), null se non ce ne sono;
//   battuto = le voci della Giornata; incassato = POS + contanti + acconti confermati (giornata chiusa);
//   esito: 'ok', 'differenza', 'manca-app' (il registratore ha venduto, nell'app non c'è niente),
//          'manca-rt' (nell'app c'è un incasso, il registratore non ha inviato), 'aperta' (la
//          giornata non è chiusa), 'centro-chiuso' (chiusi tutti e due), 'da-segnare' (il registratore
//          non ha lavorato e nell'app la giornata non è segnata Centro chiuso), 'non-caricato'
//          (giornata dell'app fuori dalle date dei CSV caricati).
// copertura = { dal, al }: le date coperte dai CSV caricati.
export function confrontoCorrispettivi({ corrispettivi, chiusure, righe, acconti, copertura, sumup, coperturaSumup }) {
  const giorni = new Map();
  const giorno = (data) => {
    if (!giorni.has(data)) giorni.set(data, { data, invii: [], corrispettivo: null, inattivo: false, chiusura: null, battuto: 0, incassato: null, sumup: null, transazioni: 0 });
    return giorni.get(data);
  };
  (corrispettivi || []).forEach(c => {
    const g = giorno(c.data);
    g.invii.push(c);
    g.corrispettivo = r2((g.corrispettivo || 0) + lordoCorrispettivo(c));
    if (c.inattivo_da && lordoCorrispettivo(c) === 0) g.inattivo = true;
  });
  // Il POS secondo SumUp: nelle date coperte dai report caricati un giorno senza transazioni è zero.
  (sumup || []).forEach(t => { const g = giorno(t.data); g.sumup = r2((g.sumup || 0) + num(t.importo)); g.commissioni = r2((g.commissioni || 0) + num(t.commissione)); g.transazioni++; });
  const righePer = new Map();
  (righe || []).forEach(r => righePer.set(r.chiusura_id, [...(righePer.get(r.chiusura_id) || []), r]));
  (chiusure || []).forEach(c => {
    const g = giorno(c.data);
    g.chiusura = c;
    g.battuto = sommaRighe(righePer.get(c.id));
    if (c.chiusa_il && !c.centro_chiuso) g.incassato = quadratura(c, [], accontiConfermati(acconti, c.data)).incassato;
  });
  const fuori = (d) => !copertura?.dal || d < copertura.dal || d > copertura.al;
  return [...giorni.values()]
    .map(g => {
      const c = g.chiusura;
      const venduto = g.corrispettivo || 0;
      const nellApp = r2(Math.max(g.battuto, g.incassato || 0));
      const diffBattuto = g.corrispettivo == null ? null : r2(g.battuto - venduto);
      const diffIncassato = g.corrispettivo == null || g.incassato == null ? null : r2(g.incassato - venduto);
      let esito;
      if (c?.centro_chiuso) esito = venduto > 0 ? 'differenza' : 'centro-chiuso';
      else if (g.corrispettivo == null) esito = fuori(g.data) ? 'non-caricato' : nellApp > 0 ? 'manca-rt' : (c?.chiusa_il ? 'ok' : 'aperta');
      else if (venduto === 0 && nellApp === 0) esito = g.inattivo ? 'da-segnare' : 'ok';
      else if (!c || nellApp === 0) esito = 'manca-app';
      else if (!c.chiusa_il) esito = 'aperta';
      else esito = Math.abs(diffBattuto) <= TOLLERANZA_CORRISPETTIVI && Math.abs(diffIncassato) <= TOLLERANZA_CORRISPETTIVI ? 'ok' : 'differenza';
      const sumupDelGiorno = g.sumup ?? (coperturaSumup?.dal && g.data >= coperturaSumup.dal && g.data <= coperturaSumup.al ? 0 : null);
      const diffPos = sumupDelGiorno == null || g.incassato == null ? null : r2(num(c.pos) - sumupDelGiorno);
      // Il POS scritto nella giornata deve essere quello di SumUp: se no la giornata non torna.
      if (diffPos != null && Math.abs(diffPos) > TOLLERANZA_CORRISPETTIVI && esito === 'ok') esito = 'differenza';
      return { ...g, sumup: sumupDelGiorno, diffPos, diffBattuto, diffIncassato, esito };
    })
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}
