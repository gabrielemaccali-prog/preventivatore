import { useState, useEffect, useRef, useMemo } from 'react'
import { supabase } from '../../lib/supabaseClient'
import Icona from '../../components/Icona'
import { formattaDataGGMMAAAA } from '../../lib/utils'
import {
  alberoCategorie, posizioniAlbero, nomeCategoria, conSottocategorie, idCategoriaScelta, num, r2, euro, giornataDiLavoro, aggiungiGiorni,
  quadratura, forseChiusuraDiIeri, fondoProposto, fondoDaSpecificare, chiusuraModificabile, cassaScrivibile, composizioneCorreggibile, aggiuntaConsentita, sommaRighe, totaleRiga, rigaDaIncrementare, vociFrequenti, voceDiNome,
  accontiConfermati, composizioneDaCopiare, voceComposta, giornateNonChiuse,
} from './calcolo'
import SceltaCategoria from './SceltaCategoria'
import Acconti from './Acconti'
import IconaCategoria from './IconaCategoria'

// ============================================================
// La giornata del centro (scheda Giornata; l'elenco delle chiusure sta in StoricoChiusure).
// Durante la serata si toccano le voci del listino e si forma il
// "battuto", il preventivo di quanto dovrebbe esserci in cassa. A fine serata "Chiudi la giornata"
// apre la chiusura: si scrivono POS e contanti incassati (senza il fondo), si conferma il fondo cassa con cui
// si era partiti e si dice quanto se ne lascia per domani; il resto si ritira, ed è di Albatros. L'incasso
// si confronta col battuto e, se avanza un residuo, lo si può spiegare con altre voci.
//
// Finché la giornata è aperta la composizione si modifica liberamente. Chiusa, il totale è fissato
// da POS e contanti: si possono ancora aggiungere voci per spiegare il residuo, senza superarlo,
// ma togliere righe, correggere POS e contanti e riaprire (dalla scheda Chiusure) spetta
// all'amministratore.
//
// Gli acconti versati per questa giornata compaiono sotto il battuto: la voce si batte per intero,
// la sera si incassa il saldo, e l'acconto confermato chiude la differenza (entra nell'incassato,
// non nel POS né nei contanti).
//
// Scontrini multi (sql/albatros_feste_voci_composte.sql; nel database sono "feste"): uno scontrino
// multi raggruppa righe della giornata, per esempio quelle di una festa. "+ Scontrino multi"
// apre un overlay (FestaOverlay) in cui si scrivono il nome e le voci della festa; salvando, le voci
// diventano righe del battuto, raccolte sotto la festa: nel battuto si vede la festa col suo totale,
// e toccandola si apre il dettaglio; con la matita si riapre l'overlay per cambiarla. Sono righe come le altre: totali e statistiche non cambiano.
// Una voce composta (Merenda = Pizza + Coca Cola) si batte come le altre; sulla riga si copia la
// sua composizione, che le statistiche usano per dividere l'incasso.
// ============================================================

