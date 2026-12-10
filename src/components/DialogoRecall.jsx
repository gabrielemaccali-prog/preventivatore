import { useState } from 'react'
import { oggiLocaleISO } from '../lib/costanti'
import Icona from './Icona'

// Quando risentire un cliente che ha rimandato. La data e' obbligatoria: un recall senza data e'
// un "prima o poi", e prima o poi vuol dire mai. Le scorciatoie coprono i casi che si sentono di
// piu' ("ci risentiamo fra un mese", "dopo le feste"); il calendario tutti gli altri.
//
// La nota e' facoltativa e non ha una colonna sua: chi la scrive la ritrova nelle note interne del
// preventivo, con la data di oggi davanti, insieme alla storia delle telefonate.
//
// `onConferma` riceve { data, nota }: data AAAA-MM-GG, nota senza spazi in testa e in coda.
const piuGiorni = (giorni) => {
  const d = new Date();
  d.setDate(d.getDate() + giorni);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const SCORCIATOIE = [
  { etichetta: 'Fra 1 settimana', giorni: 7 },
  { etichetta: 'Fra 2 settimane', giorni: 14 },
  { etichetta: 'Fra 1 mese', giorni: 30 },
  { etichetta: 'Fra 3 mesi', giorni: 91 },
];

export default function DialogoRecall({ titolo, spiegazione, iniziale, etichettaConferma = 'Metti in recall', onConferma, onChiudi }) {
  const [data, setData] = useState(iniziale?.data ? String(iniziale.data).slice(0, 10) : '');
  const [nota, setNota] = useState('');
  const [salvataggio, setSalvataggio] = useState(false);
  const oggi = oggiLocaleISO();
  const pronto = !!data && !salvataggio;

  const conferma = async () => {
    if (!pronto) return;
    setSalvataggio(true);
    try { await onConferma({ data, nota: nota.trim() }); } finally { setSalvataggio(false); }
  };

  return (
    <div className="modal-form-backdrop" onClick={onChiudi}>
      <div className="modal-form-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
        <button type="button" className="modal-form-close" aria-label="Chiudi" onClick={onChiudi}>✕</button>
        <h3 style={{ margin: '0 0 4px 0', fontSize: '1.1rem', color: '#3730a3' }}>{titolo}</h3>
        {spiegazione && <p style={{ margin: '0 0 14px 0', fontSize: '0.8rem', color: '#777' }}>{spiegazione}</p>}
        <div style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>Quando richiamare?</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
          {SCORCIATOIE.map(s => {
            const valore = piuGiorni(s.giorni);
            const attiva = valore === data;
            return (
              <button key={s.giorni} type="button" onClick={() => setData(valore)}
                style={{ padding: '6px 10px', fontSize: '0.8rem', borderRadius: '4px', cursor: 'pointer', border: `1px solid ${attiva ? '#6366f1' : '#e2e8f0'}`, background: attiva ? '#e0e7ff' : '#fff', color: attiva ? '#3730a3' : '#334155', fontWeight: attiva ? 600 : 'normal' }}>
                {s.etichetta}
              </button>
            );
          })}
        </div>
        <input type="date" value={data} min={oggi} onChange={(e) => setData(e.target.value)} style={{ marginBottom: '14px', fontSize: '0.9rem' }} />
        <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '4px' }}>
          Nota <span style={{ fontWeight: 'normal', color: '#94a3b8' }}>(facoltativa, va nelle note interne)</span>
        </label>
        <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows="3" style={{ width: '100%', boxSizing: 'border-box', fontFamily: 'inherit', fontSize: '0.85rem', marginBottom: '14px' }}
          placeholder="Es. l'evento slitta a primavera, risentirlo a febbraio" />
        <button type="button" onClick={conferma} disabled={!pronto} title={!data ? 'Scegli una data' : undefined}
          style={{ display: 'inline-flex', alignItems: 'center', padding: '9px 18px', background: pronto ? '#4f46e5' : '#cbd5e1', color: '#fff', border: 'none', borderRadius: '4px', cursor: pronto ? 'pointer' : 'not-allowed', fontWeight: 'bold', fontSize: '0.85rem' }}>
          <Icona nome="recall" size={16} style={{ marginRight: '6px' }} />{etichettaConferma}
        </button>
      </div>
    </div>
  );
}
