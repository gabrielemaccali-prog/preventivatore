import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase, leggiTutte } from '../../lib/supabaseClient'
import { formattaDataGGMMAAAA } from '../../lib/utils'
import { euro, r2, periodoIniziale, intervalloPeriodo, dicituraPeriodo } from './calcolo'
import { leggiCorrispettivi, leggiSumup, confrontoCorrispettivi, lordoCorrispettivo, TOLLERANZA_CORRISPETTIVI } from './registratore'
import FiltroPeriodo from './FiltroPeriodo'
import Icona from '../../components/Icona'
import { scaricaExcel } from '../../lib/excel'

// ============================================================
// Cruscotto > Corrispettivi: quello che il registratore di cassa ha trasmesso all'Agenzia delle
// Entrate, giorno per giorno, contro il battuto (le voci) e l'incassato (POS, contanti e acconti
// confermati) delle giornate dell'app. Il CSV si scarica da Fatture e Corrispettivi e si carica
// qui: si salva, e ricaricarlo non duplica (la chiave è l'Id invio). Lo carica chi vede la vista.
// Gli acconti contano nella giornata dell'evento, come lo scontrino. Le regole in registratore.js.
// ============================================================

const ESITI = {
  ok: { testo: 'Torna', classe: 'chiusa' },
  differenza: { testo: 'Non torna', classe: 'oltre' },
  'manca-app': { testo: "Manca nell'app", classe: 'oltre', spiega: "Il registratore ha venduto, ma nell'app la giornata non ha voci né incasso." },
  'manca-rt': { testo: 'Manca il corrispettivo', classe: 'oltre', spiega: "Nell'app c'è un incasso, ma il registratore non ha trasmesso niente per questa giornata." },
  aperta: { testo: 'Giornata non chiusa', classe: 'aperta', spiega: "La giornata nell'app non è ancora chiusa: l'incassato non c'è." },
  'centro-chiuso': { testo: 'Centro chiuso', classe: '' },
  'da-segnare': { testo: 'Segna Centro chiuso', classe: 'da-specificare', spiega: "Il registratore non ha lavorato: nell'app segna la giornata come Centro chiuso." },
  'non-caricato': { testo: 'CSV non caricato', classe: '', spiega: 'Questa giornata è fuori dalle date dei CSV caricati.' },
};
const DA_GUARDARE = new Set(['differenza', 'manca-app', 'manca-rt', 'aperta', 'da-segnare']);
const giornoSettimana = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short' });
const differenza = (d) => (d == null ? '—' : d === 0 ? '0' : `${d > 0 ? '+' : '−'}${euro(Math.abs(d))}`);
const stileDifferenza = (d) => (d != null && Math.abs(d) > TOLLERANZA_CORRISPETTIVI ? { color: '#b91c1c', fontWeight: 600 } : { color: '#64748b' });

// I due file che si caricano qui, riconosciuti dall'intestazione: il CSV dei corrispettivi
// dell'Agenzia (Windows-1252) e il transactions report di SumUp (UTF-8). Per ognuno la tabella e la
// chiave che evita i doppioni quando si ricarica un periodo già caricato.
const FILE = {
  corrispettivi: {
    tabella: 'albatros_corrispettivi', chiave: 'id_invio', titolo: 'corrispettivi del registratore', uno: 'invio', tanti: 'invii',
    leggi: (buffer) => {
      const { invii, prove } = leggiCorrispettivi(new TextDecoder('windows-1252').decode(buffer));
      return { righe: invii, totale: invii.reduce((t, i) => t + lordoCorrispettivo(i), 0), nota: 'venduto, IVA compresa',
        fuori: prove ? (prove === 1 ? '1 invio a zero senza inattività (una prova del registratore) lasciato fuori.' : `${prove} invii a zero senza inattività (prove del registratore) lasciati fuori.`) : '' };
    },
  },
  sumup: {
    tabella: 'albatros_sumup', chiave: 'riferimento', titolo: 'pagamenti SumUp', uno: 'pagamento', tanti: 'pagamenti',
    leggi: (buffer) => {
      const { transazioni, escluse } = leggiSumup(new TextDecoder('utf-8').decode(buffer));
      return { righe: transazioni, totale: transazioni.reduce((t, x) => t + Number(x.importo), 0), nota: 'incassato col POS',
        fuori: escluse ? `${escluse} ${escluse === 1 ? 'transazione non completata o non un pagamento lasciata fuori' : 'transazioni non completate o non pagamenti lasciate fuori'} (rimborsi, fallite, annullate).` : '' };
    },
  },
};
const tipoDelFile = (buffer) => {
  const testa = new TextDecoder('windows-1252').decode(buffer.slice(0, 400)).toLowerCase();
  if (testa.includes('id invio')) return 'corrispettivi';
  if (testa.includes('timestamp') && testa.includes('riferimento')) return 'sumup';
  return null;
};

