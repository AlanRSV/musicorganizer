// ReChord's clock: the player has a battery-backed clock chip but no way to set it by hand. Echo
// Library leaves this computer's local time in RECHORD/TIME.TXT; ReChord reads it as it leaves USB
// disk mode (or at its next start), sets the chip and removes the file.

export const TIME_DIR = 'RECHORD';
export const TIME_NAME = 'TIME.TXT';

const two = (n) => String(n).padStart(2, '0');

/** "YYYY-MM-DD HH:MM:SS", local time, the one line ReChord reads. */
export function timeFileText(d = new Date()) {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}\r\n`;
}
