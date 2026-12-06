import { alberoCategorie, foglieCategorie, nomeCategoria } from './calcolo'

// Tendina delle categorie di un tipo ('listino' o 'spesa'), lette dal Configuratore. Il valore
// segue idCategoriaScelta (calcolo.js). Una categoria archiviata resta nella tendina solo se è
// quella già assegnata, così modificare una voce vecchia non le cambia categoria di nascosto.
// Le categorie (delle spese e del listino) sono a due livelli (come nel modulo Spese di BFM): una categoria con
// sottocategorie fa da gruppo, e si sceglie l'ultimo livello.
const DA_SCEGLIERE = 'da-scegliere';

function SceltaCategoria({ categorie, tipo, valore, onChange, className = 'albatros-campo' }) {
  const sceglibili = foglieCategorie(categorie, tipo);
  // Nel listino, finché non si sceglie, la tendina chiede di scegliere (vedi idCategoriaScelta).
  const daScegliere = tipo === 'listino' && valore == null;
  const effettivo = daScegliere ? DA_SCEGLIERE : (valore ?? String(sceglibili[0]?.id ?? ''));
  // Quella già assegnata resta in elenco anche se archiviata, o se nel frattempo è diventata un gruppo.
  const assegnata = (categorie || []).find(c => String(c.id) === effettivo);
  const fuoriElenco = assegnata && !sceglibili.some(c => c.id === assegnata.id) ? assegnata : null;
  // Per le spese "Senza categoria" non si sceglie: se manca, la tendina chiede di sceglierla e la
  // spesa (o la voce) resta da completare. Il listino ce l'ha ancora.
  const senza = tipo !== 'spesa';
  return (
    <select value={effettivo} onChange={(e) => onChange(e.target.value)} className={className}>
      {!senza && effettivo === '' && <option value="" disabled>Scegli la categoria…</option>}
      {daScegliere && <option value={DA_SCEGLIERE} disabled>Scegli la categoria…</option>}
      {fuoriElenco && <option value={String(fuoriElenco.id)}>{nomeCategoria(categorie, fuoriElenco.id)}{fuoriElenco.attiva ? '' : ' (archiviata)'}</option>}
      {alberoCategorie(categorie, tipo).filter(c => !c.gruppo || c.figlie.length).map(c => (c.gruppo
        ? <optgroup key={c.id} label={c.nome}>{c.figlie.map(f => <option key={f.id} value={String(f.id)}>{f.nome}</option>)}</optgroup>
        : <option key={c.id} value={String(c.id)}>{c.nome}</option>))}
      {senza && <option value="">Senza categoria</option>}
    </select>
  );
}

export default SceltaCategoria