function CaricaCorrispettivi({ user, onCaricati }) {
  const [anteprima, setAnteprima] = useState(null);
  const [inCorso, setInCorso] = useState(false);
  const [esito, setEsito] = useState(null);
  const inputFile = useRef(null);

  const scegliFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEsito(null);
    try {
      const buffer = await file.arrayBuffer();
      const tipo = tipoDelFile(buffer);
      if (!tipo) throw new Error('non è né il CSV dei corrispettivi né il transactions report di SumUp');
      const f = FILE[tipo];
      const letto = f.leggi(buffer);
      if (!letto.righe.length) throw new Error(`nessun ${f.uno} nel file`);
      const date = letto.righe.map(r => r.data).sort();
      const dal = date[0], al = date[date.length - 1];
      // Quelli già caricati si cercano per date, non per chiave: un report SumUp ne ha più di mille.
      const { data: presenti, error } = await leggiTutte(() => supabase.from(f.tabella).select(f.chiave).gte('data', dal).lte('data', al).order(f.chiave));
      if (error) throw error;
      const gia = new Set((presenti || []).map(p => p[f.chiave]));
      setAnteprima({ tipo, nome: file.name, ...letto, nuovi: letto.righe.filter(r => !gia.has(r[f.chiave])), dal, al });
    } catch (err) {
      alert(`Non riesco a leggere il file: ${err.message}`);
    }
  };

  const importa = async () => {
    const f = FILE[anteprima.tipo];
    setInCorso(true);
    try {
      const righe = anteprima.nuovi.map(r => ({ ...r, caricato_da: user.id }));
      for (let i = 0; i < righe.length; i += 500) {
        const { error } = await supabase.from(f.tabella).upsert(righe.slice(i, i + 500), { onConflict: f.chiave, ignoreDuplicates: true });
        if (error) throw error;
      }
      setEsito(`${righe.length} ${righe.length === 1 ? f.uno : f.tanti} ${righe.length === 1 ? 'caricato' : 'caricati'}.`);
      setAnteprima(null);
      onCaricati();
    } catch (err) {
      alert(`Errore nell'importazione: ${err.message}`);
    } finally {
      setInCorso(false);
    }
  };

  const a = anteprima;
  const f = a && FILE[a.tipo];
  return (
    <div className="albatros-card">
      <div className="albatros-testata" style={{ alignItems: 'center' }}>
        <div style={{ flex: '1 1 300px' }}>
          <div className="albatros-titolo" style={{ fontWeight: 700, color: '#0f172a' }}>Carica corrispettivi e SumUp</div>
          <p className="albatros-nota" style={{ marginTop: '4px' }}>Il CSV dei dati rilevati dal registratore (Fatture e Corrispettivi) o il transactions report CSV di SumUp: il tipo lo riconosco da solo. Puoi ricaricare anche periodi già caricati: entra solo quello che manca.</p>
        </div>
        <input ref={inputFile} type="file" accept=".csv,text/csv" onChange={scegliFile} style={{ display: 'none' }} />
        <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={() => inputFile.current?.click()}>Scegli il file…</button>
      </div>
      {a && (
        <div style={{ marginTop: '14px', padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#f8fafc', fontSize: '0.88rem' }}>
          <div><strong>{a.nome}</strong> · {f.titolo} · giornate dal {formattaDataGGMMAAAA(a.dal)} al {formattaDataGGMMAAAA(a.al)}</div>
          <div style={{ marginTop: '4px' }}>
            {a.righe.length} {f.tanti}: <strong>{a.nuovi.length} {a.nuovi.length === 1 ? 'nuovo' : 'nuovi'}</strong>, {a.righe.length - a.nuovi.length} già caricati. Nel file {euro(a.totale)} ({a.nota}).
            {a.fuori && <> {a.fuori}</>}
          </div>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '10px' }}>
            <button type="button" className="btn-outline-annulla albatros-bottone" disabled={inCorso} onClick={() => setAnteprima(null)}>Annulla</button>
            <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso || a.nuovi.length === 0} onClick={importa}>{a.nuovi.length ? `Carica ${a.nuovi.length} ${a.nuovi.length === 1 ? f.uno : f.tanti}` : 'Niente di nuovo'}</button>
          </div>
        </div>
      )}
      {esito && <p className="albatros-nota" style={{ marginTop: '10px', color: '#166534' }}>{esito}</p>}
    </div>
  );
}

