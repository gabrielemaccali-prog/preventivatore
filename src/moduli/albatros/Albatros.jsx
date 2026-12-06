import { useState, useEffect, useRef } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { puoVedere } from '../../lib/permessi'
import Giornata from './Giornata'
import StoricoChiusure from './StoricoChiusure'
import Spese from './Spese'
import Listino from './Listino'
import Cruscotto from './Cruscotto'
import Missioni from './Missioni'
import { giornataDiLavoro, aggiungiGiorni, giornataDaProporre } from './calcolo'
import { SCHEDE_ALBATROS } from './schede'

// ============================================================
// Albatros: la cassa del centro sportivo (due campi da calcetto e un bar).
// Nella Giornata si toccano le voci del listino e a fine serata si chiude la cassa; Chiusure è
// l'elenco delle giornate. Il listino nasce dalle voci scritte; le spese stanno a parte.
// L'amministratore corregge e riapre; i ragazzi aggiungono.
// Albatros è un mondo a sé: le sue schede sono le voci del menu laterale, e la scheda aperta la
// sceglie App.jsx (scheda / onScheda).
// ============================================================


function Albatros({ user, scheda, onScheda, onMissioniCambiate }) {
  const setScheda = onScheda;
  // La giornata aperta nella scheda Giornata: la sceglie anche l'elenco delle chiusure.
  const [giorno, setGiorno] = useState(giornataDiLavoro);
  // Vero quando la Giornata si apre da una riga dell'elenco delle chiusure: allora resta su quella.
  const apertaDallElenco = useRef(false);
  const [listino, setListino] = useState([]);
  const [categorie, setCategorie] = useState([]);
  const [utenti, setUtenti] = useState({});
  // Finché sql/albatros.sql non è stato eseguito le tabelle non esistono: senza avviso la pagina
  // sembrerebbe solo vuota.
  const [schemaMancante, setSchemaMancante] = useState(null);
  const [categorieMancanti, setCategorieMancanti] = useState(null);

  const ricaricaListino = async () => {
    const [{ data, error }, comp] = await Promise.all([
      supabase.from('albatros_listino').select('*').order('nome'),
      // Le voci composte (sql/albatros_feste_voci_composte.sql): senza la tabella sono tutte semplici.
      supabase.from('albatros_listino_componenti').select('*').order('ordine').order('id'),
    ]);
    setSchemaMancante(error ? error.message : null);
    const componentiDi = new Map();
    (comp.data || []).forEach(c => componentiDi.set(c.voce_id, [...(componentiDi.get(c.voce_id) || []), c]));
    const elenco = (data || []).map(v => ({ ...v, componenti: componentiDi.get(v.id) || [] }));
    setListino(elenco);
    return elenco;
  };

  // Le categorie di listino e spese, decise dal Configuratore.
  const ricaricaCategorie = async () => {
    const { data, error } = await supabase.from('albatros_categorie').select('*').order('ordine').order('nome');
    setCategorieMancanti(error ? error.message : null);
    setCategorie(data || []);
  };

  useEffect(() => {
    ricaricaListino();
    ricaricaCategorie();
    supabase.from('utenti').select('id, nome, cognome, username').then(({ data }) => {
      const mappa = {};
      (data || []).forEach(u => { mappa[u.id] = [u.nome, u.cognome].filter(Boolean).join(' ') || u.username; });
      setUtenti(mappa);
    });
  }, []);

  const schedeVisibili = SCHEDE_ALBATROS.filter(s => puoVedere(user, 'albatros', s.id));
  const attiva = (schedeVisibili.find(s => s.id === scheda) || schedeVisibili[0])?.id;

  // La Giornata si apre sull'ultima giornata non chiusa (vedi giornataDaProporre): una rimasta
  // aperta, o ieri se non è stata chiusa e oggi non è ancora iniziata. Non quando la si apre
  // toccando una giornata nell'elenco delle chiusure.
  useEffect(() => {
    if (attiva !== 'chiusure') return;
    if (apertaDallElenco.current) { apertaDallElenco.current = false; return; }
    const oggi = giornataDiLavoro();
    supabase.from('albatros_chiusure').select('data, chiusa_il').lte('data', oggi).gte('data', aggiungiGiorni(oggi, -7))
      .then(({ data: chiusure }) => setGiorno(giornataDaProporre(oggi, chiusure)));
  }, [attiva]);

  if (schedeVisibili.length === 0) return null;
  const puoCorreggere = !!user.isAdmin;
  const comuni = { user, listino, ricaricaListino, categorie, ricaricaCategorie, utenti, puoCorreggere };

  return (
    <>
      {schemaMancante && (
        <p className="albatros-avviso">
          Le tabelle di Albatros non esistono ancora: esegui <strong>sql/albatros.sql</strong> nell'SQL Editor di Supabase. ({schemaMancante})
        </p>
      )}

      {!schemaMancante && categorieMancanti && (
        <p className="albatros-avviso">
          Manca la tabella delle categorie: esegui <strong>sql/albatros_categorie.sql</strong> nell'SQL Editor di Supabase. ({categorieMancanti})
        </p>
      )}

      {!schemaMancante && !categorieMancanti && (
        <>
          {attiva === 'chiusure' && <Giornata {...comuni} data={giorno} setData={setGiorno} />}
          {attiva === 'storico' && <StoricoChiusure {...comuni} onApri={(d) => { apertaDallElenco.current = true; setGiorno(d); setScheda('chiusure'); }} />}
          {/* Cassa (i ragazzi) e Conti (il responsabile) sono la stessa pagina, con viste diverse. */}
          {attiva === 'spese' && <Spese key="cassa" {...comuni} modulo="cassa" />}
          {attiva === 'conti' && <Spese key="conti" {...comuni} modulo="conti" />}
          {attiva === 'listino' && <Listino {...comuni} />}
          {attiva === 'incassi' && <Cruscotto {...comuni} />}
          {attiva === 'missioni' && <Missioni {...comuni} onCambiate={onMissioniCambiate} />}
        </>
      )}
    </>
  );
}

export default Albatros
