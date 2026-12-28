// The clipboard contains a task and stable IDs, never a file reference or
// recording. Distinguish the raw source, selected passages and whole version.
import { studioRows, rowLabel } from './row-refs.js';
import { isVoice } from './vista-geo.js';
import { voiceTrial } from './effetti-voce.js';
import { targets } from './azioni-edit.js';

export function requests(state) {
  const { model, selection, version, project } = state;
  if (!model || !project || !/^v[1-9]\d*$/.test(version) || state.dirty || state.demo) return [];
  const { tracks } = targets(model,selection);
  const title = String(project.p || project.titolo || model.title).split(/[\\/]/).pop();
  const header = 'Roccia MCP · ' + JSON.stringify(title) + ' · ' + version +
    '\nVerifica progetto e versione con studio_inspect. Fermati se la corrispondenza è incerta. Conserva gli originali e salva eventuali varianti nello stesso project_dir.';
  const rows = studioRows(model);
  const selected = rows.flatMap(r => r.tracks.filter(t => tracks.some(track => track.id === t.id))
    .map(t => '#' + rowLabel(r.number) + ' · ID ' + JSON.stringify(t.id) + (t.take ? ' · take ' + t.take + '/' + t.takes : '')));
  const context = header + '\n' + selected.join('\n') + '\nConferma gli ID e le take attive con studio_rows prima di procedere.';
  const range = selection?.bars;
  const result = [{label:'Diagnosi del mix', key:'diagnosis', scope:'song', text:(selected.length ? context : header) +
    '\nEsegui studio_diagnose con version="'+version+'", publish=true e senza filtro tracks sull’intero brano. Verifica che published sia true e che review_file indichi il rapporto scritto per Studio. ' +
    (selected.length ? 'Nella lettura del rapporto dai priorità alle righe indicate. ' : '') +
    (range ? 'Concentrati sull’intervallo di battute [inizio, fine esclusa] a base zero '+JSON.stringify(range)+'. ' : '') +
    'Indicami al massimo due punti da riascoltare con battute, secondi e motivo. Distingui stime sulle sorgenti da misure sul mix. ' +
    'Se serve, consulta studio_processors con le misure e confronta le opzioni con studio_audition sulla sorgente isolata, publish=false. ' +
    'Rispetta Forma, Auto, Spazio voce, blocchi e inserti. Se non trovi problemi dimmelo. Scrivi solo il rapporto di diagnosi. Mantieni intatti arrangiamento, registrazioni e render.'}];
  // The phone preset treats a whole original take. Never silently widen a
  // zone, a partial selection, a locked track or an already printed take.
  if (!state.voiceRec && selection?.scope==='riga' && selection.tracks?.length===1 && tracks.length===1) {
    const track=tracks[0];
    const trial=voiceTrial(state);
    if (trial && !trial.blocked && track.kind==='stem' && !track.inserts?.length) {
      result.push({key:'phone',label:'Pulisci voce da telefono',scope:'selection',
        keys:'pulire pulizia voce vocale cellulare smartphone microfono rumore fondo fruscio registrazione',
        text:context+'\nConfronta la take originale con una prova di pulizia. Leggi guide(topic="vocals"). '+
          'Usa vocal_produce sulla versione salvata con voice_ids='+JSON.stringify([track.id])+
          ', cleanup="phone", duck=false e save=false. Mantieni intatta la base. '+
          'Per il confronto a volume pareggiato usa studio_audition sulla stessa sorgente con i primi passaggi di pulizia '+
          '(massimo quattro). Controlla una pausa, consonanti e code. Indicami i due WAV e quali passaggi hai provato. '+
          'Prima di salvare una nuova versione aspetta la mia scelta.'});
    } else if (track.kind==='sound' && track.ref && !isVoice(track)) {
      result.push({key:'design',label:'Crea timbro dal suono',scope:'selection',
        keys:'costruisci crea nuovo timbro suono strati combina combinare mischiare fondi modula synth campioni',
        text:context+'\nParti dal suono della riga selezionata. Verifica sorgente, licenza e nota con sound_info. '+
          'Cerca un complemento con sounds_search e component (sub, body, mids o highs) solo se utile. '+
          'Usa cinematic_sound con kind="sample" e preview=true, inserendo la sorgente verificata e modulando i livelli. '+
          'Fammi ascoltare un solo WAV e conserva save_args. Lascia invariati il progetto e la libreria fino alla mia scelta.'});
    }
  }
  if (tracks.length === 1 && tracks[0].ref) {
    const source = context + '\nLavora sull’intero file sorgente locale della traccia in una cartella nuova. ';
    if (tracks[0].kind === 'stem') {
      result.push({label:'Sorgente → MIDI', scope:'source', text: source +
        'Per la mia registrazione monofonica isolata usa reference_analyze con melody=true, bpm=' + model.bpm +
        ', grid=0 e out_dir. Se ci sono più voci simultanee fermati e segnalalo. Verifica gli attacchi e restituisci il percorso del MIDI.'});
      result.push({label:'Separa sorgente in stem', scope:'source', text: source +
        'Usa reference_analyze con separate=true e out_dir. Verifica la disponibilità locale di Demucs e indica gli stem ottenuti.'});
    }
    result.push({label:'Taglia campione sorgente', scope:'source', text: source +
      'Usa sample_chop con mode="onsets" e out_dir. Mostra tagli, durate e percorsi prima di inserire i campioni nel brano.'});
  }
  if (tracks.length && ['riga','zona'].includes(selection.scope)) {
    const ids = JSON.stringify(tracks.map(t => t.id));
    const bars = selection.scope === 'zona' ? JSON.stringify(selection.bars) : null;
    if (tracks.every(isVoice)) {
      result.push({label:'Spazio per la voce', scope:'selection', text:context +
        '\nProponi spazio nella base sotto le frasi cantate. Usa song_context e vocal_finish con voice_ids=' + ids +
        (bars ? ', bars=' + bars : '') +
        '. Mostrami le automazioni proposte. Dopo il mio assenso applicale una sola volta in una nuova versione conservando take e automazioni esistenti.'});
    } else if (tracks.every(t => t.kind === 'sound')) {
      result.push({label:'Tre alternative di timbro', scope:'selection', text: context +
        '\nProponi fino a tre alternative di timbro con studio_variations, base="' + version + '", tracks=' + ids +
        (bars ? ', ranges=[' + bars + ']' : '') +
        ', count=3, mode="compatibili" e save=false. Mantieni note, durate, ritmo e voci. Mostrami le proposte compatibili. ' +
        'Salva solo la mia scelta ripetendo gli stessi parametri con il suo preview_id, title e save=true.'});
    }
  }
  result.push({label:'Intera ' + version + ' · Stem, MIDI e REAPER', scope:'song', text: header +
    '\nEsporta tutta la versione ' + version + '. Verifica con studio_inspect e studio_diagnose i processori disponibili in locale, Forma, Auto, sorgenti e take già trattate. Evita doppi trattamenti e rispetta la catena salvata. ' +
    'Esegui arrangement_validate e render con stems=true in renders/' + version + '/ dello stesso progetto. Preserva i render esistenti. Controlla report e plugin mancanti prima della consegna. ' +
    'Usa export_track con render_dir del render appena verificato, export_dir nuovo, arrangement_path della stessa versione, titolo, genere e BPM del progetto, stems=true, midi_file=true, daw_pack=true e individual_tracks=true. ' +
    'Per lavori lunghi usa job_start e job_status. Verifica licenze e file prodotti e indicami i percorsi degli stem, del MIDI e delle sessioni REAPER.'});
  return result;
}
