import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import Icona from '../../components/Icona'
import { alberoCategorie } from '../../lib/banca'

// ============================================================
// L'editor di un albero di categorie a due livelli (categoria e sottocategoria), uguale per le spese
// e per gli incassi: cambia solo la tabella. Si aggiungono, si rinominano (sulla riga, aperta col
// pulsante matita, e scritta con Salva), si ordinano fra sorelle;
// una voce usata non si cancella, si archivia e sparisce dalle scelte.
// ============================================================

// L'albero di una tabella di categorie. `usi(c)` dice quante volte una voce è usata: una voce usata
// non si elimina, e una che diventa padre lo dice prima.
function EditorCategorie({ tabella, categorie, usi, ricarica, titolo, nota }) {
  const [nuove, setNuove] = useState({});
  // La voce che si sta rinominando: una per volta.
  const [inModifica, setInModifica] = useState(null);
  const [inCorso, setInCorso] = useState(false);

  const albero = alberoCategorie(categorie, { ancheArchiviate: true });

  const scrivi = async (fn) => {
    setInCorso(true);
    try {
      const { error } = await fn();
      if (error) {
        alert(error.code === '23505' ? 'Esiste già una voce con questo nome a questo livello.' : `Errore: ${error.message}`);
        return false;
      }
      await ricarica();
      return true;
    } finally {
      setInCorso(false);
    }
  };

  // padre: null per una categoria di primo livello, altrimenti la categoria che la contiene.
  const aggiungi = async (padre) => {
    const chiave = padre?.id ?? 'radice';
    const nome = (nuove[chiave] || '').trim().replace(/\s+/g, ' ');
    if (!nome) return;
    const sorelle = padre ? padre.figlie : albero;
    // Una categoria che diventa padre: le spese che la usavano restano lì, ma tornano da completare
    // finché non si sceglie la sottocategoria. Meglio dirlo prima.
    if (padre && padre.figlie.length === 0 && usi(padre) > 0
      && !window.confirm(`"${padre.nome}" è già usata ${usi(padre) === 1 ? 'una volta' : `${usi(padre)} volte`}. Con una sottocategoria, quelle voci torneranno da completare finché non scegli la sottocategoria. Procedere?`)) return;
    if (await scrivi(() => supabase.from(tabella).insert([{ nome, padre_id: padre?.id ?? null, ordine: Math.max(0, ...sorelle.map(c => c.ordine)) + 1 }]))) {
      setNuove({ ...nuove, [chiave]: '' });
    }
  };
  const salvaNome = async () => {
    const c = categorie.find(x => x.id === inModifica.id);
    const nome = inModifica.nome.trim().replace(/\s+/g, ' ');
    if (!nome) return alert('Scrivi il nome.');
    if (nome === c.nome) return setInModifica(null);
    if (await scrivi(() => supabase.from(tabella).update({ nome }).eq('id', c.id))) setInModifica(null);
  };
  // Sposta una categoria fra le sue sorelle (con le frecce o trascinandola) e rinumera tutte 1..n:
  // l'ordine scritto qui è quello di tendine, filtri e viste.
  const riordina = async (sorelle, da, a) => {
    if (da === a || da < 0 || a < 0 || a >= sorelle.length) return;
    const nuovo = [...sorelle];
    const [presa] = nuovo.splice(da, 1);
    nuovo.splice(a, 0, presa);
    await scrivi(async () => {
      for (const [k, c] of nuovo.entries()) {
        if (c.ordine === k + 1) continue;
        const { error } = await supabase.from(tabella).update({ ordine: k + 1 }).eq('id', c.id);
        if (error) return { error };
      }
      return { error: null };
    });
  };
  const sposta = (sorelle, i, verso) => riordina(sorelle, i, i + verso);
  // Il trascinamento: si prende una riga e la si lascia su una sorella, che le fa posto.
  const [trascinata, setTrascinata] = useState(null);
  const [sopra, setSopra] = useState(null);
  const trascinabile = (c, sorelle, i, attivo) => (!attivo ? {} : {
    draggable: true,
    onDragStart: (e) => { e.dataTransfer.effectAllowed = 'move'; setTrascinata(c.id); },
    onDragEnd: () => { setTrascinata(null); setSopra(null); },
    onDragOver: (e) => { if (trascinata != null && sorelle.some(x => x.id === trascinata)) { e.preventDefault(); setSopra(c.id); } },
    onDragLeave: () => setSopra(x => (x === c.id ? null : x)),
    onDrop: (e) => { e.preventDefault(); const da = sorelle.findIndex(x => x.id === trascinata); setTrascinata(null); setSopra(null); if (da >= 0) riordina(sorelle, da, i); },
  });
  const stileTrascina = (c) => ({ cursor: 'grab', ...(sopra === c.id && trascinata !== c.id ? { boxShadow: 'inset 0 2px 0 #2563eb' } : {}), ...(trascinata === c.id ? { opacity: 0.4 } : {}) });
  const elimina = async (c) => {
    if (!window.confirm(`Eliminare "${c.nome}"?`)) return;
    await scrivi(() => supabase.from(tabella).delete().eq('id', c.id));
  };

  const riga = (c, sorelle, i, sotto) => {
    const n = usi(c);
    const eliminabile = n === 0 && !(c.figlie?.length);
    return (
      <div className="albatros-riga" {...trascinabile(c, sorelle, i, !inCorso && !inModifica)} title="Trascina per spostarla"
        style={{ gap: '8px', opacity: c.attiva ? 1 : 0.55, flexWrap: 'wrap', paddingLeft: sotto ? '28px' : 0, ...stileTrascina(c) }}>
        <span style={{ whiteSpace: 'nowrap' }}>
          <button type="button" className="btn-icon-action" title="Su" disabled={inCorso || i === 0} onClick={() => sposta(sorelle, i, -1)}>▲</button>
          <button type="button" className="btn-icon-action" title="Giù" disabled={inCorso || i === sorelle.length - 1} onClick={() => sposta(sorelle, i, 1)}>▼</button>
        </span>
        {sotto && <span className="albatros-tenue">›</span>}
        {inModifica?.id === c.id
          ? <input type="text" value={inModifica.nome} autoFocus onChange={(e) => setInModifica({ ...inModifica, nome: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') salvaNome(); if (e.key === 'Escape') setInModifica(null); }} className="albatros-campo"
              style={{ flex: '1 1 180px', height: '34px', fontWeight: sotto ? 400 : 600 }} />
          : <span style={{ flex: '1 1 180px', fontWeight: sotto ? 400 : 600 }}>{c.nome}</span>}
        <span className="albatros-tenue" style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{n === 1 ? '1 uso' : `${n} usi`}</span>
        {inModifica?.id === c.id ? <span style={{ whiteSpace: 'nowrap' }}>
                            <button type="button" className="btn-accent-inline" disabled={inCorso} onClick={salvaNome} style={{ display: 'inline-flex', alignItems: 'center', fontSize: '0.78rem', padding: '3px 8px' }}><Icona nome="salva" size={13} style={{ marginRight: '4px' }} />Salva</button>
                            <button type="button" className="btn-outline-annulla" disabled={inCorso} onClick={() => setInModifica(null)} style={{ display: 'inline-flex', alignItems: 'center', fontSize: '0.78rem', padding: '3px 8px', borderRadius: '4px' }}><Icona nome="annulla" size={13} style={{ marginRight: '4px' }} />Annulla</button>
                          </span>
          : <button type="button" className="btn-icon-action" title={inModifica ? 'Finisci prima la voce che stai modificando' : 'Rinomina'} disabled={!!inModifica} onClick={() => setInModifica({ id: c.id, nome: c.nome })}><Icona nome="modifica" size={14} style={{ marginRight: 0 }} /></button>}
        <button type="button" className="albatros-chip" disabled={inCorso} onClick={() => scrivi(() => supabase.from(tabella).update({ attiva: !c.attiva }).eq('id', c.id))}>
          {c.attiva ? 'Archivia' : 'Riattiva'}
        </button>
        {eliminabile && <button type="button" className="btn-icon-action danger" title="Elimina" disabled={inCorso} onClick={() => elimina(c)}><Icona nome="elimina" size={14} style={{ marginRight: 0 }} /></button>}
      </div>
    );
  };

  const nuovaVoce = (padre) => {
    const chiave = padre?.id ?? 'radice';
    return (
      <div style={{ display: 'flex', gap: '8px', marginTop: '6px', paddingLeft: padre ? '28px' : 0 }}>
        <input type="text" value={nuove[chiave] || ''} placeholder={padre ? `Nuova sottocategoria di ${padre.nome}` : 'Nuova categoria'}
          onChange={(e) => setNuove({ ...nuove, [chiave]: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && aggiungi(padre)}
          className="albatros-campo" style={{ height: '34px' }} />
        <button type="button" className={padre ? 'albatros-chip' : 'btn-accent-inline albatros-bottone'} disabled={inCorso} onClick={() => aggiungi(padre)}>+ Aggiungi</button>
      </div>
    );
  };

  return (
      <div className="albatros-card">
        <div className="albatros-titolo" style={{ fontWeight: 700, color: '#0f172a' }}>{titolo}</div>
        <p className="albatros-nota" style={{ marginTop: '2px' }}>{nota}</p>
        {albero.length === 0 && <p className="albatros-vuoto">Nessuna categoria.</p>}
        {albero.map((c, i) => (
          <div key={c.id} style={{ marginTop: '10px', paddingTop: '8px', borderTop: i ? '1px solid #f1f5f9' : 'none' }}>
            {riga(c, albero, i, false)}
            {c.figlie.map((f, k) => <div key={f.id}>{riga(f, c.figlie, k, true)}</div>)}
            {c.attiva && nuovaVoce(c)}
          </div>
        ))}
        <div style={{ marginTop: '14px' }}>{nuovaVoce(null)}</div>
      </div>
  );
}

export default EditorCategorie
