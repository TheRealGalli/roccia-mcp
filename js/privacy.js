import { t } from './lingua.js';
import { instagram } from './portal.js?v=399a2fea5b0569';

const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;

export function showPrivacy(root) {
  if (!root || root.querySelector('.king-privacy-note')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'king-guide king-privacy-note';
  dialog.setAttribute('aria-labelledby','privacy-heading');
  const contact = link(instagram, '@therealgallo.recs');
  const pages = link('https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection','GitHub Pages');
  const policy = link('https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement',t('informativa di GitHub','GitHub’s privacy statement'));
  const authority = link('https://www.garanteprivacy.it/',t('Garante per la protezione dei dati personali','Italian data protection authority'));
  dialog.innerHTML = `<button aria-label="${t('Chiudi','Close')}">×</button>
    <span class="king-credit">Roccia MCP · ${t('28 dicembre 2026','28 December 2026')}</span>
    <h2 id="privacy-heading" tabindex="-1" autofocus>Privacy</h2>
    ${t(`
      <p><b>Chi gestisce il sito</b>Il titolare del trattamento è il proprietario di rocciamcp.com. Per domande o richieste sui tuoi dati puoi scrivere a ${contact}.</p>
      <p><b>Visita e download</b>Il sito è ospitato su ${pages}. Per fornire le pagine, i brani dimostrativi e lo ZIP, l’host riceve le richieste del browser e registra l’indirizzo IP per sicurezza. Questi dati tecnici sono necessari per la connessione. La base giuridica è il legittimo interesse a rendere disponibile e proteggere il servizio (art. 6.1.f GDPR).</p>
      <p>GitHub stabilisce la durata dei log in funzione delle necessità di sicurezza e degli obblighi di legge. Può trattare dati fuori dallo Spazio economico europeo, anche negli Stati Uniti. Consulta l’${policy} per i criteri di conservazione e le garanzie applicabili, tra cui decisioni di adeguatezza o clausole contrattuali standard.</p>
      <p><b>Cookie e memoria del browser</b>Roccia MCP non imposta cookie e non usa pixel pubblicitari o strumenti di analisi del pubblico. La pagina sceglie la lingua sul dispositivo. Se la cambi, la scelta è nell’indirizzo della pagina.</p>
      <p>Studio può ricordare la cartella autorizzata, le preferenze audio e MIDI, i preferiti e le impostazioni degli strumenti in IndexedDB e localStorage. Restano nel browser fino alla loro rimozione. In modalità server locale, la chiave di sessione può restare in sessionStorage fino alla chiusura della scheda. Puoi cancellare i dati del sito e revocare i permessi nelle impostazioni del browser.</p>
      <p><b>Cestino Vision</b>I file che selezioni e confermi vengono spostati in .studio/cestino-vision nella cartella Vision. Occupano spazio fino alla rimozione dal disco.</p><p><b>Archivio automatico</b>Con la cartella aperta Studio conserva revisioni locali dei dati di progetto, inclusi testo e codice, e i percorsi dei media in .studio/archivio-live. Rimangono dopo la rimozione del progetto. Per rimuoverle chiudi Studio e gestisci questa cartella sul computer.</p><p><b>La tua musica</b>La demo funziona in memoria. Scegli tu se autorizzare la cartella, il microfono o il MIDI. Studio può leggere e scrivere file nella cartella scelta. Progetti e registrazioni restano sul computer finché li conservi. Cancellare i dati del browser lascia intatti questi file. Il sito non li carica su GitHub.</p>
      <p>Se colleghi un client AI, i file che gli rendi accessibili e le richieste in chat possono essere trattati dal suo fornitore secondo le tue impostazioni. I link esterni aprono siti con informative proprie.</p>
      <p><b>Contatti e diritti</b>Se ci scrivi, usiamo il tuo profilo e il messaggio per risponderti e adempiere agli obblighi previsti, per il tempo necessario a gestire la richiesta. Instagram applica la propria informativa. Puoi chiedere accesso, rettifica, cancellazione, limitazione e, quando applicabile, portabilità, opporti al trattamento e presentare reclamo al ${authority} o alla tua autorità locale.</p>`,
    `
      <p><b>Who runs the site</b>The owner of rocciamcp.com is the data controller. For questions or requests about your data, contact ${contact}.</p>
      <p><b>Visits and downloads</b>Our host, ${pages}, receives browser requests to deliver pages, demo tracks and the ZIP file. It logs your IP address for security. The connection requires these technical data. The legal basis is our legitimate interest in running and protecting the service (GDPR Art. 6(1)(f)).</p>
      <p>GitHub retains logs according to security needs and legal obligations. It may process data outside the European Economic Area, including in the United States. See ${policy} for retention criteria and applicable safeguards such as adequacy decisions or standard contractual clauses.</p>
      <p><b>Cookies and browser storage</b>Roccia MCP sets no cookies and uses no advertising pixels or audience analytics. The page selects its language on your device. If you switch languages, the choice is part of the page address.</p>
      <p>Studio can remember the folder you authorize, audio and MIDI preferences, favorites and instrument settings in IndexedDB and localStorage until cleared. When using a local server, sessionStorage can hold a session key until you close the tab. You can clear site data and revoke permissions in browser settings.</p>
      <p><b>Vision trash</b>Files you select and confirm move to .studio/cestino-vision in your Vision folder. They use space until removed from disk.</p><p><b>Automatic archive</b>While the workspace is open Studio keeps local project data revisions, including text, code and media paths, under .studio/archivio-live. They survive project removal. To remove copies, close Studio and manage that folder on your computer.</p><p><b>Your music</b>The demo runs in memory. You choose whether to grant folder, microphone or MIDI access. Studio can read and write files in the folder you select. Projects and recordings stay on your computer until you remove them. Clearing browser data leaves those files intact. The website does not upload them to GitHub.</p>
      <p>If you connect an AI client, its provider may process your chat requests and files you make available to it according to your settings. External links open sites with their own policies.</p>
      <p><b>Contact and rights</b>If you write to us, we use your profile and message to reply and meet legal obligations for as long as needed to handle your request. Instagram’s own policy applies. You may request access, correction, erasure, restriction and, where applicable, portability. You can object to processing and lodge a complaint with the ${authority} or your local supervisory authority.</p>`)}
    <button class="pieno">${t('Chiudi','Close')}</button>`;
  for (const button of dialog.querySelectorAll('button')) button.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  root.append(dialog);
  dialog.showModal();
}
