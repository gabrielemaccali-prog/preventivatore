import { useMemo } from 'react'
import { STATO_PREVENTIVO, statoPreventivoDi, CATEGORIA_ANNULLAMENTO, emessoNelGestionale, ETICHETTA_INIZIO_GESTIONALE } from '../../lib/costanti'
import { estraiDateDaPeriodo } from '../../lib/utils'
import FiltroPeriodo from '../albatros/FiltroPeriodo'
import { intervalloPeriodo } from '../albatros/calcolo'

// I preventivi di prima del gestionale (INIZIO_GESTIONALE) restano fuori con la spunta, attiva di
// partenza: chiusi tutti a posteriori, direbbero quanti non ne abbiamo seguiti, non quanti ne vinciamo.

const COLORE = { vinti: '#16a34a', persi: '#94a3b8', spariti: '#f59e0b', scaduti: '#fdba74', aperti: '#cbd5e1' };

// Le divisioni, ognuna con le sue fasce nell'ordine in cui si leggono. `fascia` riceve il
// preventivo e restituisce l'id di una fascia, o null quando il dato manca.
const giorniDiAnticipo = (p) => {
  const inizio = estraiDateDaPeriodo(p.periodo).inizio;
  if (!inizio || !p.dataEmissione) return null;
  return (new Date(inizio) - new Date(String(p.dataEmissione).slice(0, 10))) / 864e5;
};
const quantiGiochi = (p) => (Array.isArray(p.gonfiabili) ? p.gonfiabili : []).filter(Boolean).reduce((s, g) => s + (parseInt(g.quantita, 10) || 1), 0);
const fasce = (soglie, unita, ultima) => soglie.map((s, i) => ({
  id: String(i), etichetta: i === 0 ? `fino a ${s}${unita}` : `${soglie[i - 1]}–${s}${unita}`, max: s,
})).concat([{ id: String(soglie.length), etichetta: ultima || `oltre ${soglie[soglie.length - 1]}${unita}`, max: Infinity }]);
const inFascia = (elenco, v) => (v == null ? null : elenco.find(f => v <= f.max)?.id ?? null);
// Con il prezzo concordato il fornitore da' un prezzo tutto compreso, trasporto incluso, e il
// preventivatore non calcola i km: la distanza non manca per sbaglio, non e' mai stata chiesta.
const tuttoConcordato = (p) => {
  const righe = (Array.isArray(p.gonfiabili) ? p.gonfiabili : []).filter(Boolean);
  return righe.length > 0 && righe.every(g => g.concordato);
};

const DIVISIONI = (kmDi) => {
  const km = fasce([30, 80, 200], ' km').concat([{ id: 'conc', etichetta: 'prezzo concordato: km non calcolati', max: -Infinity }]);
  const euro = [{ id: '0', etichetta: 'fino a €500', max: 500 }, { id: '1', etichetta: '€500–1.000', max: 1000 }, { id: '2', etichetta: '€1.000–2.000', max: 2000 }, { id: '3', etichetta: 'oltre €2.000', max: Infinity }];
  const anticipo = fasce([14, 45, 90], ' giorni');
  const giochi = [{ id: '1', etichetta: '1 gioco', max: 1 }, { id: '2', etichetta: '2 giochi', max: 2 }, { id: '3', etichetta: '3 o più giochi', max: Infinity }];
  return [
    { id: 'km', titolo: 'Distanza', sotto: 'km di sola andata fino alla destinazione', elenco: km, mancante: 'km non calcolati', fascia: (p) => { const v = kmDi(p); return v == null && tuttoConcordato(p) ? 'conc' : inFascia(km, v); } },
    { id: 'valore', titolo: 'Importo', sotto: 'il totale di vendita del preventivo', elenco: euro, fascia: (p) => inFascia(euro, parseFloat(p.totaleVendita) || 0) },
    { id: 'anticipo', titolo: 'Anticipo', sotto: 'giorni fra l\'emissione e l\'evento', elenco: anticipo, mancante: 'data dell\'evento non scritta', fascia: (p) => { const g = giorniDiAnticipo(p); return g == null ? null : inFascia(anticipo, Math.max(0, g)); } },
    { id: 'giochi', titolo: 'Giochi nel preventivo', sotto: 'quanti giochi propone', elenco: giochi, fascia: (p) => inFascia(giochi, quantiGiochi(p) || null) },
    { id: 'opzioni', titolo: 'Formula', sotto: 'una proposta sola o più soluzioni fra cui scegliere', elenco: [{ id: 'no', etichetta: 'Proposta singola' }, { id: 'si', etichetta: 'Con opzioni' }], fascia: (p) => (p.mostraComeOpzioni ? 'si' : 'no') },
  ];
};

