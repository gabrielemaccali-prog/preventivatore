import { useState, useEffect, useMemo } from 'react'
import { puoVedere } from '../../lib/permessi'
import { supabase, leggiTutte } from '../../lib/supabaseClient'
import Icona from '../../components/Icona'
import { alberoCategorie, posizioniAlbero, conSottocategorie, categoriaConOreCampo, testoOre, nomeCategoria, idCategoriaScelta, r2, euro, voceDiNome, voceComposta, sommaComponenti } from './calcolo'
import SceltaCategoria from './SceltaCategoria'
import IconaCategoria from './IconaCategoria'
import Configuratore from './Configuratore'

// ============================================================
// Il listino del centro. Si riempie da solo con le voci scritte nelle chiusure; qui si ripulisce:
// prezzi standard, categorie, doppioni da unire, voci da disattivare.
// Una voce disattivata (attiva = false) sparisce dalla griglia della Giornata e dai suggerimenti, ma
// le giornate che l'hanno usata restano com'erano: serve per le voci generiche scritte per
// spiegare il passato. Una voce usata non si cancella (il passato la cita): si disattiva, oppure si
// unisce a un'altra, che si prende le sue righe.
// Chi non è amministratore può solo aggiungere voci: modificare, unire, disattivare e cancellare no.
// Nuova voce e modifica si fanno nello stesso overlay.
// Una voce può essere composta da altre voci (Merenda 7 € = Pizza 5 € + Coca Cola 2 €): in Nuova
// voce si spunta "Voce composta" e si scrivono i componenti; il prezzo è la loro somma e non ha
// categoria: le statistiche dividono il suo incasso fra i componenti, nelle loro categorie, e nella
// griglia della Giornata compare sotto le categorie dei componenti (sql/albatros_feste_voci_composte.sql).
// Una voce composta si modifica nello stesso overlay; una semplice, sulla riga. Un componente non può essere a sua volta composto.
// Due viste, col selettore dei moduli di BFM: il listino e il suo Configuratore (le categorie del
// listino). Chi vede quale lo dicono le sottoschede dei ruoli.
// ============================================================

