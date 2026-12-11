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
// Entrate, il POS scritto nelle giornate dell'app e i pagamenti SumUp, giorno per giorno: devono
// coincidere. Il CSV si scarica da Fatture e Corrispettivi, il report da SumUp, e si caricano qui:
// si salvano, e ricaricarli non duplica. Lo carica chi vede la vista. Le regole in registratore.js.
// ============================================================

const ESITI = {
  ok: { testo: 'Torna', classe: 'chiusa' },
  differenza: { testo: 'Non torna', classe: 'oltre' },
  contanti: { testo: 'Contanti al registratore', classe: 'da-specificare', spiega: 'POS e SumUp coincidono: quello che il registratore ha in più sono contanti battuti allo scontrino.' },
  'correggi-pos': { testo: "Correggi il POS nell'app", classe: 'da-specificare', spiega: "Registratore e SumUp coincidono: va corretto solo il POS scritto nella giornata dell'app." },
  'manca-app': { testo: "Manca nell'app", classe: 'oltre', spiega: "Il registratore o SumUp hanno incassato, ma nell'app la giornata non c'è." },
  'manca-rt': { testo: 'Manca il corrispettivo', classe: 'oltre', spiega: "Nella giornata c'è un POS, ma il registratore non ha trasmesso niente." },
  aperta: { testo: 'Giornata non chiusa', classe: 'aperta', spiega: "La giornata nell'app non è ancora chiusa: il POS non c'è." },
  'centro-chiuso': { testo: 'Centro chiuso', classe: '' },
  'non-caricato': { testo: 'CSV non caricato', classe: '', spiega: 'Questa giornata è fuori dalle date dei CSV caricati.' },
};
const DA_GUARDARE = new Set(['differenza', 'contanti', 'correggi-pos', 'manca-app', 'manca-rt', 'aperta']);
const giornoSettimana = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'short' });
const differenza = (d) => (d == null ? '—' : d === 0 ? '0' : `${d > 0 ? '+' : '−'}${euro(Math.abs(d))}`);
// Sotto il Δ, in grigio, quello che si è spostato a cavallo della mezzanotte e si compensa col giorno accanto.
const Mezzanotte = ({ d }) => (d ? <div style={{ color: '#64748b', fontWeight: 400, fontSize: '0.72rem' }} title="Spostato a cavallo della mezzanotte: si compensa col giorno accanto, non è nel Δ">☾ {differenza(d)}</div> : null);
// I Δ si leggono dal registratore: registratore − POS, registratore − SumUp (nel calcolo sono al contrario).
// Positivo (il registratore ha di più) in arancio, negativo (ha di meno) in blu.
const dalRegistratore = (d) => (d == null ? null : r2(0 - d));
const stileDifferenza = (d) => (d == null || Math.abs(d) <= TOLLERANZA_CORRISPETTIVI ? { color: '#64748b' }
  : { color: d > 0 ? '#c2410c' : '#1d4ed8', fontWeight: 600 });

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
  const [dati, setDati] = useState({ corrispettivi: [], chiusure: [], copertura: null, sumup: [], coperturaSumup: null });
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
    // I pagamenti SumUp, se la tabella c'è (sql/albatros_sumup.sql), con le date coperte dai report.
    const { data: sumup, error: erroreSumup } = await leggiTutte(() => supabase.from('albatros_sumup').select('data, eseguito_il, importo, commissione').gte('data', da).lte('data', al).order('riferimento'));
    setMancaSumup(!!erroreSumup);
    const [{ data: primoSumup }, { data: ultimoSumup }] = erroreSumup ? [{}, {}] : await Promise.all([
      supabase.from('albatros_sumup').select('data').order('data').limit(1),
      supabase.from('albatros_sumup').select('data').order('data', { ascending: false }).limit(1),
    ]);
    setDati({ corrispettivi: corrispettivi || [], chiusure: chiusure || [],
      copertura: primo?.[0] ? { dal: primo[0].data, al: ultimo[0].data } : null,
      sumup: sumup || [], coperturaSumup: primoSumup?.[0] ? { dal: primoSumup[0].data, al: ultimoSumup[0].data } : null });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { carica(); }, [da, al]);

  const giorni = useMemo(() => confrontoCorrispettivi(dati), [dati]);
  // I totali sulle sole giornate in cui ci sono tutti e due i numeri da confrontare.
  const totali = useMemo(() => {
    const conPos = giorni.filter(g => g.diffPos != null);
    const conSumup = giorni.filter(g => g.diffSumup != null);
    const somma = (lista, campo) => r2(lista.reduce((t, g) => t + g[campo], 0));
    return {
      registratore: r2(giorni.reduce((t, g) => t + (g.registratore || 0), 0)),
      pos: somma(conPos, 'pos'), diffPos: somma(conPos, 'diffPos'), giorniPos: conPos.length,
      sumup: somma(conSumup, 'sumup'), diffSumup: somma(conSumup, 'diffSumup'), giorniSumup: conSumup.length,
      daGuardare: giorni.filter(g => DA_GUARDARE.has(g.esito)).length,
    };
  }, [giorni]);
  const visibili = soloDaGuardare ? giorni.filter(g => DA_GUARDARE.has(g.esito)) : giorni;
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
      'Registratore (IVA compresa)': vuotoO(g.registratore),
      Imponibile: g.invii.length ? r2(g.invii.reduce((t, i) => t + Number(i.ammontare), 0)) : null,
      IVA: g.invii.length ? r2(g.invii.reduce((t, i) => t + Number(i.imposta), 0)) : null,
      POS: vuotoO(g.pos),
      'Registratore − POS': vuotoO(dalRegistratore(g.diffPos)),
      'Registratore − POS spostato a mezzanotte': dalRegistratore(g.mezzanottePos) || null,
      'POS da correggere nell\'app': g.correzionePos || null,
      SumUp: vuotoO(g.sumup),
      'Registratore − SumUp': vuotoO(dalRegistratore(g.diffSumup)),
      'Registratore − SumUp spostato a mezzanotte': dalRegistratore(g.mezzanotteSumup) || null,
      'Commissioni SumUp': g.sumup == null ? null : r2(g.commissioni),
      'SumUp dopo mezzanotte (della serata prima)': g.sumup == null ? null : r2(g.notte),
      'SumUp dopo mezzanotte del giorno dopo (di questa serata)': g.sumup == null ? null : r2(g.notteDopo),
      'SumUp per serata': vuotoO(g.posAtteso),
      'Registratore per serata': vuotoO(g.registratoreSerata),
      'Contanti battuti al registratore': g.contantiBattuti || null,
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
          <div><span>POS nell'app</span><strong>{euro(totali.pos)}</strong><small style={stileDifferenza(dalRegistratore(totali.diffPos))}>registratore − POS: {differenza(dalRegistratore(totali.diffPos))}</small></div>
          {dati.coperturaSumup && <div><span>SumUp</span><strong>{euro(totali.sumup)}</strong><small style={stileDifferenza(dalRegistratore(totali.diffSumup))}>registratore − SumUp: {differenza(dalRegistratore(totali.diffSumup))}</small></div>}
          <div><span>Giornate da guardare</span><strong style={totali.daGuardare ? { color: '#b91c1c' } : undefined}>{totali.daGuardare}</strong><small>su {giorni.length} nel periodo</small></div>
        </div>
        <p className="albatros-nota" style={{ marginTop: '8px' }}>
          Registratore, POS scritto nella giornata e SumUp devono coincidere{TOLLERANZA_CORRISPETTIVI ? <> (entro {euro(TOLLERANZA_CORRISPETTIVI)})</> : <> al centesimo</>}: se uno dei due si scosta dal registratore, la giornata è da guardare. Registratore e SumUp stanno alla data contabile, il POS dell'app alla serata: quello pagato con SumUp dopo mezzanotte nell'app è della serata prima, e se lo scostamento è solo quello la giornata torna (☾). I Δ sono registratore − POS e registratore − SumUp: in arancio se il registratore ha di più, in blu se ha di meno. Le differenze nei riquadri sommano solo le giornate che hanno tutti e due i numeri ({totali.giorniPos} col POS{dati.coperturaSumup ? `, ${totali.giorniSumup} con SumUp` : ''}).
          {dati.copertura && <> Corrispettivi caricati: giornate dal {formattaDataGGMMAAAA(dati.copertura.dal)} al {formattaDataGGMMAAAA(dati.copertura.al)}.</>}
          {dati.coperturaSumup && <> SumUp caricato: dal {formattaDataGGMMAAAA(dati.coperturaSumup.dal)} al {formattaDataGGMMAAAA(dati.coperturaSumup.al)}.</>}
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
                <tr><th>Giornata</th><th className="num">Registratore</th><th className="num" title="Il POS scritto nella giornata dell'app">POS</th><th className="num" title="Registratore meno POS: in arancio se il registratore ha di più, in blu se ha di meno">Δ POS</th>{conSumup && <><th className="num" title="I pagamenti del report SumUp">SumUp</th><th className="num" title="Registratore meno SumUp: in arancio se il registratore ha di più, in blu se ha di meno">Δ SumUp</th></>}<th className="num" title="Di quanto va cambiato il POS scritto nella giornata dell'app">POS da correggere</th><th>Esito</th></tr>
              </thead>
              <tbody>
                {visibili.map(g => {
                  const e = ESITI[g.esito];
                  const dettaglio = aperta === g.data;
                  return [
                    <tr key={g.data} onClick={() => setAperta(dettaglio ? null : g.data)} style={{ cursor: 'pointer' }}>
                      <td className="sk-titolo"><strong>{formattaDataGGMMAAAA(g.data)}</strong> <span className="albatros-tenue">{giornoSettimana(g.data)}</span></td>
                      <td className="num sk-mezzo" data-etichetta="Registratore">{importoO(g.registratore)}</td>
                      <td className="num sk-mezzo" data-etichetta="POS">{importoO(g.pos)}</td>
                      <td className="num sk-mezzo" data-etichetta="Δ POS" style={stileDifferenza(dalRegistratore(g.diffPos))}>{differenza(dalRegistratore(g.diffPos))}<Mezzanotte d={dalRegistratore(g.mezzanottePos)} /></td>
                      {conSumup && <>
                        <td className="num sk-mezzo" data-etichetta="SumUp">{importoO(g.sumup)}</td>
                        <td className="num sk-mezzo" data-etichetta="Δ SumUp" style={stileDifferenza(dalRegistratore(g.diffSumup))}>{differenza(dalRegistratore(g.diffSumup))}<Mezzanotte d={dalRegistratore(g.mezzanotteSumup)} /></td>
                      </>}
                      <td className="num sk-mezzo" data-etichetta="POS da correggere">{g.correzionePos ? <span className="albatros-badge mini da-specificare" title={`Da ${euro(g.pos)} a ${euro(g.obiettivoPos)}`}>{differenza(g.correzionePos)}</span> : <span className="albatros-tenue">—</span>}</td>
                      <td className="sk-mezzo" data-etichetta="Esito"><span className={`albatros-badge mini ${e.classe}`} title={e.spiega}>{e.testo}</span></td>
                    </tr>,
                    dettaglio && (
                      <tr key={`${g.data}-d`} style={{ cursor: 'default' }}>
                        <td colSpan={6 + (conSumup ? 2 : 0)} style={{ background: '#f8fafc', fontSize: '0.84rem' }}>
                          {e.spiega && <div style={{ marginBottom: '4px' }}>{e.spiega}{g.esito === 'correggi-pos' && <> Da {euro(g.pos)} a <strong>{euro(g.obiettivoPos)}</strong>.</>}{g.esito === 'contanti' && <> Contanti battuti: <strong>{euro(g.contantiBattuti)}</strong>, su {euro(g.chiusura.contanti)} di contanti dichiarati.</>}
                          {g.esito === 'differenza' && g.contantiBattuti > 0 && <> POS e SumUp coincidono, ma il registratore ha {euro(g.contantiBattuti)} in più: più dei contanti dichiarati ({euro(g.chiusura.contanti)}).</>}</div>}
                          {(g.notte > 0 || g.notteDopo > 0 || g.registratoreSerata !== g.registratore) && (
                            <div style={{ marginBottom: '4px' }}>
                              ☾ Dopo mezzanotte (data contabile del giorno dopo, nell'app nella serata prima):
                              {g.notteDopo > 0 && <> questa serata comprende <strong>{euro(g.notteDopo)}</strong> pagati con SumUp dopo mezzanotte, che registratore e SumUp hanno al giorno dopo.</>}
                              {g.notte > 0 && <> {euro(g.notte)} pagati con SumUp fra mezzanotte e le 5 di questo giorno sono della serata prima.</>}
                              {g.registratoreSerata != null && g.registratoreSerata !== g.registratore && <> Registratore per serata, con le chiusure fatte fra mezzanotte e le 5: <strong>{euro(g.registratoreSerata)}</strong>.</>}
                              {g.posAtteso != null && <> SumUp per serata: <strong>{euro(g.posAtteso)}</strong>.</>}
                            </div>
                          )}
                          {g.sumup != null && (
                            <div style={{ marginBottom: '4px' }}>
                              SumUp: {g.transazioni} {g.transazioni === 1 ? 'pagamento' : 'pagamenti'} per {euro(g.sumup)}{g.commissioni ? <span className="albatros-tenue"> · commissioni {euro(g.commissioni)}</span> : null}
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