function Corrispettivi({ user }) {
  const [periodo, setPeriodo] = useState(periodoIniziale);
  const [dati, setDati] = useState({ corrispettivi: [], chiusure: [], righe: [], acconti: [], copertura: null, sumup: [], coperturaSumup: null });
  const [mancaSumup, setMancaSumup] = useState(false);
  const [mancaTabella, setMancaTabella] = useState(null);
  const [soloDaGuardare, setSoloDaGuardare] = useState(false);
  const [aperta, setAperta] = useState(null);
  const [da, al] = intervalloPeriodo(periodo);

  const carica = async () => {
    const { data: corrispettivi, error } = await supabase.from('albatros_corrispettivi').select('*').gte('data', da).lte('data', al).order('rilevato_il');
    if (error) { setMancaTabella(error.message); return; }
    setMancaTabella(null);
    // Le date coperte da tutti i CSV caricati: fuori da lì un incasso senza corrispettivo non è un errore.
    const [{ data: primo }, { data: ultimo }] = await Promise.all([
      supabase.from('albatros_corrispettivi').select('data').order('data').limit(1),
      supabase.from('albatros_corrispettivi').select('data').order('data', { ascending: false }).limit(1),
    ]);
    const { data: chiusure } = await leggiTutte(() => supabase.from('albatros_chiusure').select('*').gte('data', da).lte('data', al).order('id'));
    const { data: righe } = chiusure?.length
      ? await leggiTutte(() => supabase.from('albatros_righe').select('*').in('chiusura_id', chiusure.map(c => c.id)).order('id'))
      : { data: [] };
    // I pagamenti SumUp, se la tabella c'è (sql/albatros_sumup.sql), con le date coperte dai report.
    const { data: sumup, error: erroreSumup } = await leggiTutte(() => supabase.from('albatros_sumup').select('data, importo, commissione').gte('data', da).lte('data', al).order('riferimento'));
    setMancaSumup(!!erroreSumup);
    const [{ data: primoSumup }, { data: ultimoSumup }] = erroreSumup ? [{}, {}] : await Promise.all([
      supabase.from('albatros_sumup').select('data').order('data').limit(1),
      supabase.from('albatros_sumup').select('data').order('data', { ascending: false }).limit(1),
    ]);
    const { data: acconti } = await supabase.from('albatros_acconti').select('*').gte('data_riferimento', da).lte('data_riferimento', al).eq('stato', 'confermato');
    setDati({ corrispettivi: corrispettivi || [], chiusure: chiusure || [], righe: righe || [], acconti: acconti || [],
      copertura: primo?.[0] ? { dal: primo[0].data, al: ultimo[0].data } : null,
      sumup: sumup || [], coperturaSumup: primoSumup?.[0] ? { dal: primoSumup[0].data, al: ultimoSumup[0].data } : null });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { carica(); }, [da, al]);

  const giorni = useMemo(() => confrontoCorrispettivi(dati), [dati]);
  const totali = useMemo(() => {
    const confrontabili = giorni.filter(g => g.corrispettivo != null && g.incassato != null);
    return {
      registratore: r2(giorni.reduce((t, g) => t + (g.corrispettivo || 0), 0)),
      battuto: r2(confrontabili.reduce((t, g) => t + g.battuto, 0)),
      incassato: r2(confrontabili.reduce((t, g) => t + g.incassato, 0)),
      registratoreConfrontabile: r2(confrontabili.reduce((t, g) => t + g.corrispettivo, 0)),
      daGuardare: giorni.filter(g => DA_GUARDARE.has(g.esito)).length,
      confrontabili: confrontabili.length,
    };
  }, [giorni]);
  const visibili = soloDaGuardare ? giorni.filter(g => DA_GUARDARE.has(g.esito)) : giorni;
  // POS, contanti e acconti di una giornata chiusa: gli acconti sono quello che resta dell'incassato.
  const pos = (g) => (g.incassato == null ? null : r2(g.chiusura.pos));
  const contanti = (g) => (g.incassato == null ? null : r2(g.chiusura.contanti));
  const acconti = (g) => (g.incassato == null ? null : r2(g.incassato - pos(g) - contanti(g)));
  // La colonna degli acconti solo se nel periodo ce n'è almeno uno.
  const conAcconti = visibili.some(g => acconti(g) > 0);
  // La colonna SumUp quando ci sono report caricati per il periodo.
  const conSumup = visibili.some(g => g.sumup != null);
  const importoO = (n) => (n == null ? '—' : euro(n));

  // Le giornate che si vedono (periodo e filtro compresi), dalla più vecchia, coi numeri come numeri
  // così in Excel si sommano; in un secondo foglio i singoli invii del registratore.
  const esporta = () => {
    const vuotoO = (n) => (n == null ? null : r2(n));
    const giornate = [...visibili].reverse().map(g => ({
      Giorno: giornoSettimana(g.data),
      Data: formattaDataGGMMAAAA(g.data),
      'Registratore (IVA compresa)': vuotoO(g.corrispettivo),
      Imponibile: g.invii.length ? r2(g.invii.reduce((t, i) => t + Number(i.ammontare), 0)) : null,
      IVA: g.invii.length ? r2(g.invii.reduce((t, i) => t + Number(i.imposta), 0)) : null,
      Battuto: g.chiusura ? r2(g.battuto) : null,
      'Diff. battuto': g.chiusura ? vuotoO(g.diffBattuto) : null,
      POS: vuotoO(pos(g)),
      SumUp: vuotoO(g.sumup),
      'Diff. POS − SumUp': vuotoO(g.diffPos),
      'Commissioni SumUp': g.sumup == null ? null : r2(g.commissioni || 0),
      Contanti: vuotoO(contanti(g)),
      Acconti: vuotoO(acconti(g)),
      Incassato: vuotoO(g.incassato),
      'Diff. incassato': vuotoO(g.diffIncassato),
      Esito: ESITI[g.esito].testo,
    }));
    const invii = [...visibili].reverse().flatMap(g => g.invii.map(i => ({
      Giornata: formattaDataGGMMAAAA(g.data),
      'Id invio': i.id_invio,
      Matricola: i.matricola || '',
      Rilevazione: `${formattaDataGGMMAAAA(i.rilevato_il.slice(0, 10))} ${i.rilevato_il.slice(11, 19)}`,
      Trasmissione: i.trasmesso_il ? `${formattaDataGGMMAAAA(i.trasmesso_il.slice(0, 10))} ${i.trasmesso_il.slice(11, 19)}` : '',
      Imponibile: r2(i.ammontare),
      IVA: r2(i.imposta),
      Totale: lordoCorrispettivo(i),
      'Inattività': i.inattivo_da ? formattaDataGGMMAAAA(i.inattivo_da.slice(0, 10)) : '',
    })));
    const nome = periodo.tipo === 'settimana' ? `settimana_dal_${formattaDataGGMMAAAA(da).replaceAll('/', '-')}` : periodo.tipo === 'anno' ? periodo.anno : periodo.mese;
    scaricaExcel(`Albatros_corrispettivi_${nome}${soloDaGuardare ? '_da_guardare' : ''}`, [{ nome: 'Confronto', righe: giornate }, { nome: 'Invii del registratore', righe: invii }]);
  };

  if (mancaTabella) {
    return <p className="albatros-avviso">Manca la tabella dei corrispettivi: esegui <strong>sql/albatros_corrispettivi.sql</strong> nell'SQL Editor di Supabase. ({mancaTabella})</p>;
  }
  return (
    <div className="albatros-pagina no-print">
      <CaricaCorrispettivi user={user} onCaricati={carica} />
      {mancaSumup && <p className="albatros-avviso">Per il confronto con SumUp esegui <strong>sql/albatros_sumup.sql</strong> nell'SQL Editor di Supabase.</p>}
      <div className="albatros-card">
        <div className="albatros-testata">
          <FiltroPeriodo periodo={periodo} onChange={setPeriodo} />
          <button type="button" className="btn-outline-annulla albatros-bottone" style={{ marginLeft: 'auto', alignSelf: 'flex-end', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            disabled={visibili.length === 0} onClick={esporta} title="Scarica in Excel le giornate che vedi, con i singoli invii del registratore">
            <Icona nome="excel" size={16} style={{ marginRight: 0 }} />Excel
          </button>
        </div>
        <div className="albatros-cifre">
          <div className="albatros-cifra-saldo"><span>Registratore {dicituraPeriodo(periodo, 'del')}</span><strong>{euro(totali.registratore)}</strong><small>corrispettivi, IVA compresa</small></div>
          <div><span>Battuto nell'app</span><strong>{euro(totali.battuto)}</strong><small style={stileDifferenza(r2(totali.battuto - totali.registratoreConfrontabile))}>{differenza(r2(totali.battuto - totali.registratoreConfrontabile))} sul registratore</small></div>
          <div><span>Incassato nell'app</span><strong>{euro(totali.incassato)}</strong><small style={stileDifferenza(r2(totali.incassato - totali.registratoreConfrontabile))}>{differenza(r2(totali.incassato - totali.registratoreConfrontabile))} sul registratore</small></div>
          <div><span>Giornate da guardare</span><strong style={totali.daGuardare ? { color: '#b91c1c' } : undefined}>{totali.daGuardare}</strong><small>su {giorni.length} nel periodo</small></div>
        </div>
        <p className="albatros-nota" style={{ marginTop: '8px' }}>
          Battuto e incassato sommano solo le {totali.confrontabili} giornate chiuse che hanno anche il corrispettivo. Una giornata torna se battuto e incassato sono entro {euro(TOLLERANZA_CORRISPETTIVI)} dal registratore.
          {dati.copertura && <> Corrispettivi caricati: giornate dal {formattaDataGGMMAAAA(dati.copertura.dal)} al {formattaDataGGMMAAAA(dati.copertura.al)}.</>}
          {dati.coperturaSumup && <> SumUp caricato: dal {formattaDataGGMMAAAA(dati.coperturaSumup.dal)} al {formattaDataGGMMAAAA(dati.coperturaSumup.al)}; se il POS di una giornata è diverso da SumUp, la giornata non torna.</>}
        </p>

        <label className="albatros-nota" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '8px', cursor: 'pointer' }}>
          <input type="checkbox" checked={soloDaGuardare} onChange={(e) => setSoloDaGuardare(e.target.checked)} /> Solo le giornate da guardare
        </label>

        {visibili.length === 0 ? (
          <p className="albatros-nota">{giorni.length ? 'Tutte le giornate del periodo tornano.' : 'Nessuna giornata e nessun corrispettivo nel periodo.'}</p>
        ) : (
          <div style={{ overflowX: 'auto', marginTop: '10px' }}>
            <table className="albatros-tabella tabella-schede">
              <thead>
                <tr><th>Giornata</th><th className="num">Registratore</th><th className="num">Battuto</th><th className="num">Diff.</th><th className="num">POS</th>{conSumup && <th className="num" title="I pagamenti del report SumUp, e la differenza col POS scritto nella giornata">SumUp</th>}<th className="num">Contanti</th>{conAcconti && <th className="num">Acconti</th>}<th className="num">Incassato</th><th className="num">Diff.</th><th>Esito</th></tr>
              </thead>
              <tbody>
                {visibili.map(g => {
                  const e = ESITI[g.esito];
                  const dettaglio = aperta === g.data;
                  return [
                    <tr key={g.data} onClick={() => setAperta(dettaglio ? null : g.data)} style={{ cursor: 'pointer' }}>
                      <td className="sk-titolo"><strong>{formattaDataGGMMAAAA(g.data)}</strong> <span className="albatros-tenue">{giornoSettimana(g.data)}</span></td>
                      <td className="num sk-mezzo" data-etichetta="Registratore">{g.corrispettivo == null ? '—' : euro(g.corrispettivo)}</td>
                      <td className="num sk-mezzo" data-etichetta="Battuto">{g.chiusura ? euro(g.battuto) : '—'}</td>
                      <td className="num sk-mezzo" data-etichetta="Diff. battuto" style={stileDifferenza(g.diffBattuto)}>{differenza(g.chiusura ? g.diffBattuto : null)}</td>
                      <td className="num sk-mezzo" data-etichetta="POS">{importoO(pos(g))}</td>
                      {conSumup && (
                        <td className="num sk-mezzo" data-etichetta="SumUp">
                          {importoO(g.sumup)}
                          {g.diffPos != null && Math.abs(g.diffPos) > TOLLERANZA_CORRISPETTIVI && <div style={{ ...stileDifferenza(g.diffPos), fontSize: '0.75rem' }} title="POS scritto nella giornata meno SumUp">POS {differenza(g.diffPos)}</div>}
                        </td>
                      )}
                      <td className="num sk-mezzo" data-etichetta="Contanti">{importoO(contanti(g))}</td>
                      {conAcconti && <td className="num sk-mezzo" data-etichetta="Acconti">{acconti(g) ? euro(acconti(g)) : '—'}</td>}
                      <td className="num sk-mezzo" data-etichetta="Incassato">{g.incassato == null ? '—' : euro(g.incassato)}</td>
                      <td className="num sk-mezzo" data-etichetta="Diff. incassato" style={stileDifferenza(g.diffIncassato)}>{differenza(g.diffIncassato)}</td>
                      <td className="sk-mezzo" data-etichetta="Esito"><span className={`albatros-badge mini ${e.classe}`} title={e.spiega}>{e.testo}</span></td>
                    </tr>,
                    dettaglio && (
                      <tr key={`${g.data}-d`} style={{ cursor: 'default' }}>
                        <td colSpan={9 + (conAcconti ? 1 : 0) + (conSumup ? 1 : 0)} style={{ background: '#f8fafc', fontSize: '0.84rem' }}>
                          {e.spiega && <div style={{ marginBottom: '4px' }}>{e.spiega}</div>}
                          {g.sumup != null && (
                            <div style={{ marginBottom: '4px' }}>
                              SumUp: {g.transazioni} {g.transazioni === 1 ? 'pagamento' : 'pagamenti'} per {euro(g.sumup)}{g.commissioni ? <span className="albatros-tenue"> · commissioni {euro(g.commissioni)}</span> : null}
                              {g.diffPos != null && <> · POS scritto nella giornata {euro(pos(g))}{Math.abs(g.diffPos) > TOLLERANZA_CORRISPETTIVI && <strong style={{ color: '#b91c1c' }}> ({differenza(g.diffPos)})</strong>}</>}
                            </div>
                          )}
                          {g.invii.length === 0 ? <div className="albatros-tenue">Nessun invio del registratore.</div> : g.invii.map(i => (
                            <div key={i.id_invio}>
                              Invio {i.id_invio} · chiusura del {formattaDataGGMMAAAA(i.rilevato_il.slice(0, 10))} alle {i.rilevato_il.slice(11, 16)}
                              {' · '}{euro(i.ammontare)} + IVA {euro(i.imposta)} = <strong>{euro(lordoCorrispettivo(i))}</strong>
                              {i.inattivo_da && <span className="albatros-tenue"> · periodo di inattività {formattaDataGGMMAAAA(i.inattivo_da.slice(0, 10))}</span>}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default Corrispettivi
