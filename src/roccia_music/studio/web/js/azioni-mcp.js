// The clipboard contains a task and stable IDs, never a file reference or
// recording. Distinguish the raw source, selected passages and whole version.
import { t as txt } from './lingua.js';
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
    txt('\nVerifica progetto e versione con studio_inspect. Fermati se la corrispondenza è incerta. Conserva gli originali e salva eventuali varianti nello stesso project_dir.',
      '\nVerify the project and version with studio_inspect. Stop if the match is uncertain. Preserve the originals and save any variants in the same project_dir.');
  const rows = studioRows(model);
  const selected = rows.flatMap(r => r.tracks.filter(t => tracks.some(track => track.id === t.id))
    .map(t => '#' + rowLabel(r.number) + ' · ID ' + JSON.stringify(t.id) + (t.take ? ' · take ' + t.take + '/' + t.takes : '')));
  const context = header + '\n' + selected.join('\n') + txt('\nConferma gli ID e le take attive con studio_rows prima di procedere.',
    '\nConfirm IDs and active takes with studio_rows before proceeding.');
  const range = selection?.bars;
  const result = [{label:txt('Diagnosi del mix', 'Mix diagnosis'), key:'diagnosis', scope:'song', text:(selected.length ? context : header) +
    txt('\nEsegui studio_diagnose con version="',
      '\nRun studio_diagnose with version="')+version+txt('", publish=true e senza filtro tracks sull’intero brano. Verifica che published sia true e che review_file indichi il rapporto scritto per Studio. ',
        '", publish=true on the whole song without filtering tracks. Verify that published is true and review_file points to the report written for Studio. ') +
    (selected.length ? txt('Nella lettura del rapporto dai priorità alle righe indicate. ',
      'Prioritize the specified rows when reviewing the report. ') : '') +
    (range ? txt('Concentrati sull’intervallo di battute [inizio, fine esclusa] a base zero ',
      'Focus on the zero-based bar range [start, end exclusive] ')+JSON.stringify(range)+'. ' : '') +
    txt('Indicami al massimo due punti da riascoltare con battute, secondi e motivo. Distingui stime sulle sorgenti da misure sul mix. ',
      'Identify up to two passages to revisit, with bars, seconds and reasons. Distinguish source estimates from mix measurements. ') +
    txt('Se serve, consulta studio_processors con le misure e confronta le opzioni con studio_audition sulla sorgente isolata, publish=false. ',
      'If needed, supply measurements to studio_processors and compare options on the isolated source with studio_audition, publish=false. ') +
    txt('Rispetta Forma, Auto, Spazio voce, blocchi e inserti. Se non trovi problemi dimmelo. Scrivi solo il rapporto di diagnosi. Mantieni intatti arrangiamento, registrazioni e render.',
      'Respect Shape, Auto, Vocal space, locks and inserts. Tell me if you find no issues. Write only the diagnostic report. Leave the arrangement, recordings and renders intact.')}];
  // The phone preset treats a whole original take. Never silently widen a
  // zone, a partial selection, a locked track or an already printed take.
  if (!state.voiceRec && selection?.scope==='riga' && selection.tracks?.length===1 && tracks.length===1) {
    const track=tracks[0];
    const trial=voiceTrial(state);
    if (trial && !trial.blocked && track.kind==='stem' && !track.inserts?.length) {
      result.push({key:'phone',label:txt('Pulisci voce da telefono', 'Clean up phone vocals'),scope:'selection',
        keys:txt('pulire pulizia voce vocale cellulare smartphone microfono rumore fondo fruscio registrazione',
          'clean cleanup voice vocal phone smartphone mic microphone noise hiss recording'),
        text:context+txt('\nConfronta la take originale con una prova di pulizia. Leggi guide(topic="vocals"). ',
          '\nCompare the original take with a cleanup preview. Read guide(topic="vocals"). ')+
          txt('Usa vocal_produce sulla versione salvata con voice_ids=',
            'Use vocal_produce on the saved version with voice_ids=')+JSON.stringify([track.id])+
          txt(', cleanup="phone", duck=false e save=false. Mantieni intatta la base. ',
            ', cleanup="phone", duck=false and save=false. Leave the backing track intact. ')+
          txt('Per il confronto a volume pareggiato usa studio_audition sulla stessa sorgente con i primi passaggi di pulizia ',
            'For a loudness-matched comparison, use studio_audition on the same source with the first cleanup steps ')+
          txt('(massimo quattro). Controlla una pausa, consonanti e code. Indicami i due WAV e quali passaggi hai provato. ',
            '(up to four). Check a pause, consonants and tails. Show me both WAV files and list the steps you tried. ')+
          txt('Prima di salvare una nuova versione aspetta la mia scelta.',
            'Wait for my choice before saving a new version.')});
    } else if (track.kind==='sound' && track.ref && !isVoice(track)) {
      result.push({key:'design',label:txt('Crea timbro dal suono', 'Design a sound from this sample'),scope:'selection',
        keys:txt('costruisci crea nuovo timbro suono strati combina combinare mischiare fondi modula synth campioni',
          'build create new timbre sound design layer layers combine blend mix merge modulate synth sample samples'),
        text:context+txt('\nParti dal suono della riga selezionata. Verifica sorgente, licenza e nota con sound_info. ',
          '\nStart with the sound on the selected row. Verify the source, license and note with sound_info. ')+
          txt('Cerca un complemento con sounds_search e component (sub, body, mids o highs) solo se utile. ',
            'Only if useful, find a complementary layer with sounds_search and component (sub, body, mids or highs). ')+
          txt('Usa cinematic_sound con kind="sample" e preview=true, inserendo la sorgente verificata e modulando i livelli. ',
            'Use cinematic_sound with kind="sample" and preview=true. Include the verified source and modulate the levels. ')+
          txt('Fammi ascoltare un solo WAV e conserva save_args. Lascia invariati il progetto e la libreria fino alla mia scelta.',
            'Let me hear a single WAV file and retain save_args. Leave the project and library unchanged until I decide.')});
    }
  }
  if (tracks.length === 1 && tracks[0].ref) {
    const source = context + txt('\nLavora sull’intero file sorgente locale della traccia in una cartella nuova. ',
      '\nWork on the entire local source file for this track in a new folder. ');
    if (tracks[0].kind === 'stem') {
      result.push({label:txt('Sorgente → MIDI', 'Source → MIDI'), scope:'source', text: source +
        txt('Per la mia registrazione monofonica isolata usa reference_analyze con melody=true, bpm=',
          'For my isolated monophonic recording, use reference_analyze with melody=true, bpm=') + model.bpm +
        txt(', grid=0 e out_dir. Se ci sono più voci simultanee fermati e segnalalo. Verifica gli attacchi e restituisci il percorso del MIDI.',
          ', grid=0 and out_dir. If multiple voices overlap, stop and tell me. Verify onsets and return the MIDI path.')});
      result.push({label:txt('Separa sorgente in stem', 'Split source into stems'), scope:'source', text: source +
        txt('Usa reference_analyze con separate=true e out_dir. Verifica la disponibilità locale di Demucs e indica gli stem ottenuti.',
          'Use reference_analyze with separate=true and out_dir. Check that Demucs is available locally and list the resulting stems.')});
    }
    result.push({label:txt('Taglia campione sorgente', 'Chop source sample'), scope:'source', text: source +
      txt('Usa sample_chop con mode="onsets" e out_dir. Mostra tagli, durate e percorsi prima di inserire i campioni nel brano.',
        'Use sample_chop with mode="onsets" and out_dir. Show the slices, durations and paths before adding samples to the song.')});
  }
  if (tracks.length && ['riga','zona'].includes(selection.scope)) {
    const ids = JSON.stringify(tracks.map(t => t.id));
    const bars = selection.scope === 'zona' ? JSON.stringify(selection.bars) : null;
    if (tracks.every(isVoice)) {
      result.push({label:txt('Spazio per la voce', 'Make room for vocals'), scope:'selection', text:context +
        txt('\nProponi spazio nella base sotto le frasi cantate. Usa song_context e vocal_finish con voice_ids=',
          '\nSuggest how to make room for the vocals in the backing track during sung phrases. Use song_context and vocal_finish with voice_ids=') + ids +
        (bars ? ', bars=' + bars : '') +
        txt('. Mostrami le automazioni proposte. Dopo il mio assenso applicale una sola volta in una nuova versione conservando take e automazioni esistenti.',
          '. Show me the proposed automation. After my approval, apply it once in a new version, preserving existing takes and automation.')});
    } else if (tracks.every(t => t.kind === 'sound')) {
      result.push({label:txt('Tre alternative di timbro', 'Three sound alternatives'), scope:'selection', text: context +
        txt('\nProponi fino a tre alternative di timbro con studio_variations, base="',
          '\nSuggest up to three sound alternatives with studio_variations, base="') + version + '", tracks=' + ids +
        (bars ? ', ranges=[' + bars + ']' : '') +
        txt(', count=3, mode="compatibili" e save=false. Mantieni note, durate, ritmo e voci. Mostrami le proposte compatibili. ',
          ', count=3, mode="compatibili" and save=false. Preserve notes, durations, rhythm and vocals. Show me compatible choices. ') +
        txt('Salva solo la mia scelta ripetendo gli stessi parametri con il suo preview_id, title e save=true.',
          'Save only my choice, repeating the same parameters with its preview_id, title and save=true.')});
    }
  }
  result.push({label:txt('Intera ', 'Full ') + version + txt(' · Stem, MIDI e REAPER', ' · Stems, MIDI and REAPER'), scope:'song', text: header +
    txt('\nEsporta tutta la versione ', '\nExport the entire version ') + version + txt('. Verifica con studio_inspect e studio_diagnose i processori disponibili in locale, Forma, Auto, sorgenti e take già trattate. Evita doppi trattamenti e rispetta la catena salvata. ',
      '. Check available local processors, Shape, Auto, sources and previously processed takes using studio_inspect and studio_diagnose. Avoid double processing and respect the saved chain. ') +
    txt('Esegui arrangement_validate e render con stems=true in renders/',
      'Run arrangement_validate and render with stems=true in renders/') + version + txt('/ dello stesso progetto. Preserva i render esistenti. Controlla report e plugin mancanti prima della consegna. ',
        '/ in the same project. Preserve existing renders. Check the report and missing plugins before delivery. ') +
    txt('Usa export_track con render_dir del render appena verificato, export_dir nuovo, arrangement_path della stessa versione, titolo, genere e BPM del progetto, stems=true, midi_file=true, daw_pack=true e individual_tracks=true. ',
      'Use export_track with render_dir from the verified render, a new export_dir, arrangement_path for that same version, the project title, genre and BPM, stems=true, midi_file=true, daw_pack=true and individual_tracks=true. ') +
    txt('Per lavori lunghi usa job_start e job_status. Verifica licenze e file prodotti e indicami i percorsi degli stem, del MIDI e delle sessioni REAPER.',
      'For long jobs use job_start and job_status. Check licenses and output files, then give me the paths to the stems, MIDI files and REAPER sessions.')});
  return result;
}
