// ============================================================
// I corrispettivi del registratore di cassa (CSV dell'Agenzia delle Entrate) e i pagamenti SumUp,
// e il loro confronto col POS delle giornate dell'app (Cruscotto > Corrispettivi). Solo funzioni pure: si provano in
// calcolo.prova.mjs.
// ============================================================
import { r2, num } from './calcolo.js'

// Oltre questa differenza (in euro) una giornata non torna.
export const TOLLERANZA_CORRISPETTIVI = 0;

// "01/12/2026 23:37:42" → "2026-12-01T23:37:42" (ora locale, senza fuso).
const giornoDopo = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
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

// Il confronto giorno per giorno, dal più recente: il registratore, il POS scritto nella giornata
// dell'app e i pagamenti SumUp devono coincidere (entro la tolleranza). Per ogni giornata:
//   registratore = la somma degli invii (IVA compresa); 0 nelle date dei CSV caricati se non ce ne
//                  sono, null fuori;
//   pos = il POS della giornata chiusa, null se nell'app non c'è o non è chiusa;
//   sumup = i pagamenti SumUp; 0 nelle date dei report caricati se non ce ne sono, null fuori;
//   Registratore e SumUp stanno alla data esatta (contabile), il POS dell'app alla serata: quello
//   che si incassa dopo mezzanotte nell'app è della serata prima. Per serata:
//     notte / rtNotte = i pagamenti SumUp / le chiusure del registratore fra mezzanotte e le 5 di
//                       quel giorno (sono della serata prima), notteDopo / rtNotteDopo = del giorno dopo;
//     posAtteso = SumUp della serata = sumup − notte + notteDopo;
//     registratoreSerata = registratore − rtNotte + rtNotteDopo.
//   Registratore e SumUp si confrontano a data esatta, o per serata se così coincidono perfettamente;
//   il POS contro il registratore dello stesso allineamento, a data esatta o per serata. diffPos e
//   diffSumup sono lo scarto vero, al netto dello spostamento della mezzanotte (mezzanottePos,
//   mezzanotteSumup: quanto del Δ grezzo contro il registratore è solo quello, e si compensa col
//   giorno accanto); correzionePos = di quanto va cambiato il POS dell'app per tornare con SumUp;
//   esito: 'ok', 'contanti' (POS e SumUp coincidono, il registratore ha in più contanti battuti, non
//          più di quelli dichiarati: da guardare, ma si sa cos'è), 'differenza', 'correggi-pos' (registratore e SumUp coincidono, il POS dell'app no),
//          'manca-app' (registratore o SumUp hanno incassato, nell'app la
//          giornata non c'è), 'manca-rt' (c'è un POS, il registratore non ha trasmesso), 'aperta'
//          (la giornata non è chiusa), 'centro-chiuso', 'non-caricato' (fuori dalle date dei CSV
//          del registratore). Tutto a zero torna: non importa se nell'app è segnato Centro chiuso.
// copertura, coperturaSumup = { dal, al }: le date coperte dai file caricati.
export function confrontoCorrispettivi({ corrispettivi, chiusure, copertura, sumup, coperturaSumup }) {
  const giorni = new Map();
  const giorno = (data) => {
    if (!giorni.has(data)) giorni.set(data, { data, invii: [], corrispettivo: null, inattivo: false, chiusura: null, sumup: null, commissioni: 0, transazioni: 0, notte: 0, rtNotte: 0 });
    return giorni.get(data);
  };
  (corrispettivi || []).forEach(c => {
    const g = giorno(c.data);
    g.invii.push(c);
    g.corrispettivo = r2((g.corrispettivo || 0) + lordoCorrispettivo(c));
    if (c.inattivo_da && lordoCorrispettivo(c) === 0) g.inattivo = true;
    if (!c.inattivo_da && c.rilevato_il && Number(c.rilevato_il.slice(11, 13)) < 5) g.rtNotte = r2(g.rtNotte + lordoCorrispettivo(c));
  });
  (sumup || []).forEach(t => { const g = giorno(t.data); g.sumup = r2((g.sumup || 0) + num(t.importo)); g.commissioni = r2(g.commissioni + num(t.commissione)); g.transazioni++;
    if (Number(String(t.eseguito_il || '').slice(11, 13)) < 5 && t.eseguito_il) g.notte = r2(g.notte + num(t.importo));
  });
  (chiusure || []).forEach(c => { giorno(c.data).chiusura = c; });
  const dentro = (cop, d) => !!cop?.dal && d >= cop.dal && d <= cop.al;
  const torna = (d) => d == null || Math.abs(d) <= TOLLERANZA_CORRISPETTIVI;
  // Il POS giusto per l'app, dal giorno più vecchio: SumUp del giorno, senza i pagamenti dopo
  // mezzanotte se la serata prima li ha già nel suo POS, più quelli della notte dopo se il POS di
  // questa serata li comprende (è più vicino così). Una notte non si conta mai in due giornate.
  const obiettivo = new Map();
  let presaDallaPrima = true;
  let precedente = null;
  [...giorni.values()].sort((a, b) => (a.data < b.data ? -1 : 1)).forEach(g => {
    if (precedente && giornoDopo(precedente) !== g.data) presaDallaPrima = true;
    precedente = g.data;
    const sumupG = g.sumup ?? (dentro(coperturaSumup, g.data) ? 0 : null);
    const c = g.chiusura;
    const pos = c?.chiusa_il && !c.centro_chiuso ? r2(num(c.pos)) : null;
    const notteDopo = giorni.get(giornoDopo(g.data))?.notte || 0;
    if (sumupG == null) { presaDallaPrima = true; return; }
    const base = r2(sumupG - (presaDallaPrima ? g.notte : 0));
    const prende = notteDopo > 0 && (pos == null || Math.abs(pos - base - notteDopo) <= Math.abs(pos - base));
    obiettivo.set(g.data, r2(base + (prende ? notteDopo : 0)));
    presaDallaPrima = prende || notteDopo === 0;
  });
  return [...giorni.values()]
    .map(g => {
      const c = g.chiusura;
      const registratore = g.corrispettivo ?? (dentro(copertura, g.data) ? 0 : null);
      const sumupDelGiorno = g.sumup ?? (dentro(coperturaSumup, g.data) ? 0 : null);
      const pos = c?.chiusa_il && !c.centro_chiuso ? r2(num(c.pos)) : null;
      const dopo = giorni.get(giornoDopo(g.data));
      const posAtteso = sumupDelGiorno == null ? null : r2(sumupDelGiorno - g.notte + (dopo?.notte || 0));
      const registratoreSerata = registratore == null ? null : r2(registratore - g.rtNotte + (dopo?.rtNotte || 0));
      // Registratore e SumUp: a data esatta, o per serata se così si avvicinano di più.
      const sumupEsatto = sumupDelGiorno == null || registratore == null ? null : r2(sumupDelGiorno - registratore);
      const sumupSerata = posAtteso == null || registratoreSerata == null ? null : r2(posAtteso - registratoreSerata);
      const perSerata = sumupEsatto != null && sumupSerata != null && Math.abs(sumupSerata) < Math.abs(sumupEsatto);
      const diffSumup = perSerata ? sumupSerata : sumupEsatto;
      // Il POS contro il registratore dello stesso allineamento; il POS dell'app può essere per serata
      // (col dopo mezzanotte di SumUp) o a data esatta. Lo spostamento conta solo se fa tornare.
      const riferimento = perSerata ? registratoreSerata : registratore;
      const spostamentoSumup = posAtteso == null ? 0 : r2(posAtteso - sumupDelGiorno);
      const posCandidati = pos == null || riferimento == null ? [] : [r2(pos - riferimento), r2(pos - riferimento - (perSerata ? 0 : spostamentoSumup)), r2(pos - (perSerata ? registratore : registratoreSerata))];
      const diffPos = posCandidati.length ? (posCandidati.find(d => torna(d)) ?? posCandidati[0]) : null;
      const posTorna = diffPos != null && torna(diffPos);
      const rtSumupTorna = sumupDelGiorno == null || torna(diffSumup);
      // Quanto del Δ grezzo (a data esatta, contro il registratore) è solo lo spostamento della mezzanotte.
      const mezzanottePos = diffPos == null ? 0 : r2(pos - registratore - diffPos);
      const mezzanotteSumup = diffSumup == null ? 0 : r2(sumupEsatto - diffSumup);
      // Di quanto va corretto il POS dell'app: verso SumUp, con la notte dove l'hanno messa i ragazzi;
      // senza SumUp verso il registratore.
      const obiettivoPos = pos == null ? null : sumupDelGiorno != null ? obiettivo.get(g.data) ?? null : diffPos != null ? r2(pos - diffPos) : null;
      const correzionePos = obiettivoPos == null ? null : r2(obiettivoPos - pos);
      const incassato = Math.max(registratore || 0, sumupDelGiorno || 0);
      let esito;
      if (registratore == null) esito = 'non-caricato';
      else if (c?.centro_chiuso) esito = incassato > 0 ? 'differenza' : 'centro-chiuso';
      else if (!c) esito = incassato > 0 ? 'manca-app' : 'ok';
      else if (!c.chiusa_il) esito = 'aperta';
      else if (g.corrispettivo == null && pos > 0 && !posTorna) esito = 'manca-rt';
      else if (posTorna && rtSumupTorna) esito = 'ok';
      // Registratore e SumUp coincidono, è il POS scritto nell'app a essere sbagliato: basta correggerlo
      // (a posAtteso).
      else if (sumupDelGiorno != null && rtSumupTorna) esito = 'correggi-pos';
      else esito = 'differenza';
      // Se il POS non è quello giusto per SumUp, anche quando il registratore sembra tornare, va corretto.
      if (esito === 'ok' && correzionePos && sumupDelGiorno != null) esito = rtSumupTorna ? 'correggi-pos' : 'differenza';
      // POS e SumUp coincidono e il registratore ha di più della stessa cifra: sono contanti battuti
      // allo scontrino (se non sono più dei contanti dichiarati nella giornata). Resta da guardare.
      const contantiBattuti = esito === 'differenza' && diffPos != null && diffSumup != null && diffPos === diffSumup && diffPos < 0 ? r2(-diffPos) : 0;
      if (contantiBattuti && contantiBattuti <= num(c?.contanti)) esito = 'contanti';
      return { ...g, registratore, pos, contantiBattuti, sumup: sumupDelGiorno, diffPos, diffSumup, mezzanottePos, mezzanotteSumup, obiettivoPos, correzionePos, notteDopo: dopo?.notte || 0, posAtteso, registratoreSerata, esito };
    })
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}
