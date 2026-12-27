# Scegliere un processore in Studio

`studio_processors()` elenca i 15 processori nativi riconosciuti, la disponibilità rilevata su questo computer, i 18 effetti interni e gli obiettivi supportati. Con `name="ZL Equalizer 2"` si leggono i limiti delle bande, i controlli dinamici e il rischio di attenuare una nota musicale. Un percorso trovato sul computer indica che vale la pena provare il processore. Per confermarne il funzionamento serve una prova audio.

## Prima di proporre un intervento

1. Leggi `studio_inspect` e `studio_diagnose` sulla stessa versione salvata. Controlla Auto, Forma già incorporata, registrazioni elaborate, blocchi, inserti e automazioni. Se occorre preservare il trattamento esistente passa `protected=true`.
2. Usa la riga della diagnosi come `evidence` e indica il ruolo della sorgente e i BPM. Il consulente vede soltanto il contesto passato alla chiamata. Con `goal="auto"` e nessun indizio utile restituisce `hold="no_clear_need"` e nessuna proposta.
3. Leggi la motivazione e il rischio per ogni alternativa. `candidates` contiene da una a tre prove separate, ciascuna con un singolo processore e parametri verificati dal motore. In caso di `hold` lascia la traccia invariata e controlla la causa indicata.
4. Passa `candidates` a `studio_audition` sulla stessa versione e traccia. Per ascoltare i WAV a volume compensato usa `publish=true`. Ricontrolla la scelta nel mix e in mono prima di salvare una nuova versione. Il master richiede comunque la verifica del render completo.

## Esempio su una voce

Se nella diagnosi della voce compare una forte differenza fra frasi, controlla prima il guadagno delle parole più deboli. Una chiamata con i seguenti dati di esempio propone una prova di compressione leggera e un'alternativa.

```json
{
  "goal": "auto",
  "role": "vocal",
  "bpm": 120,
  "limit": 2,
  "evidence": {
    "status": "measured",
    "sample_peak_dbfs": -9,
    "active_spread_db": 16,
    "flags": ["vocal_level_range"]
  }
}
```

Il primo candidato usa ZL Compressor se disponibile, altrimenti il compressore interno. La soglia iniziale dipende dal picco del passaggio, il rilascio dai BPM. Ascolta attacchi, respiri e finali di parola. Conserva l'originale se la voce perde espressione.

## Cosa cambia con il contesto

| Obiettivo | Dati e controllo d'ascolto |
|---|---|
| `resonance` | Richiede `resonance_hz`. Conferma il picco su note diverse prima di mantenere il taglio. |
| `kick_bass`, `voice_backing` | Usa un risultato di `context.findings` con `role="bass"` o `role="backing"` sulla traccia `competing`. Confronta un piccolo taglio statico con una banda dinamica che reagisce al segnale della traccia stessa. |
| `space` | Una plate breve per la voce, prime riflessioni per la batteria, una coda più lunga per i pad. Verifica gli attacchi e il cambio di accordo. |
| `warmth`, `density` | Confronta CHOWTapeModel, Density2 e saturazione interna. Sul bus parti con meno effetto. |
| `pitch`, `transpose`, `harmony` | La correzione cromatica richiede una voce isolata. Trasposizione e armonizzazione richiedono un intervallo esplicito in `evidence.semitones`. |
| `trim` | Verifica il margine prima della compensazione di volume, che annulla la differenza di un semplice cambio di guadagno. |

Per un conflitto fra due tracce, passare una voce completa di `studio_diagnose.context.findings` come `evidence`. Trasferire `track`, `masking` e `candidates` a [studio_audition](processor-trials.md). Il confronto ricostruisce le due parti nelle battute interessate e controlla che l'intervento riduca l'energia concorrente nella banda segnalata. In presenza di un blocco, ascoltare prima il passaggio e verificare la causa. Passare soltanto `apply_bars` limita la proposta di modifica e lascia la prova sulla sorgente isolata.