// Sotto questi casi chiusi una percentuale cambia di dieci punti con un preventivo: si mostra, ma
// sbiadita, perche' non la si legga come una tendenza.
const POCHI_CASI = 8;

export default function AnalisiPreventivi({ preventivi, esitoDi, kmDi, sogliaKm, periodo, onPeriodo, soloVicini, onSoloVicini, senzaOpzioni, onSenzaOpzioni, soloGestionale, onSoloGestionale, schermoStretto }) {
  const stat = useMemo(() => {
    const intervallo = periodo.tipo === 'tutto' ? null : intervalloPeriodo(periodo);
    const righe = preventivi.filter(p => {
      const data = String(p.dataEmissione || '').slice(0, 10);
      if (!data) return false;
      if (soloGestionale && !emessoNelGestionale(p)) return false;
      if (intervallo && (data < intervallo[0] || data > intervallo[1])) return false;
      if (senzaOpzioni && p.mostraComeOpzioni) return false;
      if (soloVicini) { const km = kmDi(p); if (km == null || km > sogliaKm) return false; }
      return esitoDi(p) !== null;
    });
    // Un preventivo e' vinto, perso o ancora aperto (esitoDi, come la scheda Preventivi: chi e' in
    // Azione richiesta non ha risposto entro la validita' e conta come perso). Fra i persi si tengono a
    // parte chi e' sparito e chi e' scaduto senza che nessuno l'abbia ancora chiuso: il primo e' la
    // domanda da cui e' nata questa scheda, il secondo e' lavoro ancora da fare.
    const conta = (elenco) => {
      const c = { n: elenco.length, vinti: 0, persi: 0, spariti: 0, scaduti: 0, aperti: 0, recall: 0, valoreVinto: 0 };
      elenco.forEach(p => {
        const esito = esitoDi(p);
        if (esito === 'vinto') { c.vinti++; c.valoreVinto += parseFloat(p.totaleVendita) || 0; }
        else if (esito === 'perso') {
          if (statoPreventivoDi(p) === STATO_PREVENTIVO.AZIONE_RICHIESTA) c.scaduti++;
          else if (p.categoriaAnnullamento === CATEGORIA_ANNULLAMENTO.NESSUNA_RISPOSTA) c.spariti++;
          else c.persi++;
        } else {
          c.aperti++;
          if (statoPreventivoDi(p) === STATO_PREVENTIVO.RECALL) c.recall++;
        }
      });
      c.chiusi = c.vinti + c.persi + c.spariti + c.scaduti;
      c.hit = c.chiusi > 0 ? (c.vinti / c.chiusi) * 100 : null;
      return c;
    };
    const divisioni = DIVISIONI(kmDi).map(d => {
      const gruppi = Object.fromEntries(d.elenco.map(f => [f.id, []]));
      const senzaDato = [];
      righe.forEach(p => { const f = d.fascia(p); (f != null && gruppi[f] ? gruppi[f] : senzaDato).push(p); });
      const fasceConDati = d.elenco.map(f => ({ ...f, ...conta(gruppi[f.id]) })).filter(f => f.n > 0);
      if (senzaDato.length) fasceConDati.push({ id: 'nd', etichetta: d.mancante || 'dato mancante', ...conta(senzaDato) });
      return { ...d, fasce: fasceConDati };
    });
    return { totale: conta(righe), divisioni };
  }, [preventivi, esitoDi, kmDi, sogliaKm, periodo, soloVicini, senzaOpzioni, soloGestionale]);

  const t = stat.totale;
  const pc = (v) => (v == null ? '—' : `${v.toFixed(0)}%`);
  const euro = (v) => `€${Math.round(v).toLocaleString('it-IT')}`;
  const riquadro = (titolo, valore, sotto, colore) => (
    <div style={{ flex: '1 1 150px', borderLeft: `4px solid ${colore}`, padding: '2px 0 2px 10px' }}>
      <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{titolo}</div>
      <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#0f172a' }}>{valore}</div>
      <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{sotto}</div>
    </div>
  );

  return (
    <>
      <h2 style={{ margin: 0 }}>Dove vinciamo <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#777' }}>(preventivi per data di emissione{soloGestionale ? `, dal ${ETICHETTA_INIZIO_GESTIONALE}` : ''})</span></h2>
      <p className="descrizione-pagina">
        Il tasso di conversione (hit rate) diviso per distanza, importo, anticipo e formula: dice su quali richieste vale la pena
        insistere e su quali no. È calcolato sui preventivi <strong>chiusi</strong> — vinti, persi o spariti — perché quelli ancora aperti non hanno
        ancora un esito; chi è in <strong>Azione richiesta</strong> non ha risposto entro la validità e conta come perso, come nella scheda Preventivi.
        Gli <strong>scaduti</strong> sono quelli in Azione richiesta: non ancora chiusi, ma senza risposta oltre la validità. Di partenza si guarda dal {ETICHETTA_INIZIO_GESTIONALE}, da quando i preventivi si seguono nel gestionale: quelli di prima sono stati chiusi tutti a posteriori e
        direbbero quanti non ne abbiamo seguiti, non quanti ne vinciamo. Togliendo la spunta si rivedono. Le richieste non valide e i passaggi a un'altra nostra formula restano fuori.
      </p>

      <div className="filtri-storico" style={{ flexWrap: 'wrap' }}>
        <div className="filtro-group" style={{ flex: '2 1 320px' }}>
          <label>Periodo di emissione:</label>
          <div><FiltroPeriodo periodo={periodo} onChange={onPeriodo} conTutto /></div>
        </div>
        <div className="filtro-group" style={{ flex: '0 1 auto' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title={`Tiene solo i preventivi con destinazione entro ${sogliaKm} km di sola andata; quelli senza distanza calcolata restano fuori`}>
            <input type="checkbox" checked={soloVicini} onChange={(e) => onSoloVicini(e.target.checked)} />
            Entro i {sogliaKm} km
          </label>
        </div>
        <div className="filtro-group" style={{ flex: '0 1 auto' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title="Le offerte con più soluzioni alternative fra cui il cliente sceglie">
            <input type="checkbox" checked={senzaOpzioni} onChange={(e) => onSenzaOpzioni(e.target.checked)} />
            Rimuovi preventivi con opzioni
          </label>
        </div>
        <div className="filtro-group" style={{ flex: '0 1 auto' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginBottom: 0, paddingBottom: '9px' }} title={`Toglie i preventivi emessi prima del ${ETICHETTA_INIZIO_GESTIONALE}, quando l'app non era ancora il gestionale: sono stati chiusi tutti a posteriori, senza essere seguiti`}>
            <input type="checkbox" checked={soloGestionale} onChange={(e) => onSoloGestionale(e.target.checked)} />
            Solo emessi dal {ETICHETTA_INIZIO_GESTIONALE}
          </label>
        </div>
      </div>

      <div className="admin-table-box-full" style={{ marginTop: '20px', padding: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Hit rate</span>
          <span style={{ fontSize: '1.8rem', fontWeight: 700, color: '#0f172a' }}>{pc(t.hit)}</span>
          <span style={{ fontSize: '0.9rem', color: '#475569' }}>{t.vinti} vinti su {t.chiusi} chiusi · {t.n} preventivi emessi</span>
          {t.chiusi - t.scaduti > 0 && <span style={{ fontSize: '0.82rem', color: '#94a3b8' }}>· {pc((t.vinti / (t.chiusi - t.scaduti)) * 100)} senza gli scaduti</span>}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '14px' }}>
          {riquadro('Vinti', t.vinti, `${euro(t.valoreVinto)} di vendita`, COLORE.vinti)}
          {riquadro('Persi', t.persi, 'con un motivo: prezzo, evento annullato…', COLORE.persi)}
          {riquadro('Spariti', t.spariti, t.chiusi > 0 ? `${pc((t.spariti / t.chiusi) * 100)} dei chiusi: nessuna risposta` : 'nessuna risposta', COLORE.spariti)}
          {riquadro('Scaduti', t.scaduti, 'in Azione richiesta: da sentire o chiudere', COLORE.scaduti)}
          {riquadro('Aperti', t.aperti, t.recall > 0 ? `di cui ${t.recall} in recall` : 'ancora senza esito', COLORE.aperti)}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: schermoStretto ? '1fr' : 'repeat(auto-fit, minmax(420px, 1fr))', gap: '16px', marginTop: '16px' }}>
        {stat.divisioni.map(d => (
          <div key={d.id} className="admin-table-box-full" style={{ padding: '14px 16px' }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>{d.titolo}</h3>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '10px' }}>{d.sotto}</div>
            {d.fasce.length === 0 ? <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: 0 }}>Nessun preventivo.</p> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {d.fasce.map(f => {
                  const pochi = f.chiusi < POCHI_CASI;
                  return (
                    <div key={f.id} title={`${f.etichetta}: ${f.vinti} vinti, ${f.persi} persi, ${f.spariti} spariti, ${f.scaduti} scaduti, ${f.aperti} aperti${f.recall ? ` (${f.recall} in recall)` : ''}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', fontSize: '0.82rem' }}>
                        <span style={{ color: '#334155' }}>{f.etichetta}</span>
                        <span style={{ whiteSpace: 'nowrap' }}>
                          <strong style={{ color: pochi ? '#94a3b8' : '#0f172a', fontSize: '0.95rem' }}>{pc(f.hit)}</strong>
                          <span style={{ color: '#94a3b8', marginLeft: '6px' }}>{f.vinti}/{f.chiusi}{f.aperti > 0 ? ` · ${f.aperti} aperti` : ''}</span>
                        </span>
                      </div>
                      {/* La barra e' il gruppo intero, diviso per esito: verde quanto si vince, ambra
                          quanto sparisce, arancio chiaro quanto e' scaduto, grigio quanto si perde con un motivo, chiaro quanto e' aperto. */}
                      <div style={{ display: 'flex', height: '8px', borderRadius: '4px', overflow: 'hidden', background: '#f1f5f9', marginTop: '3px', opacity: pochi ? 0.5 : 1 }}>
                        {['vinti', 'spariti', 'scaduti', 'persi', 'aperti'].map(k => f[k] > 0 && (
                          <div key={k} style={{ width: `${(f[k] / f.n) * 100}%`, background: COLORE[k] }} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', marginTop: '12px', fontSize: '0.76rem', color: '#64748b' }}>
        {[['vinti', 'Vinti'], ['spariti', 'Spariti'], ['scaduti', 'Scaduti senza risposta'], ['persi', 'Persi con un motivo'], ['aperti', 'Aperti']].map(([k, l]) => (
          <span key={k}><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', background: COLORE[k], marginRight: '5px', verticalAlign: 'middle' }} />{l}</span>
        ))}
        <span>Le percentuali sbiadite hanno meno di {POCHI_CASI} preventivi chiusi: un caso in più le sposta di molto.</span>
      </div>
    </>
  );
}