const leggiImporto = (v) => { const n = Number(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? r2(n) : NaN; };
const VOCE_VUOTA = { nome: '', categoria: null, prezzo: '', ore: '', speciale: false, composta: false, righe: [] };
const COMPONENTE_VUOTO = { componente_id: '', quantita: '1', importo: '' };
const testoNumero = (n) => String(r2(n)).replace('.', ',');

function Listino(props) {
  const { user } = props;
  const viste = [
    { id: 'listino', label: 'Listino', icona: 'listino', permesso: 'listino_elenco' },
    { id: 'configuratore', label: 'Configuratore', icona: 'configuratore', permesso: 'listino_configuratore' },
  ].filter(v => puoVedere(user, 'albatros', 'listino', v.permesso));
  const [scelta, setScelta] = useState(null);
  const vista = (viste.find(v => v.id === scelta) || viste[0])?.id;
  if (!vista) return <p className="albatros-avviso">Nessuna vista del listino è abilitata per il tuo ruolo.</p>;
  return (
    <>
      {viste.length > 1 && (
        <nav className="modulo-subnav no-print subnav-segmented" style={{ marginBottom: '16px' }}>
          {viste.map(v => (
            <button key={v.id} type="button" className={`nav-btn ${vista === v.id ? 'active' : ''}`} onClick={() => setScelta(v.id)}><Icona nome={v.icona} />{v.label}</button>
          ))}
        </nav>
      )}
      {vista === 'configuratore' ? <Configuratore {...props} puoCorreggere solo="listino" /> : <ElencoListino {...props} />}
    </>
  );
}

function ElencoListino({ user, listino, ricaricaListino, categorie, puoCorreggere }) {
  const [usi, setUsi] = useState({});
  // In quante righe una voce compare come componente di una voce composta.
  const [usiComponente, setUsiComponente] = useState({});
  const [filtroCategoria, setFiltroCategoria] = useState('');
  const [mostraArchiviate, setMostraArchiviate] = useState(false);
  const [cerca, setCerca] = useState('');
  // La voce in modifica: con id si modifica sulla riga della tabella (matita, poi Salva); senza id
  // (voce nuova) o se è composta, nell'overlay. composta e righe (i componenti) per le composte.
  const [voceInForm, setVoceInForm] = useState(null);
  const [unione, setUnione] = useState(null);
  const [inCorso, setInCorso] = useState(false);

  const caricaUsi = async () => {
    const { data } = await leggiTutte(() => supabase.from('albatros_righe').select('*').order('id'));
    const conta = {};
    const contaComp = {};
    (data || []).forEach(r => {
      conta[r.voce_id] = (conta[r.voce_id] || 0) + 1;
      (Array.isArray(r.componenti) ? r.componenti : []).forEach(c => { contaComp[c.voce_id] = (contaComp[c.voce_id] || 0) + 1; });
    });
    setUsi(conta);
    setUsiComponente(contaComp);
  };
   
  useEffect(() => { caricaUsi(); }, []);

  const albero = alberoCategorie(categorie, 'listino');
  // Le colonne delle ore campo, se qualche categoria del listino le prevede (sql/albatros_ore_campo.sql).
  const conOreCampo = categorie.some(c => c.tipo === 'listino' && c.ore_campo);
  const inOverlay = !!voceInForm && (!voceInForm.id || voceInForm.composta);
  const oreNellaRiga = !!voceInForm?.id && categoriaConOreCampo(categorie, idCategoriaScelta(voceInForm.categoria, categorie, 'listino'));
  const visibili = useMemo(() => {
    const testo = cerca.trim().toLowerCase();
    // Si ordina per categoria come le ordina il Configuratore; le voci senza categoria in fondo.
    const posizione = posizioniAlbero(categorie, 'listino', { ancheArchiviate: true });
    // Scegliere una principale vuol dire anche le sue sottocategorie.
    const ammesse = filtroCategoria && filtroCategoria !== 'nessuna' ? new Set(conSottocategorie(categorie, Number(filtroCategoria))) : null;
    const pos = (v) => posizione.get(v.categoria_id) ?? Infinity;
    return listino
      .filter(v => mostraArchiviate || v.attiva)
      .filter(v => !filtroCategoria || (ammesse ? ammesse.has(v.categoria_id) : v.categoria_id == null))
      .filter(v => !testo || v.nome.toLowerCase().includes(testo))
      .sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) < pos(b) ? -1 : 1) || a.nome.localeCompare(b.nome));
  }, [listino, categorie, filtroCategoria, mostraArchiviate, cerca]);

  const ricarica = async () => { await Promise.all([ricaricaListino(), caricaUsi()]); };

  const validaVoce = (v, idEscluso) => {
    const nome = v.nome.trim().replace(/\s+/g, ' ');
    if (!nome) return { errore: 'Scrivi il nome della voce.' };
    if (v.composta) return validaComposta(v, nome, idEscluso);
    const prezzo = leggiImporto(v.prezzo);
    if (Number.isNaN(prezzo) || prezzo < 0 || String(v.prezzo).trim() === '') return { errore: 'Prezzo non valido.' };
    const doppione = voceDiNome(listino, nome);
    if (doppione && doppione.id !== idEscluso) return { errore: `"${doppione.nome}" c'è già nel listino${doppione.attiva ? '' : ' (disattivata)'}.` };
    // Le ore campo e la tariffa speciale contano solo nelle categorie che le prevedono (Campi, Feste).
    const categoria_id = idCategoriaScelta(v.categoria, categorie, 'listino');
    if (categoria_id === undefined) return { errore: 'Scegli la categoria (o "Senza categoria").' };
    const conOre = categoriaConOreCampo(categorie, categoria_id);
    const ore = String(v.ore ?? '').trim() === '' ? null : leggiImporto(v.ore);
    if (conOre && ore != null && (Number.isNaN(ore) || ore < 0)) return { errore: 'Ore campo non valide.' };
    const campo = categorie.some(c => 'ore_campo' in c) ? { ore_campo: conOre ? ore : null, tariffa_speciale: conOre && !!v.speciale } : {};
    return { record: { nome, categoria_id, prezzo, ...campo } };
  };

  // Una voce composta: i componenti (almeno due, diversi, non composti), il prezzo è la loro somma,
  // niente ore campo (le danno i componenti), niente categoria (sono quelle dei componenti).
  const validaComposta = (v, nome, idEscluso) => {
    const doppione = voceDiNome(listino, nome);
    if (doppione && doppione.id !== idEscluso) return { errore: `"${doppione.nome}" c'è già nel listino${doppione.attiva ? '' : ' (disattivata)'}.` };
    const componenti = [];
    for (const [i, r] of v.righe.filter(x => x.componente_id || String(x.importo).trim()).entries()) {
      const quantita = String(r.quantita).trim() === '' ? 1 : leggiImporto(r.quantita);
      const importo = leggiImporto(r.importo);
      if (!r.componente_id) return { errore: `Componente ${i + 1}: scegli la voce.` };
      if (Number.isNaN(quantita) || quantita <= 0) return { errore: `Componente ${i + 1}: quantità non valida.` };
      if (Number.isNaN(importo) || importo < 0 || String(r.importo).trim() === '') return { errore: `Componente ${i + 1}: importo non valido.` };
      componenti.push({ componente_id: Number(r.componente_id), quantita, importo, ordine: i + 1 });
    }
    if (componenti.length < 2) return { errore: 'Una voce composta ha almeno due componenti.' };
    if (new Set(componenti.map(x => x.componente_id)).size !== componenti.length) return { errore: 'Una voce compare due volte fra i componenti: usa la quantità.' };
    const campo = categorie.some(c => 'ore_campo' in c) ? { ore_campo: null, tariffa_speciale: false } : {};
    return { record: { nome, categoria_id: null, prezzo: sommaComponenti(componenti), ...campo }, componenti };
  };

  const salvaVoce = async () => {
    const { errore, record, componenti } = validaVoce(voceInForm, voceInForm.id);
    if (errore) return alert(errore);
    const eraComposta = voceComposta(listino.find(x => x.id === voceInForm.id));
    setInCorso(true);
    try {
      let id = voceInForm.id;
      if (id) {
        const { error } = await supabase.from('albatros_listino').update(record).eq('id', id);
        if (error) return alert(`Errore nel salvataggio: ${error.message}`);
      } else {
        const { data: nuova, error } = await supabase.from('albatros_listino').insert([{ ...record, creato_da: user.id }]).select().single();
        if (error) return alert(`Errore nel salvataggio: ${error.message}`);
        id = nuova.id;
      }
      // I componenti si riscrivono tutti; una voce che torna semplice li perde.
      if (componenti || eraComposta) {
        const { error: e1 } = await supabase.from('albatros_listino_componenti').delete().eq('voce_id', id);
        if (e1) return alert(e1.code === '42P01' || e1.code === 'PGRST205' ? 'Voce salvata, ma manca la tabella delle composizioni: esegui sql/albatros_feste_voci_composte.sql.' : `Voce salvata, ma i componenti no: ${e1.message}`);
        if (componenti) {
          const { error: e2 } = await supabase.from('albatros_listino_componenti').insert(componenti.map(c => ({ ...c, voce_id: id })));
          if (e2) return alert(`Voce salvata, ma i componenti no: ${e2.message}`);
        }
      }
      setVoceInForm(null);
      ricarica();
    } finally {
      setInCorso(false);
    }
  };

  // Sulla riga in modifica: Invio salva, Esc annulla.
  const tastiRiga = (e) => { if (e.key === 'Enter') salvaVoce(); if (e.key === 'Escape') setVoceInForm(null); };

  const cambiaAttiva = async (v) => {
    const { error } = await supabase.from('albatros_listino').update({ attiva: !v.attiva }).eq('id', v.id);
    if (error) return alert(`Errore: ${error.message}`);
    ricarica();
  };

  const elimina = async (v) => {
    const inComposte = listino.filter(x => (x.componenti || []).some(c => c.componente_id === v.id));
    if (inComposte.length) return alert(`"${v.nome}" compone ${inComposte.map(x => `"${x.nome}"`).join(', ')}: toglila prima dalla composizione.`);
    if (usiComponente[v.id]) return alert(`"${v.nome}" compare in ${usiComponente[v.id]} righe come parte di una voce composta: non si può cancellare. Disattivala, o uniscila a un'altra voce.`);
    if (usi[v.id]) return alert(`"${v.nome}" compare in ${usi[v.id]} righe di chiusure: non si può cancellare. Disattivala, o uniscila a un'altra voce.`);
    if (!window.confirm(`Cancellare "${v.nome}" dal listino?`)) return;
    const { error } = await supabase.from('albatros_listino').delete().eq('id', v.id);
    if (error) return alert(`Errore: ${error.message}`);
    ricarica();
  };

  // Unire sposta tutte le righe della voce doppione sulla voce giusta, poi cancella il doppione.
  // I prezzi delle righe restano quelli praticati: si cambia solo a quale voce appartengono.
  const confermaUnione = async () => {
    const destinazione = listino.find(v => String(v.id) === String(unione.destinazioneId));
    if (!destinazione) return alert('Scegli la voce in cui unire.');
    if (!window.confirm(`Unire "${unione.voce.nome}" in "${destinazione.nome}"? Le sue ${usi[unione.voce.id] || 0} righe passano a "${destinazione.nome}" e "${unione.voce.nome}" sparisce dal listino.`)) return;
    setInCorso(true);
    try {
      const { error: e1 } = await supabase.from('albatros_righe').update({ voce_id: destinazione.id }).eq('voce_id', unione.voce.id);
      if (e1) return alert(`Errore nello spostare le righe: ${e1.message}`);
      // Anche gli acconti: senza, cancellando il doppione perderebbero la voce. Se la tabella non
      // c'è ancora non c'è niente da spostare.
      const { error: e3 } = await supabase.from('albatros_acconti').update({ voce_id: destinazione.id }).eq('voce_id', unione.voce.id);
      if (e3 && e3.code !== '42P01') return alert(`Errore nello spostare gli acconti: ${e3.message}`);
      // Le composizioni del listino e quelle copiate sulle righe che la citano come componente.
      const { error: e4 } = await supabase.from('albatros_listino_componenti').update({ componente_id: destinazione.id }).eq('componente_id', unione.voce.id);
      if (e4 && e4.code !== '42P01') return alert(`Errore nello spostare le composizioni: ${e4.message}`);
      if (usiComponente[unione.voce.id]) {
        const { data: citate, error: e5 } = await leggiTutte(() => supabase.from('albatros_righe').select('id, componenti')
          .contains('componenti', JSON.stringify([{ voce_id: unione.voce.id }])).order('id'));
        if (e5) return alert(`Errore nel leggere le righe composte: ${e5.message}`);
        for (const r of citate || []) {
          const componenti = r.componenti.map(c => (c.voce_id === unione.voce.id ? { ...c, voce_id: destinazione.id } : c));
          const { error } = await supabase.from('albatros_righe').update({ componenti }).eq('id', r.id);
          if (error) return alert(`Errore nel correggere le righe composte: ${error.message}`);
        }
      }
      const { error: e2 } = await supabase.from('albatros_listino').delete().eq('id', unione.voce.id);
      if (e2) return alert(`Righe spostate, ma la voce non si è cancellata: ${e2.message}`);
      setUnione(null);
      await ricarica();
    } finally {
      setInCorso(false);
    }
  };

  // --- Composizione ---
  const nomeVoce = (id) => listino.find(x => x.id === id)?.nome || '?';
  const testoComposizione = (v) => v.componenti.map(c => `${Number(c.quantita) !== 1 ? `${testoNumero(c.quantita)} ` : ''}${nomeVoce(c.componente_id)} ${euro(c.importo)}`).join(' + ');
  const eComponente = (id) => listino.some(x => (x.componenti || []).some(c => c.componente_id === id));
  // La matita: le composte nell'overlay coi loro componenti, le semplici sulla riga.
  const modifica = (v) => setVoceInForm({
    id: v.id, nome: v.nome, categoria: String(v.categoria_id ?? ''), prezzo: testoNumero(v.prezzo),
    ore: v.ore_campo == null ? '' : testoNumero(v.ore_campo), speciale: !!v.tariffa_speciale,
    composta: voceComposta(v),
    righe: (v.componenti || []).map(c => ({ componente_id: String(c.componente_id), quantita: testoNumero(c.quantita), importo: testoNumero(c.importo) })),
  });
  const rendiComposta = (attiva) => {
    if (attiva && voceInForm.id && eComponente(voceInForm.id)) return alert(`"${voceInForm.nome}" è un componente di un'altra voce composta: non può essere composta a sua volta.`);
    setVoceInForm(v => ({
      ...v, composta: attiva,
      // Una composta parte con due componenti da scrivere.
      righe: attiva && v.righe.length === 0 ? [COMPONENTE_VUOTO, COMPONENTE_VUOTO] : v.righe,
    }));
  };
  const cambiaComponente = (i, campo, valore) => setVoceInForm(v => {
    const righe = v.righe.map((r, j) => (j === i ? { ...r, [campo]: valore } : r));
    // Scegliendo il componente si propone il suo prezzo di listino.
    if (campo === 'componente_id' && !String(v.righe[i].importo).trim()) {
      const scelta = listino.find(x => String(x.id) === valore);
      if (scelta) righe[i] = { ...righe[i], importo: testoNumero(scelta.prezzo) };
    }
    return { ...v, righe };
  });
  const sommaScritta = voceInForm?.composta ? sommaComponenti(voceInForm.righe.map(r => ({ importo: leggiImporto(r.importo) || 0 }))) : 0;
  // Un componente non può essere una voce composta, né la voce stessa.
  const componibili = voceInForm?.composta ? listino.filter(x => x.id !== voceInForm.id && !voceComposta(x)).sort((a, b) => a.nome.localeCompare(b.nome)) : [];

  return (
    <div className="albatros-pagina no-print">
      <div className="albatros-card">
        <div className="albatros-testata">
          <label className="albatros-etichetta" style={{ flex: '1 1 160px' }}>Cerca
            <input type="text" value={cerca} onChange={(e) => setCerca(e.target.value)} className="albatros-campo" placeholder="Nome" />
          </label>
          <label className="albatros-etichetta" style={{ flex: '1 1 160px' }}>Categoria
            <select value={filtroCategoria} onChange={(e) => setFiltroCategoria(e.target.value)} className="albatros-campo">
              <option value="">Tutte</option>
              {albero.flatMap(c => [<option key={c.id} value={String(c.id)}>{c.nome}{c.gruppo ? ' (tutte)' : ''}</option>,
                ...c.figlie.map(f => <option key={f.id} value={String(f.id)}>{'\u00a0\u00a0\u00a0'}{f.nome}</option>)])}
              <option value="nessuna">Senza categoria</option>
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.88rem', alignSelf: 'flex-end', paddingBottom: '10px' }}>
            <input type="checkbox" checked={mostraArchiviate} onChange={(e) => setMostraArchiviate(e.target.checked)} /> Anche disattivate
          </label>
          <button type="button" className="btn-accent-inline albatros-bottone" style={{ marginLeft: 'auto', alignSelf: 'flex-end' }} disabled={!!voceInForm} onClick={() => setVoceInForm(VOCE_VUOTA)}>+ Nuova voce</button>
        </div>
        <p className="albatros-nota">Di solito non serve aggiungerle qui: le voci scritte nella Giornata entrano nel listino da sole.</p>

        {visibili.length === 0 && <p className="albatros-vuoto">Nessuna voce.</p>}
        {visibili.length > 0 && (
          <div style={{ overflowX: 'auto', marginTop: '12px' }}>
            <table className="albatros-tabella">
              <thead>
                <tr><th>Voce</th><th>Categoria</th><th className="num">Prezzo</th>{conOreCampo && <><th className="num" title="Ore di campo di una vendita">Ore campo</th><th title="Tariffa speciale (sconto)">Speciale</th></>}<th className="num">Usata</th>{puoCorreggere && <th title="Le voci spente non compaiono nella griglia della Giornata">Attiva</th>}{puoCorreggere && <th></th>}</tr>
              </thead>
              <tbody>
                {visibili.map(v => (
                  <tr key={v.id} style={{ cursor: 'default', opacity: v.attiva ? 1 : 0.55 }}>
                    {voceInForm?.id === v.id && !inOverlay ? <>
                      <td style={{ minWidth: '180px' }}><input type="text" value={voceInForm.nome} autoFocus onChange={(e) => setVoceInForm({ ...voceInForm, nome: e.target.value })} onKeyDown={tastiRiga}
                        className="albatros-campo" style={{ height: '32px', width: '100%' }} /></td>
                      <td><SceltaCategoria categorie={categorie} tipo="listino" valore={voceInForm.categoria} onChange={(x) => setVoceInForm({ ...voceInForm, categoria: x })} /></td>
                      <td className="num"><input type="text" inputMode="decimal" value={voceInForm.prezzo} onChange={(e) => setVoceInForm({ ...voceInForm, prezzo: e.target.value })} onKeyDown={tastiRiga}
                        className="albatros-campo albatros-importo" style={{ height: '32px', width: '80px' }} /></td>
                      {conOreCampo && (oreNellaRiga ? <>
                        <td className="num"><input type="text" inputMode="decimal" value={voceInForm.ore} placeholder="—" title="Ore campo; vuoto se non c'è campo" onChange={(e) => setVoceInForm({ ...voceInForm, ore: e.target.value })} onKeyDown={tastiRiga}
                          className="albatros-campo albatros-importo" style={{ height: '32px', width: '64px' }} /></td>
                        <td style={{ textAlign: 'center' }}><input type="checkbox" checked={!!voceInForm.speciale} title="Tariffa speciale (sconto)" onChange={(e) => setVoceInForm({ ...voceInForm, speciale: e.target.checked })} /></td>
                      </> : <><td className="num albatros-tenue">—</td><td /></>)}
                    </> : <>
                      <td><strong>{v.nome}</strong>{!v.attiva && <span className="albatros-tenue"> · disattivata</span>}
                        {voceComposta(v) && <div className="albatros-tenue" style={{ fontSize: '0.76rem' }}>= {testoComposizione(v)}</div>}</td>
                      <td>{voceComposta(v) ? <span className="albatros-tenue">Composta · nelle categorie dei componenti</span> : <span className="albatros-con-icona"><IconaCategoria categoria={categorie.find(c => c.id === v.categoria_id)} size={12} titolo={false} />{nomeCategoria(categorie, v.categoria_id)}</span>}</td>
                      <td className="num">{euro(v.prezzo)}</td>
                      {conOreCampo && <>
                        <td className="num">{Number(v.ore_campo) > 0 ? testoOre(v.ore_campo) : ''}</td>
                        <td>{v.tariffa_speciale && <span className="albatros-chip" style={{ padding: '1px 6px', fontSize: '0.72rem', cursor: 'default' }}>Speciale</span>}</td>
                      </>}
                    </>}
                    <td className="num" title={usiComponente[v.id] ? `e ${usiComponente[v.id]} come parte di voci composte` : undefined}>{usi[v.id] || 0}{usiComponente[v.id] ? <span className="albatros-tenue"> +{usiComponente[v.id]}</span> : ''}</td>
                    {puoCorreggere && (
                      <td>
                        <label className="albatros-interruttore" title={v.attiva ? 'Disattiva: sparisce dalla griglia' : 'Riattiva: torna nella griglia'}>
                          <input type="checkbox" checked={v.attiva} onChange={() => cambiaAttiva(v)} />
                          <span />
                        </label>
                      </td>
                    )}
                    {puoCorreggere && <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {voceInForm?.id === v.id && !inOverlay ? <>
                        <button type="button" className="btn-accent-inline" disabled={inCorso} onClick={salvaVoce} style={{ display: 'inline-flex', alignItems: 'center', fontSize: '0.78rem', padding: '3px 8px', marginRight: '4px' }}><Icona nome="salva" size={13} style={{ marginRight: '4px' }} />Salva</button>
                        <button type="button" className="btn-outline-annulla" disabled={inCorso} onClick={() => setVoceInForm(null)} style={{ display: 'inline-flex', alignItems: 'center', fontSize: '0.78rem', padding: '3px 8px', borderRadius: '4px' }}><Icona nome="annulla" size={13} style={{ marginRight: '4px' }} />Annulla</button>
                      </> : <>
                      <button type="button" className="btn-icon-action" title={voceInForm ? 'Finisci prima la voce che stai modificando' : voceComposta(v) ? 'Modifica la voce e i suoi componenti' : 'Modifica'} disabled={!!voceInForm} onClick={() => modifica(v)} style={{ marginRight: '4px' }}><Icona nome="modifica" size={14} style={{ marginRight: 0 }} /></button>
                      <button type="button" className="btn-icon-action" title="Unisci in un'altra voce" onClick={() => setUnione({ voce: v, destinazioneId: '' })} style={{ marginRight: '4px' }}><Icona nome="unisci" size={14} style={{ marginRight: 0 }} /></button>
                      <button type="button" className="btn-icon-action danger" title="Cancella" onClick={() => elimina(v)}><Icona nome="elimina" size={14} style={{ marginRight: 0 }} /></button>
                      </>}
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {inOverlay && (
        <div className="modal-form-backdrop" onClick={() => setVoceInForm(null)}>
          <div className="modal-form-box albatros-overlay" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={() => setVoceInForm(null)}>✕</button>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '1.1rem', color: '#0f172a' }}>{voceInForm.id ? `Modifica "${listino.find(x => x.id === voceInForm.id)?.nome || voceInForm.nome}"` : 'Nuova voce'}</h3>
            <div className="albatros-griglia-2">
              <label className="albatros-etichetta" style={{ gridColumn: '1 / -1' }}>Nome
                <input type="text" value={voceInForm.nome} autoFocus placeholder={voceInForm.composta ? 'Es. Merenda' : 'Es. Caffè, Campo 1h'} onChange={(e) => setVoceInForm({ ...voceInForm, nome: e.target.value })} className="albatros-campo" />
              </label>
              <label style={{ gridColumn: '1 / -1', display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.88rem' }}>
                <input type="checkbox" checked={!!voceInForm.composta} onChange={(e) => rendiComposta(e.target.checked)} />
                <span><strong>Voce composta</strong> <span className="albatros-tenue">· fatta di altre voci del listino, es. Merenda = Pizza + Coca Cola</span></span>
              </label>
              {!voceInForm.composta && <>
              <label className="albatros-etichetta">Categoria
                <SceltaCategoria categorie={categorie} tipo="listino" valore={voceInForm.categoria} onChange={(x) => setVoceInForm({ ...voceInForm, categoria: x })} />
              </label>
                <label className="albatros-etichetta">Prezzo €
                  <input type="text" inputMode="decimal" value={voceInForm.prezzo} placeholder="0,00" onChange={(e) => setVoceInForm({ ...voceInForm, prezzo: e.target.value })}
                    onKeyDown={(e) => e.key === 'Enter' && salvaVoce()} className="albatros-campo albatros-importo" />
                </label>
              </>}
              {!voceInForm.composta && categoriaConOreCampo(categorie, idCategoriaScelta(voceInForm.categoria, categorie, 'listino')) && <>
                <label className="albatros-etichetta">Ore campo
                  <input type="text" inputMode="decimal" value={voceInForm.ore} placeholder="Nessuna" title="Le ore di campo di una vendita; vuoto se non c'è campo"
                    onChange={(e) => setVoceInForm({ ...voceInForm, ore: e.target.value })} className="albatros-campo albatros-importo" />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.88rem', alignSelf: 'flex-end', paddingBottom: '10px' }}>
                  <input type="checkbox" checked={!!voceInForm.speciale} onChange={(e) => setVoceInForm({ ...voceInForm, speciale: e.target.checked })} /> Tariffa speciale (sconto)
                </label>
              </>}
            </div>

            {voceInForm.composta && <>
              <h4 className="albatros-titolo" style={{ margin: '16px 0 4px 0' }}>Componenti</h4>
              <p className="albatros-nota" style={{ marginTop: 0 }}>
                Per ogni voce, quanto vale nel prezzo. Nelle statistiche l'incasso va ai componenti, nelle loro categorie, e nella Giornata la voce si trova sotto quelle categorie. Cambiare i componenti non tocca le giornate già battute.
              </p>
              <table className="albatros-tabella">
                <thead><tr><th>Voce</th><th className="num">Quantità</th><th className="num">Importo €</th><th></th></tr></thead>
                <tbody>
                  {voceInForm.righe.map((r, i) => (
                    <tr key={i} style={{ cursor: 'default' }}>
                      <td style={{ minWidth: '160px' }}>
                        <select value={r.componente_id} onChange={(e) => cambiaComponente(i, 'componente_id', e.target.value)} className="albatros-campo" style={{ height: '32px', width: '100%' }}>
                          <option value="">Scegli…</option>
                          {componibili.filter(x => x.attiva || String(x.id) === r.componente_id).map(x => <option key={x.id} value={x.id}>{x.nome} · {euro(x.prezzo)}</option>)}
                        </select>
                      </td>
                      <td className="num"><input type="text" inputMode="decimal" value={r.quantita} onChange={(e) => cambiaComponente(i, 'quantita', e.target.value)} className="albatros-campo albatros-importo" style={{ height: '32px', width: '60px' }} /></td>
                      <td className="num"><input type="text" inputMode="decimal" value={r.importo} placeholder="0,00" onChange={(e) => cambiaComponente(i, 'importo', e.target.value)} className="albatros-campo albatros-importo" style={{ height: '32px', width: '80px' }} /></td>
                      <td><button type="button" className="btn-icon-action danger" title="Togli" onClick={() => setVoceInForm(v => ({ ...v, righe: v.righe.filter((_, j) => j !== i) }))}><Icona nome="elimina" size={13} style={{ marginRight: 0 }} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="albatros-link" style={{ marginTop: '8px' }} onClick={() => setVoceInForm(v => ({ ...v, righe: [...v.righe, COMPONENTE_VUOTO] }))}>+ Componente</button>
              <div className="albatros-riepilogo-chiusura">
                <div className="albatros-voce-q totale"><span>Prezzo{voceInForm.nome.trim() ? ` di ${voceInForm.nome.trim()}` : ''} <span className="albatros-tenue" style={{ fontWeight: 400, fontSize: '0.8rem' }}>(somma dei componenti)</span></span><span>{euro(sommaScritta)}</span></div>
              </div>
              {voceInForm.id && voceComposta(listino.find(x => x.id === voceInForm.id)) && <p className="albatros-nota">Togliendo la spunta "Voce composta" torna una voce semplice, col prezzo che scrivi.</p>}
            </>}

            <div style={{ display: 'flex', gap: '10px', marginTop: '16px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn-outline-annulla albatros-bottone" onClick={() => setVoceInForm(null)}>Annulla</button>
              <button type="button" className="btn-accent-inline albatros-bottone" disabled={inCorso} onClick={salvaVoce}><Icona nome="salva" />{voceInForm.id ? 'Salva' : 'Aggiungi'}</button>
            </div>
          </div>
        </div>
      )}

      {unione && (
        <div className="modal-form-backdrop" onClick={() => setUnione(null)}>
          <div className="modal-form-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '460px' }}>
            <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={() => setUnione(null)}>✕</button>
            <h3 style={{ margin: '0 0 8px 0', fontSize: '1.05rem', color: '#0288d1' }}>Unisci "{unione.voce.nome}"</h3>
            <p style={{ margin: '0 0 12px 0', fontSize: '0.85rem', color: '#475569' }}>
              Le sue {usi[unione.voce.id] || 0} righe passano alla voce che scegli, con i prezzi a cui sono state vendute. Poi "{unione.voce.nome}" sparisce dal listino.
            </p>
            <select value={unione.destinazioneId} onChange={(e) => setUnione({ ...unione, destinazioneId: e.target.value })} className="albatros-campo" style={{ width: '100%' }}>
              <option value="">Scegli la voce giusta…</option>
              {listino.filter(v => v.id !== unione.voce.id).sort((a, b) => a.nome.localeCompare(b.nome)).map(v => (
                <option key={v.id} value={v.id}>{v.nome} · {euro(v.prezzo)}{v.attiva ? '' : ' (disattivata)'}</option>
              ))}
            </select>
            <div style={{ display: 'flex', gap: '10px', marginTop: '14px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn-outline-annulla" onClick={() => setUnione(null)} style={{ padding: '8px 16px' }}>Annulla</button>
              <button type="button" className="btn-accent-inline" disabled={inCorso || !unione.destinazioneId} onClick={confermaUnione} style={{ padding: '8px 16px' }}>Unisci</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Listino
