// Labeled bot-difficulty setting, shared by the title (local play) and the online lobby.
import type { Difficulty } from '../bots/bot';
import { el, segGroup } from './dom';

export const DIFFS: { id: Difficulty; label: string; blurb: string }[] = [
  { id: 'easy', label: 'Easy', blurb: 'Easy: slow, makes mistakes, never hunts you' },
  { id: 'medium', label: 'Medium', blurb: 'Medium: decent reactions, cuts you off now and then' },
  { id: 'impossible', label: 'Impossible', blurb: 'Impossible: maps every path ahead and almost never crashes' },
];

const blurbOf = (d: Difficulty): string => DIFFS.find((x) => x.id === d)?.blurb ?? '';

/** "Bot difficulty" heading, a button per level (all, or only `levels`) and a line describing the pick. */
export function difficultyPicker(initial: Difficulty, onPick: (d: Difficulty) => void, levels?: Difficulty[]): HTMLElement {
  const shown = levels ? DIFFS.filter((d) => levels.includes(d.id)) : DIFFS;
  let current = initial;
  const blurb = el('p', 'diff-blurb');
  const seg = segGroup('Bot difficulty', shown.map((d) => d.label), (i) => {
    current = shown[i]?.id ?? 'medium';
    paint();
    onPick(current);
  });
  const paint = (): void => {
    seg.paint(shown.findIndex((d) => d.id === current));
    blurb.textContent = blurbOf(current);
  };
  paint();
  const field = el('div', 'field');
  field.append(el('span', 'field-label', 'Bot difficulty'), seg.group, blurb);
  return field;
}

/** Read-only version for joiners: the heading and the host's pick. */
export function difficultyNote(d: Difficulty): HTMLElement {
  const field = el('div', 'field');
  field.append(el('span', 'field-label', 'Bot difficulty'), el('p', 'diff-blurb', blurbOf(d)));
  return field;
}
