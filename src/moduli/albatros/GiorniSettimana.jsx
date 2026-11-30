import { useState } from 'react'
import { andamentoSettimanale, settimaneAndamento, aggiungiGiorni, euro, testoOre } from './calcolo'

// ============================================================
// Quali giorni della settimana lavorano meno, nel periodo scelto sopra (Cruscotto > Incassi).
// - L'istogramma: la media per giornata chiusa di ogni giorno, con la media di tutte le giornate e
//   il giorno più debole in evidenza. Toccando una colonna si vede il dettaglio.
// - La griglia: ogni settimana una riga, per capire se un giorno è debole sempre o solo ogni tanto,
//   col totale della settimana e la sua barra.
// Si misura l'incasso o le ore campo, che dicono meglio quanta gente c'era.
// Un giorno senza giornate chiuse non vale zero: non si conta.
// ============================================================

const GIORNI = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
// Sotto queste giornate per giorno della settimana la media dice poco.
const POCHE = 4;
// La griglia va dal chiaro (poco) allo scuro (tanto), in una tinta sola.
const SCALA = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#1c5cab'];
const breve = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
const percento = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x * 100))}%`;

function GiorniSettimana({ giornate }) {
  const [scelta, setScelta] = useState('incasso');
  const [attivo, setAttivo] = useState(null);
  const conOre = giornate.some(g => g.ore > 0);
  const misura = conOre ? scelta : 'incasso';
  const testo = (v) => (v == null ? '—' : misura === 'ore' ? testoOre(v) : euro(v));
  // Sulle colonne e nella griglia bastano gli euro interi: i centesimi sono nel dettaglio.
  const corto = (v) => (v == null ? '—' : misura === 'ore' ? String(Math.round(v * 10) / 10).replace('.', ',') : Math.round(v).toLocaleString('it-IT'));

  const { giorni, media, massimo, debole } = andamentoSettimanale(giornate, misura);
  const settimane = settimaneAndamento(giornate, misura);
  const maxCella = Math.max(0, ...settimane.flatMap(s => s.giorni.map(v => v ?? 0)));
  const maxSettimana = Math.max(0, ...settimane.map(s => s.totale));
  const livello = (v) => (maxCella > 0 ? Math.min(SCALA.length - 1, Math.max(0, Math.floor((v / maxCella) * SCALA.length))) : 0);
  const scarto = (g) => (media > 0 && g.media != null ? g.media / media - 1 : null);
  const pochi = giorni.some(g => g.numero > 0 && g.numero < POCHE);
  const dettaglio = attivo == null ? null : giorni[attivo];

  return (
    <section className="albatros-andamento">
      <div className="albatros-andamento-testa">
        <h3 className="albatros-titolo" style={{ margin: 0 }}>Giorni della settimana</h3>
        {conOre && (
          <div className="albatros-filtri-listino" style={{ marginBottom: 0 }}>
            <button type="button" className={`albatros-chip ${misura === 'incasso' ? 'attivo' : ''}`} onClick={() => setScelta('incasso')}>Incasso</button>
            <button type="button" className={`albatros-chip ${misura === 'ore' ? 'attivo' : ''}`} onClick={() => setScelta('ore')}>Ore campo</button>
          </div>
        )}
      </div>
      <p className="albatros-nota" style={{ margin: '4px 0 0' }}>
        {misura === 'ore' ? 'Ore campo' : 'Incasso'} in media per giornata chiusa{misura === 'incasso' ? ', in euro' : ', in ore: contano solo le voci scritte nelle chiusure'}.
        {debole && <> Il giorno più debole è <strong>{GIORNI[debole.giorno].toLowerCase()}</strong>: {testo(debole.media)}, {percento(scarto(debole))} rispetto alla media di tutte le giornate.</>}
      </p>
      {pochi && <p className="albatros-nota" style={{ margin: '4px 0 0' }}>Alcuni giorni hanno meno di {POCHE} giornate chiuse: il confronto è indicativo. Con Anno è più affidabile.</p>}

      <div className="albatros-istogramma" onMouseLeave={() => setAttivo(null)}>
        {/* Sul telefono non c'è posto accanto alla linea della media: la si spiega qui sopra. */}
        {media > 0 && <p className="albatros-istogramma-legenda"><i />media di tutte le giornate: {corto(media)}</p>}
        <div className="albatros-istogramma-area">
          {media > 0 && massimo > 0 && (
            <div className="albatros-istogramma-media" style={{ bottom: `${(media / massimo) * 100}%` }}><span>media {corto(media)}</span></div>
          )}
          {giorni.map(g => (
            <button key={g.giorno} type="button" className={`albatros-istogramma-colonna ${attivo === g.giorno ? 'attiva' : ''}`}
              aria-label={`${GIORNI[g.giorno]}: ${g.numero ? `${testo(g.media)} in media su ${g.numero} giornate` : 'nessuna giornata chiusa'}`}
              onMouseEnter={() => setAttivo(g.giorno)} onFocus={() => setAttivo(g.giorno)} onBlur={() => setAttivo(null)} onClick={() => setAttivo(g.giorno)}>
              <span className="albatros-istogramma-valore">{corto(g.media)}</span>
              <span className={`albatros-istogramma-barra ${debole?.giorno === g.giorno ? 'debole' : ''}`}
                style={{ height: `${massimo > 0 && g.media != null ? (g.media / massimo) * 100 : 0}%` }} />
            </button>
          ))}
          {dettaglio && (
            <div className="albatros-istogramma-dettaglio" role="status"
              style={dettaglio.giorno < 4 ? { left: `calc(${((dettaglio.giorno + 1) / 7) * 100}% + 4px)` } : { right: `calc(${((7 - dettaglio.giorno) / 7) * 100}% + 4px)` }}>
              <strong>{testo(dettaglio.media)}</strong>
              <span>{GIORNI[dettaglio.giorno]}, {dettaglio.numero === 1 ? '1 giornata' : `${dettaglio.numero} giornate`}</span>
              {dettaglio.numero > 0 && <>
                {scarto(dettaglio) != null && <span>{percento(scarto(dettaglio))} sulla media</span>}
                <span>mediana {testo(dettaglio.mediana)}</span>
                <span>da {testo(dettaglio.minimo)} a {testo(dettaglio.massimo)}</span>
              </>}
            </div>
          )}
        </div>
        <div className="albatros-istogramma-giorni">
          {giorni.map(g => (
            <span key={g.giorno}>
              <b>{GIORNI[g.giorno].slice(0, 3)}</b>
              <small>{debole?.giorno === g.giorno ? 'più debole' : g.numero === 0 ? 'nessuna' : `${g.numero} gg`}</small>
            </span>
          ))}
        </div>
      </div>

      <details className="albatros-andamento-tabella">
        <summary>Vedi i numeri</summary>
        <div style={{ overflowX: 'auto' }}>
          <table className="albatros-tabella">
            <thead><tr><th>Giorno</th><th className="num">Giornate</th><th className="num">Media</th><th className="num">Sulla media</th><th className="num" title="Metà delle giornate sta sotto, metà sopra: una serata eccezionale non la sposta">Mediana</th><th className="num">Minimo</th><th className="num">Massimo</th><th className="num">Totale</th></tr></thead>
            <tbody>
              {giorni.map(g => (
                <tr key={g.giorno} style={{ cursor: 'default' }}>
                  <td>{GIORNI[g.giorno]}</td>
                  <td className="num">{g.numero}</td>
                  <td className="num"><strong>{testo(g.media)}</strong></td>
                  <td className="num">{scarto(g) == null ? '—' : percento(scarto(g))}</td>
                  <td className="num">{testo(g.mediana)}</td>
                  <td className="num">{testo(g.minimo)}</td>
                  <td className="num">{testo(g.massimo)}</td>
                  <td className="num">{testo(g.totale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {settimane.length > 1 && (<>
        <h4 className="albatros-andamento-sottotitolo">Settimana per settimana</h4>
        <p className="albatros-nota" style={{ margin: 0 }}>Più scuro = {misura === 'ore' ? 'più ore' : 'più incasso'}. Il trattino è un giorno senza giornata chiusa; a inizio e fine periodo una settimana può essere incompleta.</p>
        <div className="albatros-griglia-settimane">
          <table>
            <thead><tr><th>Settimana</th>{GIORNI.map(g => <th key={g} className="cella">{g.slice(0, 3)}</th>)}<th className="totale">Totale</th></tr></thead>
            <tbody>
              {settimane.map(s => (
                <tr key={s.lunedi}>
                  <th scope="row">{breve(s.lunedi)} – {breve(aggiungiGiorni(s.lunedi, 6))}</th>
                  {s.giorni.map((v, i) => (
                    <td key={i} className="cella" title={`${GIORNI[i]} ${breve(aggiungiGiorni(s.lunedi, i))}: ${v == null ? 'nessuna giornata chiusa' : testo(v)}`}
                      style={v == null ? undefined : { background: SCALA[livello(v)], color: livello(v) >= 4 ? '#fff' : '#0f172a' }}>
                      {corto(v)}
                    </td>
                  ))}
                  <td className="totale" title={testo(s.totale)}>
                    <span className="albatros-totale-settimana">
                      <span className="pista"><span style={{ width: `${maxSettimana > 0 ? (s.totale / maxSettimana) * 100 : 0}%` }} /></span>
                      <b>{corto(s.totale)}</b>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
    </section>
  );
}

export default GiorniSettimana