// I campi in euro sono testo con tastiera numerica: sul telefono la virgola è il separatore
// che viene naturale, e un input type="number" la rifiuta o la perde a seconda del browser.
const leggiImporto = (v) => {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? r2(n) : NaN;
};
const mostraImporto = (n) => (n == null ? '' : String(r2(n)).replace('.', ','));
const RIGA_VUOTA = { nome: '', quantita: '1', prezzo: '', categoria: null };
// Il giorno della settimana per esteso: "sabato".
const giornoSettimana = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long' });
const oraDi = (ts) => (ts ? new Date(ts).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

// Una voce scritta a mano: dal listino col suo prezzo, oppure nuova (entra nel listino).
// `onAggiungi` riceve { nome, quantita, prezzo, categoria } e risponde true se è andata.
function FormVoce({ listino, categorie, inCorso, onAggiungi, prezzoProposto }) {
  const [riga, setRiga] = useState(RIGA_VUOTA);
  const inputVoce = useRef(null);
  const voceScelta = voceDiNome(listino, riga.nome);
  const proposto = voceScelta ? mostraImporto(voceScelta.prezzo) : (prezzoProposto ?? '');
  const aggiungi = async () => {
    if (!riga.nome.trim()) { inputVoce.current?.focus(); return; }
    if (await onAggiungi({ ...riga, prezzo: riga.prezzo || (voceScelta ? '' : proposto) })) {
      setRiga(RIGA_VUOTA);
      inputVoce.current?.focus();
    }
  };
  return (
    <>
      <div className="albatros-form-riga">
        <label className="albatros-etichetta albatros-col-voce">Voce
          <input ref={inputVoce} type="text" list="albatros-voci" value={riga.nome} placeholder="Es. Caffè, Campo 1h"
            onChange={(e) => setRiga({ ...riga, nome: e.target.value })} className="albatros-campo" />
        </label>
        <label className="albatros-etichetta albatros-col-qta">Quantità
          <input type="text" inputMode="decimal" value={riga.quantita} onChange={(e) => setRiga({ ...riga, quantita: e.target.value })} className="albatros-campo albatros-importo" />
        </label>
        <label className="albatros-etichetta albatros-col-qta">Prezzo €
          <input type="text" inputMode="decimal" value={riga.prezzo} placeholder={proposto}
            className={`albatros-campo albatros-importo ${proposto && !riga.prezzo ? 'valore-proposto' : ''}`}
            onChange={(e) => setRiga({ ...riga, prezzo: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && aggiungi()} />
        </label>
        {riga.nome.trim() && !voceScelta && (
          <label className="albatros-etichetta albatros-col-qta">Categoria
            <SceltaCategoria categorie={categorie} tipo="listino" valore={riga.categoria} onChange={(v) => setRiga({ ...riga, categoria: v })} />
          </label>
        )}
        <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={aggiungi}>+ Aggiungi</button>
      </div>
      {riga.nome.trim() && !voceScelta && <p className="albatros-nota">"{riga.nome.trim()}" è una voce nuova: entrerà nel listino col prezzo che scrivi.</p>}
    </>
  );
}

// L'overlay di una festa: il nome e le voci, con quantità e prezzo. Le voci si cercano per nome; a
// campo vuoto si propongono le più usate. Salvando, onSalva riceve { nome, righe: [{ rigaId?,
// voce_id, quantita, prezzo }] } (rigaId per le righe che c'erano già) e risponde true se è andata.
function FestaOverlay({ festa, righeFesta, listino, frequenti, categorie, inCorso, onSalva, onChiudi }) {
  const [nome, setNome] = useState(festa?.nome || '');
  const [linee, setLinee] = useState(() => righeFesta.map(r => ({ rigaId: r.id, voce_id: r.voce_id, quantita: mostraImporto(r.quantita), prezzo: mostraImporto(r.prezzo) })));
  const [cerca, setCerca] = useState('');
  const voci = useMemo(() => new Map(listino.map(v => [v.id, v])), [listino]);
  const testo = cerca.trim().toLowerCase();
  const proposte = (testo ? listino.filter(v => v.attiva && v.nome.toLowerCase().includes(testo)).sort((a, b) => a.nome.localeCompare(b.nome)) : frequenti).slice(0, 12);
  const totale = r2(linee.reduce((t, l) => t + (leggiImporto(l.quantita) || 0) * (leggiImporto(l.prezzo) || 0), 0));

  // Toccare una voce già nella festa (allo stesso prezzo) ne aggiunge una.
  const aggiungi = (v) => {
    const i = linee.findIndex(l => l.voce_id === v.id && leggiImporto(l.prezzo) === r2(v.prezzo));
    if (i >= 0) cambia(i, 'quantita', mostraImporto((leggiImporto(linee[i].quantita) || 0) + 1));
    else setLinee([...linee, { voce_id: v.id, quantita: '1', prezzo: mostraImporto(v.prezzo) }]);
    setCerca('');
  };
  const cambia = (i, campo, valore) => setLinee(prima => prima.map((l, j) => (j === i ? { ...l, [campo]: valore } : l)));
  const piuMeno = (i, delta) => cambia(i, 'quantita', mostraImporto(Math.max(0, r2((leggiImporto(linee[i].quantita) || 0) + delta))));

  return (
    <div className="modal-form-backdrop" onClick={onChiudi}>
      <div className="modal-form-box albatros-overlay" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={onChiudi}>✕</button>
        <h3 style={{ margin: '0 0 12px 0', fontSize: '1.1rem', color: '#0f172a' }} className="albatros-con-icona"><Icona nome="spese" />{festa ? `Scontrino multi "${festa.nome}"` : 'Nuovo scontrino multi'}</h3>
        <label className="albatros-etichetta">Nome
          <input type="text" value={nome} autoFocus={!festa} placeholder="Es. Compleanno Marco, Torneo" onChange={(e) => setNome(e.target.value)} className="albatros-campo" />
        </label>

        <h4 className="albatros-titolo" style={{ margin: '16px 0 6px 0' }}>Voci dello scontrino</h4>
        {linee.length === 0 && <p className="albatros-nota" style={{ margin: 0 }}>Nessuna voce: cercale qui sotto.</p>}
        {linee.map((l, i) => {
          const v = voci.get(l.voce_id);
          const quantita = leggiImporto(l.quantita) || 0;
          return (
            <div key={l.rigaId ?? `n${i}`} className="albatros-riga albatros-festa-linea" style={{ opacity: quantita > 0 ? 1 : 0.5 }}>
              <div className="albatros-riga-testo">
                <strong className="albatros-con-icona"><IconaCategoria categoria={categorie.find(c => c.id === v?.categoria_id)} size={12} />{v?.nome || '?'}</strong>
                {quantita === 0 && <div className="albatros-tenue" style={{ fontSize: '0.74rem' }}>si toglie salvando</div>}
              </div>
              <div className="albatros-qta">
                <button type="button" className="btn-icon-action" onClick={() => piuMeno(i, -1)} aria-label="Una in meno">−</button>
                <input type="text" inputMode="decimal" value={l.quantita} onChange={(e) => cambia(i, 'quantita', e.target.value)} className="albatros-campo albatros-importo" style={{ width: '48px', height: '32px' }} aria-label="Quantità" />
                <button type="button" className="btn-icon-action" onClick={() => piuMeno(i, 1)} aria-label="Una in più">+</button>
              </div>
              <input type="text" inputMode="decimal" value={l.prezzo} onChange={(e) => cambia(i, 'prezzo', e.target.value)} className="albatros-campo albatros-importo" style={{ width: '70px', height: '32px' }} aria-label="Prezzo" title="Prezzo per unità" />
              <div className="albatros-riga-importo" style={{ minWidth: '64px', textAlign: 'right' }}>{euro(quantita * (leggiImporto(l.prezzo) || 0))}</div>
            </div>
          );
        })}

        <input type="search" value={cerca} placeholder="Cerca una voce da aggiungere…" onChange={(e) => setCerca(e.target.value)} className="albatros-campo" style={{ width: '100%', marginTop: '12px' }} />
        {!testo && proposte.length > 0 && <p className="albatros-nota" style={{ margin: '6px 0 0' }}>Le più usate:</p>}
        <div className="albatros-griglia-listino" style={{ marginTop: '6px' }}>
          {proposte.map(v => (
            <button key={v.id} type="button" className="albatros-tasto" onClick={() => aggiungi(v)}>
              <span className="albatros-tasto-nome">{v.nome}</span>
              <span className="albatros-tasto-prezzo"><IconaCategoria categoria={categorie.find(c => c.id === v.categoria_id)} size={12} />{euro(v.prezzo)}</span>
            </button>
          ))}
        </div>
        {testo && proposte.length === 0 && <p className="albatros-nota">Nessuna voce con "{cerca.trim()}". Una voce nuova si aggiunge prima dal battuto ("+ Voce non in griglia") o dal Listino.</p>}

        <div className="albatros-riepilogo-chiusura">
          <div className="albatros-voce-q totale"><span>Totale dello scontrino</span><span>{euro(totale)}</span></div>
        </div>
        <div style={{ display: 'flex', gap: '10px', marginTop: '16px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" className="btn-outline-annulla albatros-bottone" onClick={onChiudi}>Annulla</button>
          <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={() => onSalva({ nome, righe: linee })}><Icona nome="salva" />{festa ? 'Salva' : 'Crea lo scontrino'}</button>
        </div>
      </div>
    </div>
  );
}

// La data la tiene il modulo: la scheda Chiusure apre qui la giornata che si tocca nell'elenco.
function Giornata({ user, listino, ricaricaListino, categorie, utenti, puoCorreggere, data, setData }) {
  const [chiusura, setChiusura] = useState(null);
  // L'ultima chiusura prima di questa giornata con un fondo lasciato: da lì parte il fondo.
  const [precedente, setPrecedente] = useState(null);
  const [righe, setRighe] = useState([]);
  const [recenti, setRecenti] = useState([]);
  const [righeRecenti, setRigheRecenti] = useState([]);
  const [filtro, setFiltro] = useState(null);
  // La sottocategoria scelta sotto una categoria principale (id come stringa), o null = tutte.
  const [sottoFiltro, setSottoFiltro] = useState(null);
  const [cerca, setCerca] = useState('');
  const [altraVoce, setAltraVoce] = useState(false);
  // La chiusura in corso: null = overlay chiuso; altrimenti i valori scritti, salvati solo alla conferma.
  const [inChiusura, setInChiusura] = useState(null);
  // Il fondo cassa di una giornata già chiusa che non ce l'ha: null = finestra chiusa.
  const [inFondo, setInFondo] = useState(null);
  const [inCorso, setInCorso] = useState(false);
  // Gli acconti per questa giornata (vedi Acconti.jsx).
  const [accontiGiorno, setAccontiGiorno] = useState([]);
  // Finché sql/albatros_acconti.sql non è stato eseguito la tabella non c'è: niente riquadro.
  const [accontiMancanti, setAccontiMancanti] = useState(false);
  // Per aprire il nuovo acconto dal tasto nel battuto (vedi Acconti).
  const accontiAzioni = useRef(null);
  // Le feste della giornata; festeMancanti finché la tabella non c'è.
  const [feste, setFeste] = useState([]);
  const [festeMancanti, setFesteMancanti] = useState(false);
  // La festa nell'overlay: null = chiuso, { festa: null } = nuova, { festa } = da modificare.
  const [inFesta, setInFesta] = useState(null);
  // L'ultima voce toccata, per vederla subito nello scontrino e poterla annullare:
  // { rigaId, nome, prezzo, n } (n cambia a ogni tocco, per far ripartire l'evidenza). Sul telefono
  // lo scontrino è una barra in basso che si apre (scontrinoAperto).
  const [ultima, setUltima] = useState(null);
  const [scontrinoAperto, setScontrinoAperto] = useState(false);
  // Nel battuto una festa è una riga col totale; toccandola si apre il dettaglio delle sue voci.
  const [festeAperte, setFesteAperte] = useState(() => new Set());
  const apriChiudiFesta = (id) => setFesteAperte(prima => { const x = new Set(prima); if (x.has(id)) x.delete(id); else x.add(id); return x; });

  const caricaGiorno = async (giorno) => {
    const { data: ch } = await supabase.from('albatros_chiusure').select('*').eq('data', giorno).maybeSingle();
    const [rg, pr, ac, fe] = await Promise.all([
      ch ? supabase.from('albatros_righe').select('*').eq('chiusura_id', ch.id).order('id') : Promise.resolve({ data: [] }),
      supabase.from('albatros_chiusure').select('*').lt('data', giorno).not('fondo_lasciato', 'is', null)
        .order('data', { ascending: false }).limit(1).maybeSingle(),
      // Senza sql/albatros_acconti.sql la tabella non c'è: niente acconti, la giornata funziona lo stesso.
      supabase.from('albatros_acconti').select('*').eq('data_riferimento', giorno).order('id'),
      ch ? supabase.from('albatros_feste').select('*').eq('chiusura_id', ch.id).order('id') : supabase.from('albatros_feste').select('id').limit(0),
    ]);
    setFeste(ch ? (fe.data || []) : []);
    setFesteMancanti(!!fe.error);
    setAccontiGiorno(ac.data || []);
    setAccontiMancanti(!!ac.error);
    setChiusura(ch || null);
    setRighe(rg.data || []);
    setPrecedente(pr.data || null);
  };

  // Le ultime chiusure: servono per le voci più usate e per segnalare le giornate rimaste aperte.
  const caricaRecenti = async () => {
    const { data: ch } = await supabase.from('albatros_chiusure').select('*').order('data', { ascending: false }).limit(60);
    const elenco = ch || [];
    if (elenco.length === 0) { setRecenti([]); setRigheRecenti([]); return; }
    const { data: rg } = await supabase.from('albatros_righe').select('*').in('chiusura_id', elenco.map(c => c.id));
    const tutteRighe = rg || [];
    setRigheRecenti(tutteRighe);
    setRecenti(elenco.map(c => ({ chiusura: c, ...quadratura(c, tutteRighe.filter(r => r.chiusura_id === c.id)) })));
  };

  useEffect(() => { caricaGiorno(data); }, [data]);
  useEffect(() => { caricaRecenti(); }, []);

  const ricarica = async () => { await Promise.all([caricaGiorno(data), caricaRecenti()]); };

  const aperta = chiusuraModificabile(chiusura);
  const correggibile = composizioneCorreggibile(chiusura, puoCorreggere);
  const accontiDelGiorno = accontiConfermati(accontiGiorno, data);
  const accontiDaConfermare = accontiGiorno.filter(a => a.stato === 'atteso');
  const q = quadratura(chiusura, righe, accontiDelGiorno);
  const voci = useMemo(() => new Map(listino.map(v => [v.id, v])), [listino]);
  const frequenti = useMemo(() => vociFrequenti(righeRecenti, listino, 16), [righeRecenti, listino]);
  // Le giornate da chiudere: quelle iniziate e rimaste aperte, e i giorni dell'ultima settimana senza
  // chiusura (un giorno senza lavoro si segna "Centro chiuso").
  const giornateAperte = useMemo(() => {
    const oggi = giornataDiLavoro();
    const date = new Set(recenti.filter(g => !g.chiusura.chiusa_il && g.chiusura.data < oggi).map(g => g.chiusura.data));
    giornateNonChiuse(oggi, recenti.map(g => g.chiusura)).forEach(g => date.add(g.data));
    return [...date].sort();
  }, [recenti]);
  const centroChiuso = !!chiusura?.centro_chiuso;

  // La griglia: le voci attive, filtrate per "più usate", per categoria o per nome.
  // I pulsanti sono le categorie di primo livello: "Bar" mostra anche le voci delle sue
  // sottocategorie, e sotto compaiono le sottocategorie per restringere. Quando si vedono più
  // sottocategorie insieme (Tutte, o una principale) la griglia è divisa in sezioni, una per
  // sottocategoria, con le voci composte in una sezione loro in cima.
  const catListino = alberoCategorie(categorie, 'listino').filter(c => !c.gruppo || c.figlie.length);
  const categoriaDi = (voce) => categorie.find(c => c.id === voce?.categoria_id);
  const filtroAttivo = filtro ?? (frequenti.length > 0 ? 'frequenti' : 'tutte');
  const principaleScelta = catListino.find(c => String(c.id) === filtroAttivo) || null;
  const sottoScelta = principaleScelta?.figlie.find(f => String(f.id) === sottoFiltro) || null;
  const testoCerca = cerca.trim().toLowerCase();
  const sezioni = useMemo(() => {
    const posizione = posizioniAlbero(categorie, 'listino');
    const principaleScelta = alberoCategorie(categorie, 'listino').find(c => String(c.id) === filtroAttivo) || null;
    const sottoScelta = principaleScelta?.figlie.find(f => String(f.id) === sottoFiltro) || null;
    const radice = sottoScelta || principaleScelta;
    const ammesse = radice ? new Set(conSottocategorie(categorie, radice.id)) : null;
    // Una voce composta non ha categoria: sta sotto le categorie dei suoi componenti.
    const categorieDi = (v) => (voceComposta(v) ? v.componenti.map(c => voci.get(c.componente_id)?.categoria_id) : [v.categoria_id]);
    const pos = (v) => Math.min(...categorieDi(v).map(id => posizione.get(id) ?? 999));
    if (testoCerca) {
      const trovate = listino.filter(v => v.attiva && v.nome.toLowerCase().includes(testoCerca)).sort((a, b) => pos(a) - pos(b) || a.nome.localeCompare(b.nome));
      return [{ chiave: 'cerca', voci: trovate }];
    }
    if (filtroAttivo === 'frequenti') return [{ chiave: 'frequenti', voci: frequenti }];
    const base = listino.filter(v => v.attiva && (!ammesse || categorieDi(v).some(id => ammesse.has(id))))
      .sort((a, b) => pos(a) - pos(b) || a.nome.localeCompare(b.nome));
    if (sottoScelta || (principaleScelta && !principaleScelta.gruppo)) return [{ chiave: 'una', voci: base }];
    const perSezione = new Map();
    base.forEach(v => {
      const chiave = voceComposta(v) ? 'composte' : (v.categoria_id ?? 'senza');
      perSezione.set(chiave, [...(perSezione.get(chiave) || []), v]);
    });
    const nomeDi = (chiave) => (chiave === 'composte' ? 'Composte' : chiave === 'senza' ? 'Senza categoria' : nomeCategoria(categorie, chiave));
    const ordine = (chiave) => (chiave === 'composte' ? -1 : chiave === 'senza' ? 9999 : posizione.get(chiave) ?? 999);
    return [...perSezione.entries()].sort((a, b) => ordine(a[0]) - ordine(b[0]))
      .map(([chiave, elenco]) => ({ chiave, nome: nomeDi(chiave), categoria: categorie.find(c => c.id === chiave), voci: elenco }));
  }, [listino, voci, frequenti, categorie, filtroAttivo, sottoFiltro, testoCerca]);
  const quanteVoci = sezioni.reduce((t, x) => t + x.voci.length, 0);
  // Quante se ne sono già battute oggi (fuori dagli scontrini multi), da mostrare sul tasto.
  const battute = useMemo(() => {
    const m = new Map();
    righe.filter(r => r.festa_id == null).forEach(r => m.set(r.voce_id, r2((m.get(r.voce_id) || 0) + num(r.quantita))));
    return m;
  }, [righe]);
  const scegliFiltro = (id) => { setFiltro(id); setSottoFiltro(null); setCerca(''); };

  // La chiusura nasce alla prima cosa che si scrive per quel giorno. Se due telefoni la creano
  // insieme, il vincolo di unicità sulla data ne tiene una e l'altro la rilegge.
  const assicuraChiusura = async () => {
    if (chiusura) return chiusura;
    await supabase.from('albatros_chiusure').upsert([{ data, creato_da: user.id }], { onConflict: 'data', ignoreDuplicates: true });
    const { data: ch, error } = await supabase.from('albatros_chiusure').select('*').eq('data', data).single();
    if (error) { alert(`Non riesco ad aprire la giornata: ${error.message}`); return null; }
    setChiusura(ch);
    return ch;
  };

  // Le scritture vanno in fila: due tocchi rapidi sulla stessa voce devono diventare 2, non 1.
  const coda = useRef(Promise.resolve());
  const inAttesa = useRef(0);
  // Le righe come le vede la coda: un tocco in fila deve trovare la riga creata dal tocco prima.
  const righeAttuali = useRef(righe);
  useEffect(() => { righeAttuali.current = righe; }, [righe]);
  const esegui = (fn) => {
    inAttesa.current += 1;
    setInCorso(true);
    coda.current = coda.current
      .then(fn)
      .catch(err => alert(`Errore: ${err.message}`))
      .finally(() => { inAttesa.current -= 1; if (inAttesa.current === 0) setInCorso(false); });
    return coda.current;
  };

  // --- Battuto ---
  const oltreIlResiduo = (aggiunta) => {
    const battuto = sommaRighe(righeAttuali.current);
    if (aggiuntaConsentita(chiusura, battuto, aggiunta, accontiDelGiorno)) return false;
    alert(`La giornata è chiusa: si può specificare solo il residuo (${euro(Math.max(r2(quadratura(chiusura, [], accontiDelGiorno).incassato - battuto), 0))}), senza superarlo.`);
    return true;
  };

  // La composizione della voce, solo se c'è: senza lo script SQL la colonna non esiste.
  const extraRiga = (voce) => {
    const componenti = composizioneDaCopiare(voce);
    return componenti ? { componenti } : {};
  };

  // Un tocco su una voce aggiunge 1 alla riga uguale (stessa voce, stesso prezzo), o ne crea una.
  const toccaVoce = (voce) => esegui(async () => {
    if (oltreIlResiduo(voce.prezzo)) return;
    const esistente = rigaDaIncrementare(righeAttuali.current, voce);
    if (esistente) {
      const dopo = r2(num(esistente.quantita) + 1);
      const { error } = await supabase.from('albatros_righe').update({ quantita: dopo }).eq('id', esistente.id);
      if (error) { alert(`Errore: ${error.message}`); return; }
      righeAttuali.current = righeAttuali.current.map(r => (r.id === esistente.id ? { ...r, quantita: dopo } : r));
      setUltima({ rigaId: esistente.id, nome: voce.nome, prezzo: r2(voce.prezzo), n: Date.now() });
    } else {
      const ch = await assicuraChiusura();
      if (!ch) return;
      const { data: nuova, error } = await supabase.from('albatros_righe').insert([{ chiusura_id: ch.id, voce_id: voce.id, quantita: 1, prezzo: r2(voce.prezzo), ...extraRiga(voce), creato_da: user.id }]).select().single();
      if (error) { alert(`Errore: ${error.message}`); return; }
      righeAttuali.current = [...righeAttuali.current, nuova];
      setUltima({ rigaId: nuova.id, nome: voce.nome, prezzo: r2(voce.prezzo), n: Date.now() });
    }
    setRighe(righeAttuali.current);
  });

  // Annulla l'ultimo tocco: una in meno sulla riga, o la riga tolta se era l'unica.
  const annullaUltima = () => esegui(async () => {
    const riga = righeAttuali.current.find(r => r.id === ultima?.rigaId);
    setUltima(null);
    if (!riga) return;
    const dopo = r2(num(riga.quantita) - 1);
    const { error } = dopo > 0
      ? await supabase.from('albatros_righe').update({ quantita: dopo }).eq('id', riga.id)
      : await supabase.from('albatros_righe').delete().eq('id', riga.id);
    if (error) { alert(`Errore: ${error.message}`); return; }
    await caricaGiorno(data);
  });

  const aggiungiVoce = ({ nome: nomeScritto, quantita: q0, prezzo: p0, categoria }) => new Promise(risolvi => esegui(async () => {
    const nome = nomeScritto.trim().replace(/\s+/g, ' ');
    const quantita = leggiImporto(q0);
    if (!quantita || quantita <= 0) { alert('Quantità non valida.'); return risolvi(false); }
    let voce = voceDiNome(listino, nome);
    const prezzoScritto = leggiImporto(p0);
    if (Number.isNaN(prezzoScritto) || (prezzoScritto != null && prezzoScritto < 0)) { alert('Prezzo non valido.'); return risolvi(false); }
    const prezzo = prezzoScritto ?? (voce ? r2(voce.prezzo) : null);
    if (prezzo == null) { alert(`"${nome}" non è ancora nel listino: scrivi il prezzo.`); return risolvi(false); }
    if (!voce && idCategoriaScelta(categoria, categorie, 'listino') === undefined) { alert(`"${nome}" è una voce nuova: scegli la sua categoria.`); return risolvi(false); }
    if (oltreIlResiduo(quantita * prezzo)) return risolvi(false);
    // Una voce scritta per la prima volta entra nel listino col prezzo usato qui.
    if (!voce) {
      const { data: nuova, error } = await supabase.from('albatros_listino')
        .insert([{ nome, categoria_id: idCategoriaScelta(categoria, categorie, 'listino'), prezzo, creato_da: user.id }]).select().single();
      if (error && error.code !== '23505') { alert(`Errore nel creare la voce: ${error.message}`); return risolvi(false); }
      const aggiornato = await ricaricaListino();
      voce = nuova || voceDiNome(aggiornato, nome);
      if (!voce) { alert('Non trovo la voce appena creata, riprova.'); return risolvi(false); }
    }
    const ch = await assicuraChiusura();
    if (!ch) return risolvi(false);
    const { data: nuova, error } = await supabase.from('albatros_righe').insert([{ chiusura_id: ch.id, voce_id: voce.id, quantita, prezzo, ...extraRiga(voce), creato_da: user.id }]).select().single();
    if (error) { alert(`Errore nel salvataggio della riga: ${error.message}`); return risolvi(false); }
    // Annullare toglie la riga intera solo se era da una unità: altrimenti ne toglie una.
    setUltima({ rigaId: nuova.id, nome: voce.nome, prezzo, n: Date.now() });
    await caricaGiorno(data);
    risolvi(true);
  }));

  const cambiaQuantita = (riga, delta) => esegui(async () => {
    if (delta > 0 && oltreIlResiduo(delta * num(riga.prezzo))) return;
    const dopo = r2(num(riga.quantita) + delta);
    if (dopo <= 0) {
      if (!window.confirm(`Togliere la riga "${voci.get(riga.voce_id)?.nome || '?'}"?`)) return;
      const { error } = await supabase.from('albatros_righe').delete().eq('id', riga.id);
      if (error) { alert(`Errore: ${error.message}`); return; }
    } else {
      const { error } = await supabase.from('albatros_righe').update({ quantita: dopo }).eq('id', riga.id);
      if (error) { alert(`Errore: ${error.message}`); return; }
    }
    await caricaGiorno(data);
  });

  // --- Centro chiuso ---
  // Un giorno senza lavoro: si chiude con POS e contanti a zero e il fondo cassa com'era (quello
  // lasciato all'ultima chiusura). Solo se non c'è niente di battuto né acconti confermati.
  const segnaCentroChiuso = () => esegui(async () => {
    if (righeAttuali.current.length > 0 || accontiDelGiorno > 0) { alert('In questa giornata ci sono voci o acconti: non può essere a centro chiuso.'); return; }
    const fondo = fondoProposto(precedente);
    if (!window.confirm(`Il ${giornoSettimana(data)} ${formattaDataGGMMAAAA(data)} il centro era chiuso? La giornata si chiude senza incassi${fondo != null ? `, col fondo cassa di ${euro(fondo)} che resta in cassa` : ''}.`)) return;
    const ch = await assicuraChiusura();
    if (!ch) return;
    const { error } = await supabase.from('albatros_chiusure').update({
      pos: 0, contanti: 0, fondo_partenza: fondo, fondo_lasciato: fondo, centro_chiuso: true,
      chiusa_il: new Date().toISOString(), chiusa_da: user.id,
    }).eq('id', ch.id).is('chiusa_il', null);
    if (error) { alert(error.message.includes('centro_chiuso') ? 'Manca la colonna: esegui sql/albatros_centro_chiuso.sql.' : `Errore: ${error.message}`); return; }
    await ricarica();
  });

  // --- Feste ---
  // Salva l'overlay: crea o rinomina la festa, poi allinea le sue righe a quelle scritte (nuove,
  // cambiate, tolte). A giornata chiusa le aggiunte non superano il residuo, e togliere o ridurre
  // spetta a chi può correggere.
  const salvaFesta = ({ nome: nomeScritto, righe: linee }) => esegui(async () => {
    const nome = nomeScritto.trim().replace(/\s+/g, ' ');
    if (!nome) { alert('Scrivi il nome dello scontrino multi (es. Compleanno Marco).'); return; }
    const scritte = [];
    for (const l of linee) {
      const quantita = leggiImporto(l.quantita) ?? 0;
      const prezzo = leggiImporto(l.prezzo);
      const nomeVoce = voci.get(l.voce_id)?.nome || '?';
      if (Number.isNaN(quantita) || quantita < 0) { alert(`${nomeVoce}: quantità non valida.`); return; }
      if (prezzo == null || Number.isNaN(prezzo) || prezzo < 0) { alert(`${nomeVoce}: prezzo non valido.`); return; }
      scritte.push({ ...l, quantita, prezzo });
    }
    const festa = inFesta.festa;
    const prima = festa ? righe.filter(r => r.festa_id === festa.id) : [];
    const restano = scritte.filter(l => l.quantita > 0);
    const tolte = prima.filter(r => !restano.some(l => l.rigaId === r.id));
    const cambiate = restano.filter(l => { const r = prima.find(x => x.id === l.rigaId); return r && (r2(r.quantita) !== l.quantita || r2(r.prezzo) !== l.prezzo); });
    const riduce = tolte.length > 0 || cambiate.some(l => { const r = prima.find(x => x.id === l.rigaId); return l.quantita < r2(r.quantita) || l.prezzo < r2(r.prezzo); });
    if (riduce && !correggibile) { alert('La giornata è chiusa: togliere o ridurre voci spetta all\'amministratore. Puoi solo aggiungere.'); return; }
    const differenza = r2(sommaRighe(restano) - sommaRighe(prima));
    if (differenza > 0 && oltreIlResiduo(differenza)) return;

    const ch = await assicuraChiusura();
    if (!ch) return;
    let festaId = festa?.id;
    if (!festa) {
      const { data: nuova, error } = await supabase.from('albatros_feste').insert([{ chiusura_id: ch.id, nome, creato_da: user.id }]).select().single();
      if (error) { alert(`Errore: ${error.message}`); return; }
      festaId = nuova.id;
    } else if (nome !== festa.nome) {
      const { error } = await supabase.from('albatros_feste').update({ nome }).eq('id', festa.id);
      if (error) { alert(`Errore: ${error.message}`); return; }
    }
    for (const l of cambiate) {
      const { error } = await supabase.from('albatros_righe').update({ quantita: l.quantita, prezzo: l.prezzo }).eq('id', l.rigaId);
      if (error) { alert(`Errore: ${error.message}`); await caricaGiorno(data); return; }
    }
    const nuove = restano.filter(l => !l.rigaId).map(l => ({ chiusura_id: ch.id, festa_id: festaId, voce_id: l.voce_id, quantita: l.quantita, prezzo: l.prezzo, ...extraRiga(voci.get(l.voce_id)), creato_da: user.id }));
    if (nuove.length) {
      const { error } = await supabase.from('albatros_righe').insert(nuove);
      if (error) { alert(`Errore nel salvare le voci: ${error.message}`); await caricaGiorno(data); return; }
    }
    if (tolte.length) {
      const { error } = await supabase.from('albatros_righe').delete().in('id', tolte.map(r => r.id));
      if (error) { alert(`Errore nel togliere le voci: ${error.message}`); await caricaGiorno(data); return; }
    }
    setInFesta(null);
    await caricaGiorno(data);
  });

  // Togliere una festa toglie anche le sue voci dal battuto.
  const eliminaFesta = (festa) => {
    const sue = righe.filter(r => r.festa_id === festa.id);
    if (!window.confirm(`Togliere lo scontrino multi "${festa.nome}"${sue.length ? ` e le sue ${sue.length} voci (${euro(sommaRighe(sue))}) dal battuto` : ''}?`)) return;
    esegui(async () => {
      if (sue.length) {
        const { error } = await supabase.from('albatros_righe').delete().in('id', sue.map(r => r.id));
        if (error) { alert(`Errore: ${error.message}`); return; }
      }
      const { error } = await supabase.from('albatros_feste').delete().eq('id', festa.id);
      if (error) { alert(`Errore: ${error.message}`); return; }
      await caricaGiorno(data);
    });
  };

  // Sposta una riga dentro o fuori da una festa (una voce battuta dalla griglia che era della festa).
  const spostaRiga = (riga, festaId) => esegui(async () => {
    const { error } = await supabase.from('albatros_righe').update({ festa_id: festaId }).eq('id', riga.id);
    if (error) { alert(`Errore: ${error.message}`); return; }
    await caricaGiorno(data);
  });

  // --- Chiusura e riapertura ---
  // Il fondo di partenza si propone da quello lasciato all'ultima chiusura, e lo stesso valore si
  // propone come fondo da lasciare: di solito si conferma e basta.
  // Chi chiude oggi in pieno giorno con ieri ancora da chiudere sta quasi certamente chiudendo ieri:
  // la finestra lo avvisa (ieriInSospeso) e permette di spostare la chiusura su ieri.
  const [ieriInSospeso, setIeriInSospeso] = useState(null);
  const apriChiusura = async () => {
    const ieri = aggiungiGiorni(data, -1);
    const { data: chIeri } = await supabase.from('albatros_chiusure').select('id, chiusa_il').eq('data', ieri).maybeSingle();
    setIeriInSospeso(forseChiusuraDiIeri(data, giornataDiLavoro(), new Date().getHours(), !!chIeri?.chiusa_il) ? { data: ieri, esiste: !!chIeri } : null);
    const partenza = chiusura?.fondo_partenza ?? fondoProposto(precedente);
    setInChiusura({
      pos: mostraImporto(chiusura?.pos ?? null),
      contanti: mostraImporto(chiusura?.contanti ?? null),
      fondo_partenza: mostraImporto(partenza),
      fondo_lasciato: mostraImporto(chiusura?.fondo_lasciato ?? partenza),
    });
  };

  // La chiusura in corso diventa quella di ieri: la giornata (con il suo battuto) cambia data. Se ieri
  // esiste già, ancora aperta, non si fondono due giornate: si va su ieri e la si chiude lì.
  const spostaSuIeri = () => esegui(async () => {
    const ieri = ieriInSospeso.data;
    if (ieriInSospeso.esiste) {
      setInChiusura(null);
      setIeriInSospeso(null);
      setData(ieri);
      alert(`La giornata del ${formattaDataGGMMAAAA(ieri)} è aperta: chiudila da lì. Se il battuto di oggi era di ieri, avvisa l'amministratore.`);
      return;
    }
    if (chiusura) {
      const { error } = await supabase.from('albatros_chiusure').update({ data: ieri }).eq('id', chiusura.id).is('chiusa_il', null);
      if (error) { alert(`Errore: ${error.message}`); return; }
    }
    setIeriInSospeso(null);
    setData(ieri);
  });

  const apriFondo = () => {
    const partenza = fondoProposto(precedente);
    setInFondo({ fondo_partenza: mostraImporto(partenza), fondo_lasciato: mostraImporto(partenza) });
  };

  // Scrive solo il fondo: POS e contanti restano quelli della chiusura.
  const salvaFondo = () => esegui(async () => {
    const [fondoPartenza, fondoLasciato] = ['fondo_partenza', 'fondo_lasciato'].map(k => leggiImporto(inFondo[k]));
    if (fondoPartenza == null || fondoLasciato == null) { alert('Scrivi il fondo di partenza e quello lasciato (anche 0).'); return; }
    if ([fondoPartenza, fondoLasciato].some(v => Number.isNaN(v) || v < 0)) { alert('Importo non valido.'); return; }
    const contanti = r2(num(chiusura.contanti));
    const inCassa = r2(contanti + fondoPartenza);
    if (fondoLasciato > inCassa) { alert(`Non si può lasciare in cassa più di quanto c'era (${euro(inCassa)}: incasso più fondo di partenza).`); return; }
    const { error } = await supabase.from('albatros_chiusure')
      .update({ fondo_partenza: fondoPartenza, fondo_lasciato: fondoLasciato })
      .eq('id', chiusura.id).is('fondo_lasciato', null);
    if (error) { alert(`Errore: ${error.message}`); return; }
    setInFondo(null);
    await ricarica();
  });

  const confermaChiusura = () => esegui(async () => {
    const [pos, contanti, fondoPartenza, fondoLasciato] = ['pos', 'contanti', 'fondo_partenza', 'fondo_lasciato'].map(k => leggiImporto(inChiusura[k]));
    if ([pos, contanti, fondoPartenza, fondoLasciato].some(v => v == null)) { alert('Scrivi POS, contanti, fondo di partenza e fondo lasciato (anche 0).'); return; }
    if ([pos, contanti, fondoPartenza, fondoLasciato].some(v => Number.isNaN(v) || v < 0)) { alert('Importo non valido.'); return; }
    const inCassa = r2(contanti + fondoPartenza);
    if (fondoLasciato > inCassa) { alert(`Non si può lasciare in cassa più di quanto c'è (${euro(inCassa)}: incasso più fondo di partenza).`); return; }
    const ch = await assicuraChiusura();
    if (!ch) return;
    const { error } = await supabase.from('albatros_chiusure')
      .update({
        pos, contanti, fondo_partenza: fondoPartenza, fondo_lasciato: fondoLasciato,
        chiusa_il: new Date().toISOString(), chiusa_da: user.id,
      }).eq('id', ch.id);
    if (error) { alert(`Errore: ${error.message}`); return; }
    setInChiusura(null);
    await ricarica();
  });

  // I conti del fondo in corso di scrittura, sulla chiusura già fatta.
  const qf = inFondo ? quadratura({ ...chiusura, fondo_partenza: leggiImporto(inFondo.fondo_partenza) || 0, fondo_lasciato: leggiImporto(inFondo.fondo_lasciato) || 0 }, righe, accontiDelGiorno) : null;

  // I conti della chiusura in corso, con i numeri scritti finora.
  const qc = inChiusura ? quadratura(Object.fromEntries(['pos', 'contanti', 'fondo_partenza', 'fondo_lasciato'].map(k => [k, leggiImporto(inChiusura[k]) || 0])), righe, accontiDelGiorno) : null;
  const fondoIeri = fondoProposto(precedente);
  const campoCassa = (campo, etichetta) => (
    <label className="albatros-etichetta">{etichetta}
      <input type="text" inputMode="decimal" value={inChiusura[campo]} placeholder="0,00" autoFocus={campo === 'pos'}
        disabled={!cassaScrivibile(chiusura, chiusura?.[campo] ?? null, puoCorreggere)}
        onChange={(e) => setInChiusura({ ...inChiusura, [campo]: e.target.value })} className="albatros-campo albatros-importo albatros-importo-grande" />
    </label>
  );

  // Una riga del battuto. Una voce composta mostra i suoi componenti; con delle feste, la riga si
  // può spostare dentro o fuori da una festa.
  const rigaBattuto = (r) => {
    const voce = voci.get(r.voce_id);
    const fuoriListino = voce && r2(voce.prezzo) !== r2(r.prezzo);
    const componenti = Array.isArray(r.componenti) ? r.componenti : [];
    return (
      <div key={ultima?.rigaId === r.id ? `${r.id}-${ultima.n}` : r.id} className={`albatros-riga ${ultima?.rigaId === r.id ? 'appena' : ''}`}>
        <div className="albatros-riga-testo">
          <strong className="albatros-con-icona"><IconaCategoria categoria={categoriaDi(voce)} size={12} />{voce?.nome || '?'}</strong>
          <div className="albatros-tenue" style={{ fontSize: '0.78rem' }}>
            {mostraImporto(r.quantita)} × {euro(r.prezzo)}{fuoriListino && <span style={{ color: '#b45309' }}> (listino {euro(voce.prezzo)})</span>}
          </div>
          {componenti.length > 0 && (
            <div className="albatros-tenue" style={{ fontSize: '0.74rem' }}>
              = {componenti.map(c => `${num(c.quantita) !== 1 ? `${mostraImporto(c.quantita)} ` : ''}${voci.get(c.voce_id)?.nome || '?'} ${euro(c.importo)}`).join(' + ')}
            </div>
          )}
          {feste.length > 0 && correggibile && (
            <select className="albatros-sposta-festa" value={r.festa_id ?? ''} disabled={inCorso} title="Sposta in uno scontrino multi"
              onChange={(e) => spostaRiga(r, e.target.value ? Number(e.target.value) : null)}>
              <option value="">fuori dagli scontrini multi</option>
              {feste.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          )}
        </div>
        <div className="albatros-qta">
          {correggibile && <button type="button" className="btn-icon-action" disabled={inCorso} onClick={() => cambiaQuantita(r, -1)} aria-label="Una in meno">−</button>}
          <button type="button" className="btn-icon-action" disabled={inCorso} onClick={() => cambiaQuantita(r, 1)} aria-label="Una in più">+</button>
        </div>
        <div className="albatros-riga-importo">{euro(totaleRiga(r))}</div>
        {correggibile && <button type="button" className="btn-icon-action danger" title="Togli la riga" disabled={inCorso} onClick={() => cambiaQuantita(r, -num(r.quantita))}><Icona nome="elimina" size={14} style={{ marginRight: 0 }} /></button>}
      </div>
    );
  };

  return (
    <div className="albatros-pagina no-print">
      <datalist id="albatros-voci">{listino.filter(v => v.attiva).map(v => <option key={v.id} value={v.nome}>{euro(v.prezzo)}</option>)}</datalist>

      <div className="albatros-card">
        <div className="albatros-testata">
          <label className="albatros-etichetta" style={{ flex: '0 1 290px' }}>Giornata
            <span className="albatros-data-con-giorno">
              <input type="date" value={data} max={puoCorreggere ? undefined : giornataDiLavoro()} onChange={(e) => e.target.value && setData(e.target.value)} className="albatros-campo" />
              <span className="albatros-giorno-settimana">{giornoSettimana(data)}</span>
            </span>
          </label>
          <div className="albatros-stato">
            {centroChiuso
              ? <span className="albatros-badge">Centro chiuso{utenti[chiusura.chiusa_da] ? ` · ${utenti[chiusura.chiusa_da]}` : ''}</span>
              : chiusura?.chiusa_il
              ? <span className="albatros-badge chiusa">Chiusa {oraDi(chiusura.chiusa_il)}{utenti[chiusura.chiusa_da] ? ` da ${utenti[chiusura.chiusa_da]}` : ''}</span>
              : <span className="albatros-badge aperta">{chiusura ? 'Aperta' : 'Da iniziare'}</span>}
          </div>
          <div className="albatros-azioni-testa">
            {!accontiMancanti && <button type="button" className="btn-accent-inline albatros-bottone" onClick={() => accontiAzioni.current?.apriNuovo()} title="Un acconto versato da un cliente, per questa giornata o per un'altra"><Icona nome="rimborsi" />+ Acconto</button>}
            {aperta && righe.length === 0 && accontiDelGiorno === 0 && (
              <button type="button" className="btn-outline-annulla albatros-bottone" disabled={inCorso} onClick={segnaCentroChiuso}
                title="Il centro non ha lavorato: la giornata si chiude senza incassi">Centro chiuso</button>
            )}
          </div>
        </div>
        {centroChiuso && (
          <p className="descrizione-pagina" style={{ margin: '10px 0 0 0' }}>
            Il centro era chiuso: la giornata non ha incassi e non conta nelle medie. Per scriverci delle voci va riaperta{puoCorreggere ? ' dalla scheda Chiusure' : ' (può farlo un amministratore)'}.
          </p>
        )}
        {chiusura?.chiusa_il && !centroChiuso && (
          <p className="descrizione-pagina" style={{ margin: '10px 0 0 0' }}>
            Questa giornata è chiusa: POS e contanti non si toccano più{puoCorreggere ? " finché non la riapri dalla scheda Chiusure" : ' (può riaprirla un amministratore)'}. Il residuo non specificato si può ancora spiegare con altre voci, senza superare l'incassato.
          </p>
        )}
        {giornateAperte.some(d => d !== data) && (
          <p className="albatros-avviso" style={{ marginTop: '12px', marginBottom: 0 }}>
            Giornate non ancora chiuse:{' '}
            {giornateAperte.filter(d => d !== data).map((d, i) => (
              <span key={d}>{i > 0 && ', '}<button type="button" className="albatros-link" onClick={() => setData(d)}>{giornoSettimana(d)} {formattaDataGGMMAAAA(d)}</button></span>
            ))}
            . Se il centro era chiuso, aprila e tocca "Centro chiuso".
          </p>
        )}
      </div>

      {!centroChiuso && <div className="albatros-cassa">
      <div className="albatros-card albatros-cassa-voci">
        {!festeMancanti && (
          <div className="albatros-voci-testa">
            <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={() => setInFesta({ festa: null })}><Icona nome="spese" />+ Scontrino multi</button>
            <span className="albatros-tenue">più voci insieme, es. una festa</span>
          </div>
        )}
        <div className="albatros-filtri-listino">
          {frequenti.length > 0 && <button type="button" className={`albatros-chip ${filtroAttivo === 'frequenti' && !cerca ? 'attivo' : ''}`} onClick={() => scegliFiltro('frequenti')}>Più usate</button>}
          {catListino.map(c => (
            <button key={c.id} type="button" className={`albatros-chip ${filtroAttivo === String(c.id) && !cerca ? 'attivo' : ''}`} onClick={() => scegliFiltro(String(c.id))}><IconaCategoria categoria={c} size={13} titolo={false} />{c.nome}</button>
          ))}
          <button type="button" className={`albatros-chip ${filtroAttivo === 'tutte' && !cerca ? 'attivo' : ''}`} onClick={() => scegliFiltro('tutte')}>Tutte</button>
          <input type="search" value={cerca} placeholder="Cerca…" onChange={(e) => setCerca(e.target.value)} className="albatros-campo albatros-cerca"
            onKeyDown={(e) => { if (e.key === 'Enter' && quanteVoci === 1) { toccaVoce(sezioni[0].voci[0]); setCerca(''); } }} title="Con una sola voce trovata, Invio la batte" />
        </div>
        {/* Le sottocategorie della categoria scelta, per restringere. */}
        {principaleScelta?.gruppo && !cerca && (
          <div className="albatros-filtri-listino albatros-sottofiltri">
            <button type="button" className={`albatros-chip piccolo ${!sottoScelta ? 'attivo' : ''}`} onClick={() => setSottoFiltro(null)}>Tutto {principaleScelta.nome}</button>
            {principaleScelta.figlie.map(f => (
              <button key={f.id} type="button" className={`albatros-chip piccolo ${sottoScelta?.id === f.id ? 'attivo' : ''}`} onClick={() => setSottoFiltro(String(f.id))}><IconaCategoria categoria={f} size={12} titolo={false} />{f.nome}</button>
            ))}
          </div>
        )}

        {listino.length === 0 && <p className="albatros-vuoto">Il listino è vuoto: aggiungi la prima voce qui sotto.</p>}
        {listino.length > 0 && quanteVoci === 0 && <p className="albatros-vuoto">Nessuna voce.</p>}
        {sezioni.filter(x => x.voci.length).map(x => (
          <div key={x.chiave} className="albatros-sezione-griglia">
            {x.nome && sezioni.length > 1 && <h4 className="albatros-sezione-titolo albatros-con-icona">{x.categoria && <IconaCategoria categoria={x.categoria} size={12} titolo={false} />}{x.nome}<span>{x.voci.length}</span></h4>}
            <div className="albatros-griglia-listino">
              {x.voci.map(v => (
                <button key={v.id} type="button" className={`albatros-tasto ${battute.get(v.id) ? 'battuta' : ''}`} onClick={() => toccaVoce(v)}>
                  {battute.get(v.id) > 0 && <span className="albatros-tasto-qta" title="Già battute oggi">×{mostraImporto(battute.get(v.id))}</span>}
                  <span className="albatros-tasto-nome">{v.nome}</span>
                  <span className="albatros-tasto-prezzo"><IconaCategoria categoria={categoriaDi(v)} size={12} />{euro(v.prezzo)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        <button type="button" className="albatros-link" style={{ marginTop: '12px' }} onClick={() => setAltraVoce(!altraVoce)}>
          {altraVoce ? '− Chiudi' : '+ Voce non in griglia, quantità o prezzo diversi'}
        </button>
        {altraVoce && <div style={{ marginTop: '10px' }}><FormVoce listino={listino} categorie={categorie} inCorso={inCorso} onAggiungi={aggiungiVoce} /></div>}
      </div>

      {/* Lo scontrino: a destra e sempre visibile su PC; sul telefono una barra in basso che si apre. */}
      <div className={`albatros-cassa-sfondo ${scontrinoAperto ? 'aperto' : ''}`} onClick={() => setScontrinoAperto(false)} />
      <aside className={`albatros-card albatros-scontrino ${scontrinoAperto ? 'aperto' : ''}`}>
        <div className="albatros-scontrino-testa">
          <h3 className="albatros-titolo" style={{ margin: 0 }}>Scontrino</h3>
          <strong>{euro(q.specificato)}</strong>
          <button type="button" className="albatros-scontrino-chiudi" aria-label="Chiudi lo scontrino" onClick={() => setScontrinoAperto(false)}>✕</button>
        </div>
        {ultima && righe.some(r => r.id === ultima.rigaId) && (
          <div key={ultima.n} className="albatros-ultima">
            <span>+ {ultima.nome} <span className="albatros-tenue">{euro(ultima.prezzo)}</span></span>
            {correggibile && <button type="button" className="albatros-link" disabled={inCorso} onClick={annullaUltima}>Annulla</button>}
          </div>
        )}
        {righe.length === 0 && <p className="albatros-vuoto">Ancora niente: tocca le voci.</p>}
        {righe.filter(r => !feste.some(f => f.id === r.festa_id)).map(rigaBattuto)}
        {feste.map(f => {
          const sue = righe.filter(r => r.festa_id === f.id);
          const aperta = festeAperte.has(f.id);
          return (
            <div key={f.id} className={`albatros-festa ${aperta ? 'aperta' : ''}`}>
              <div className="albatros-festa-testa">
                <button type="button" className="albatros-festa-apri" onClick={() => apriChiudiFesta(f.id)} aria-expanded={aperta} title={aperta ? 'Chiudi il dettaglio' : 'Vedi le voci'}>
                  <span className="albatros-freccia">{aperta ? '▾' : '▸'}</span>
                  <strong className="albatros-con-icona"><Icona nome="spese" size={14} />{f.nome}</strong>
                  <span className="albatros-tenue" style={{ fontSize: '0.78rem' }}>{sue.length} {sue.length === 1 ? 'voce' : 'voci'}</span>
                </button>
                <span className="albatros-festa-azioni">
                  <button type="button" className="btn-icon-action" title="Modifica lo scontrino: nome e voci" disabled={inCorso} onClick={() => setInFesta({ festa: f })}><Icona nome="modifica" size={13} style={{ marginRight: 0 }} /></button>
                  {correggibile && <button type="button" className="btn-icon-action danger" title="Togli lo scontrino e le sue voci" disabled={inCorso} onClick={() => eliminaFesta(f)}><Icona nome="elimina" size={13} style={{ marginRight: 0 }} /></button>}
                </span>
                <strong>{euro(sommaRighe(sue))}</strong>
              </div>
              {aperta && sue.length === 0 && <p className="albatros-nota" style={{ margin: '6px 0 0' }}>Nessuna voce: aprila con la matita per aggiungerle.</p>}
              {aperta && sue.map(rigaBattuto)}
            </div>
          );
        })}

        {aperta ? (
          <button type="button" className="albatros-chiudi" disabled={inCorso} onClick={() => { setScontrinoAperto(false); apriChiusura(); }}><Icona nome="salva" />Chiudi la giornata</button>
        ) : (
          <div className="albatros-riepilogo-chiusura">
            <div className="albatros-voce-q"><span>POS</span><span>{euro(q.pos)}</span></div>
            <div className="albatros-voce-q"><span>Contanti incassati</span><span>{euro(q.contanti)}</span></div>
            {q.acconti > 0 && <div className="albatros-voce-q"><span>Acconti confermati</span><span>{euro(q.acconti)}</span></div>}
            <div className="albatros-voce-q totale"><span>Incassato</span><span>{euro(q.incassato)}</span></div>
            <div className="albatros-voce-q"><span>Battuto</span><span>{euro(q.specificato)}</span></div>
            <div className="albatros-voce-q" style={{ fontWeight: 700, color: q.nonSpecificato < 0 ? '#b91c1c' : q.nonSpecificato > 0 ? '#b45309' : '#15803d' }}>
              <span>{q.nonSpecificato < 0 ? 'Battuto oltre l\'incassato' : q.nonSpecificato > 0 ? 'Residuo non specificato' : 'Tutto specificato'}</span><span>{euro(Math.abs(q.nonSpecificato))}</span>
            </div>
            <p className="albatros-nota">
              {fondoDaSpecificare(chiusura) ? 'Fondo cassa non specificato.' : <>
                Lasciati in cassa {euro(q.fondoLasciato)}
                {q.ritirato > 0 && <> · ritirati {euro(q.ritirato)}</>}
              </>}
            </p>
            {fondoDaSpecificare(chiusura) && (
              <button type="button" className="btn-outline-annulla albatros-bottone" style={{ marginTop: '8px' }} disabled={inCorso} onClick={apriFondo}>Specifica il fondo cassa</button>
            )}
          </div>
        )}
      </aside>

      {/* Sul telefono: la barra dello scontrino, con l'ultima voce e il totale. */}
      <button type="button" className="albatros-barra-scontrino" onClick={() => setScontrinoAperto(true)}>
        <span>{ultima && righe.some(r => r.id === ultima.rigaId) ? `+ ${ultima.nome}` : `${righe.length} ${righe.length === 1 ? 'riga' : 'righe'}`}</span>
        <strong>{euro(q.specificato)} ▲</strong>
      </button>
      </div>}

      {!centroChiuso && !accontiMancanti && (
        // Il riquadro c'è solo se la giornata ha acconti; il tasto "+ Acconto" sta in testa.
        <div className={accontiGiorno.length > 0 ? 'albatros-card' : undefined}>
          <Acconti user={user} listino={listino} categorie={categorie} utenti={utenti} puoCorreggere={puoCorreggere} acconti={accontiGiorno} onCambiati={() => caricaGiorno(data)}
            giorno={data} titolo="Acconti della giornata" conNuovo={false} soloSeCi azioni={accontiAzioni} />
          {accontiGiorno.length > 0 && <p className="albatros-nota">Batti la voce per intero: l'acconto confermato copre la parte già pagata.</p>}
        </div>
      )}

      {inFesta && (
        <FestaOverlay festa={inFesta.festa} righeFesta={inFesta.festa ? righe.filter(r => r.festa_id === inFesta.festa.id) : []}
          listino={listino} frequenti={frequenti} categorie={categorie} inCorso={inCorso} onSalva={salvaFesta} onChiudi={() => setInFesta(null)} />
      )}

      {inFondo && (
        <div className="modal-form-backdrop" onClick={() => setInFondo(null)}>
          <div className="modal-form-box albatros-overlay" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={() => setInFondo(null)}>✕</button>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '1.1rem', color: '#0f172a' }}>Fondo cassa del {formattaDataGGMMAAAA(data)}</h3>
            <p className="albatros-nota" style={{ marginTop: 0 }}>
              La giornata è chiusa con {euro(q.contanti)} di contanti incassati. Scrivi con quanti si era partiti e quanti ne sono rimasti in cassa: l'incassato non cambia.
            </p>
            <div className="albatros-griglia-2" style={{ marginTop: '12px' }}>
              <label className="albatros-etichetta">Fondo di partenza €
                <input type="text" inputMode="decimal" value={inFondo.fondo_partenza} placeholder="0,00" autoFocus
                  onChange={(e) => setInFondo({ ...inFondo, fondo_partenza: e.target.value })} className="albatros-campo albatros-importo albatros-importo-grande" />
              </label>
              <label className="albatros-etichetta">Lasciati in cassa per il giorno dopo €
                <input type="text" inputMode="decimal" value={inFondo.fondo_lasciato} placeholder="0,00"
                  onChange={(e) => setInFondo({ ...inFondo, fondo_lasciato: e.target.value })} className="albatros-campo albatros-importo albatros-importo-grande" />
              </label>
            </div>
            {precedente && <p className="albatros-nota">All'ultima chiusura prima ({formattaDataGGMMAAAA(precedente.data)}) erano stati lasciati {euro(precedente.fondo_lasciato)}.</p>}
            <div className="albatros-ritiro">
              <span>Ritirati: <strong>{euro(qf.ritirato)}</strong></span>
              <span className="albatros-tenue">contanti di Albatros</span>
            </div>
            <div className="albatros-riepilogo-chiusura">
              <div className="albatros-voce-q"><span>In cassa (incasso + fondo di partenza)</span><span>{euro(qf.contantiInCassa)}</span></div>
              <div className="albatros-voce-q"><span>− Lasciati per il giorno dopo</span><span>{euro(qf.fondoLasciato)}</span></div>
              <div className="albatros-voce-q totale"><span>Ritirati</span><span>{euro(qf.ritirato)}</span></div>
            </div>
            <div style={{ display: 'flex', gap: '10px', marginTop: '16px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn-outline-annulla albatros-bottone" onClick={() => setInFondo(null)}>Annulla</button>
              <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={salvaFondo}><Icona nome="salva" />Salva il fondo</button>
            </div>
            <p className="albatros-nota" style={{ textAlign: 'right' }}>Una volta salvato, il fondo si cambia solo riaprendo la giornata.</p>
          </div>
        </div>
      )}

      {inChiusura && (
        <div className="modal-form-backdrop" onClick={() => setInChiusura(null)}>
          <div className="modal-form-box albatros-overlay" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={() => setInChiusura(null)}>✕</button>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '1.1rem', color: '#0f172a' }}>Chiusura del {formattaDataGGMMAAAA(data)} <span className="albatros-giorno" style={{ fontWeight: 400 }}>{new Date(`${data}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long' })}</span></h3>
            <p className="albatros-nota" style={{ marginTop: 0 }}>Scrivi il totale del POS e i contanti incassati, senza contare il fondo cassa.</p>
            {ieriInSospeso && (
              <div className="albatros-avviso" style={{ marginTop: '10px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>
                  Stai chiudendo <strong>oggi {formattaDataGGMMAAAA(data)}</strong>, ma sono le {new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })} e
                  ieri ({formattaDataGGMMAAAA(ieriInSospeso.data)}) non risulta chiusa. È la chiusura di ieri sera?
                </span>
                <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={spostaSuIeri}>
                  {ieriInSospeso.esiste ? `Vai al ${formattaDataGGMMAAAA(ieriInSospeso.data).slice(0, 5)}` : `È di ieri: sposta al ${formattaDataGGMMAAAA(ieriInSospeso.data).slice(0, 5)}`}
                </button>
              </div>
            )}

            {accontiDaConfermare.length > 0 && (
              <p className="albatros-avviso" style={{ marginTop: '10px' }}>
                Per oggi c'è un acconto da confermare ({accontiDaConfermare.map(a => `${a.cliente} ${euro(a.importo)}`).join(', ')}): confermalo sotto il battuto, se no la voce battuta per intero supera l'incassato.
              </p>
            )}
            <div className="albatros-griglia-2" style={{ marginTop: '12px' }}>
              {campoCassa('pos', 'POS €')}
              {campoCassa('contanti', 'Contanti incassati € (senza il fondo)')}
            </div>

            <h4 className="albatros-titolo" style={{ margin: '16px 0 8px 0' }}>Fondo cassa</h4>
            <div className="albatros-griglia-2">
              <div>
                {campoCassa('fondo_partenza', 'Fondo di partenza €')}
                <p className="albatros-nota" style={{ marginTop: '4px' }}>
                  {fondoIeri == null
                    ? 'Prima chiusura con il fondo: scrivi con quanti contanti si era partiti.'
                    : leggiImporto(inChiusura.fondo_partenza) === fondoIeri
                      ? `Quello lasciato all'ultima chiusura (${formattaDataGGMMAAAA(precedente.data)}).`
                      : <span style={{ color: '#b45309' }}>All'ultima chiusura ({formattaDataGGMMAAAA(precedente.data)}) erano stati lasciati {euro(fondoIeri)}.</span>}
                </p>
              </div>
              {campoCassa('fondo_lasciato', 'Lasciati in cassa per domani €')}
            </div>
            <div className="albatros-ritiro">
              <span>Da ritirare: <strong>{euro(qc.ritirato)}</strong></span>
              <span className="albatros-tenue">contanti di Albatros</span>
            </div>

            <div className="albatros-riepilogo-chiusura">
              {qc.acconti > 0 && <div className="albatros-voce-q"><span>Acconti confermati</span><span>{euro(qc.acconti)}</span></div>}
              <div className="albatros-voce-q totale"><span>Incassato (POS + contanti{qc.acconti > 0 ? ' + acconti' : ''})</span><span>{euro(qc.incassato)}</span></div>
              <div className="albatros-voce-q"><span>Battuto</span><span>{euro(qc.specificato)}</span></div>
              <div className="albatros-voce-q" style={{ fontWeight: 700, color: qc.nonSpecificato < 0 ? '#b91c1c' : qc.nonSpecificato > 0 ? '#b45309' : '#15803d' }}>
                <span>{qc.nonSpecificato < 0 ? 'Battuto oltre l\'incassato' : qc.nonSpecificato > 0 ? 'Residuo non specificato' : 'Tutto specificato'}</span>
                <span>{euro(Math.abs(qc.nonSpecificato))}</span>
              </div>
            </div>

            {qc.nonSpecificato < 0 && (
              <p className="albatros-nota" style={{ color: '#b91c1c' }}>In cassa c'è meno del battuto: ricontrolla POS e contanti prima di confermare.</p>
            )}
            {qc.nonSpecificato > 0 && (
              <>
                <p className="albatros-nota">Se sai cosa compone il residuo puoi aggiungerlo qui, altrimenti conferma pure: resterà non specificato.</p>
                <div style={{ marginTop: '8px' }}>
                  <FormVoce listino={listino} categorie={categorie} inCorso={inCorso} onAggiungi={aggiungiVoce} prezzoProposto={mostraImporto(qc.nonSpecificato)} />
                </div>
              </>
            )}

            <div style={{ display: 'flex', gap: '10px', marginTop: '16px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn-outline-annulla albatros-bottone" onClick={() => setInChiusura(null)}>Annulla</button>
              <button type="button" className="albatros-chiudi" style={{ width: 'auto', marginTop: 0, padding: '0 20px' }} disabled={inCorso} onClick={confermaChiusura}>
                <Icona nome="salva" />Conferma e chiudi
              </button>
            </div>
            <p className="albatros-nota" style={{ textAlign: 'right' }}>Dopo la conferma POS e contanti non si potranno più modificare; il residuo si potrà ancora specificare.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default Giornata
