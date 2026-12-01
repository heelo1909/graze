// Labeled game-mode setting, shared by the title (local play) and the online lobby.
import type { Mode } from '../sim/types';
import { el, segGroup } from './dom';

export const MODE_UI: { id: Mode; label: string; blurb: string }[] = [
  { id: 'classic', label: 'Classic', blurb: 'Classic: everyone for themselves, gaps in trails, the arena shrinks' },
  { id: 'teams', label: 'Teams 2v2', blurb: 'Teams 2v2: seats 1+3 vs 2+4. +2 a round for the last team left, +1 per opponent cut off, first team to 10' },
  { id: 'nogaps', label: 'No Gaps', blurb: 'No Gaps: solid trails, the arena never shrinks' },
];

const blurbOf = (m: Mode): string => MODE_UI.find((x) => x.id === m)?.blurb ?? '';

/** "Game mode" heading, one button per mode and a line describing the picked one. */
export function modePicker(initial: Mode, onPick: (m: Mode) => void): HTMLElement {
  let current = initial;
  const blurb = el('p', 'mode-blurb');
  const seg = segGroup('Game mode', MODE_UI.map((m) => m.label), (i) => {
    current = MODE_UI[i]?.id ?? 'classic';
    paint();
    onPick(current);
  });
  const paint = (): void => {
    seg.paint(MODE_UI.findIndex((m) => m.id === current));
    blurb.textContent = blurbOf(current);
  };
  paint();
  const field = el('div', 'field');
  field.append(el('span', 'field-label', 'Game mode'), seg.group, blurb);
  return field;
}

/** Read-only version for joiners. */
export function modeNote(m: Mode): HTMLElement {
  const field = el('div', 'field');
  field.append(el('span', 'field-label', 'Game mode'), el('p', 'mode-blurb', blurbOf(m)));
  return field;
}
