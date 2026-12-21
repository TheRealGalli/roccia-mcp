// Written MIDI pitch. A sample's root is a tuning reference, not a written note.
const NOMI = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];

export function nomeNota(midi) {
  if (typeof midi === 'string' && midi.trim()) midi = Number(midi);
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) return '';
  return NOMI[midi % 12] + (Math.floor(midi / 12) - 1);
}
