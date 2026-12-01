// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { showTitle } from '../src/ui/screens';

let root: HTMLElement;
beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  root = document.createElement('div');
  document.body.append(root);
});

function title(): ReturnType<typeof vi.fn> {
  const onPlay = vi.fn();
  showTitle(root, { onPlay, muted: false, onMute: vi.fn(), onCreate: vi.fn(), onJoin: vi.fn() });
  return onPlay;
}
const btn = (label: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
const p2Field = (): HTMLLabelElement => root.querySelector('.p2-name') as HTMLLabelElement;
const p2Input = (): HTMLInputElement => p2Field().querySelector('input') as HTMLInputElement;

test('the P2 name field only shows in 2-player mode', () => {
  title();
  btn('1 Player').click();
  expect(p2Field().hidden).toBe(true);
  btn('2 Players').click();
  expect(p2Field().hidden).toBe(false);
});

test('Play in 2-player mode passes the typed P2 name and remembers it', () => {
  const onPlay = title();
  btn('2 Players').click();
  (root.querySelector('input') as HTMLInputElement).value = 'Ann';
  p2Input().value = '  Bea  ';
  btn('Play').click();
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ann', name2: 'Bea', players: 2 }));
  root.replaceChildren();
  title();
  expect(p2Input().value).toBe('Bea');
});

test('an empty P2 name falls back to P2', () => {
  const onPlay = title();
  btn('2 Players').click();
  p2Input().value = '   ';
  btn('Play').click();
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ name2: 'P2' }));
});

test('the title has a Game mode picker; Play passes the mode and remembers it', () => {
  const onPlay = title();
  expect([...root.querySelectorAll('.field-label')].some((e) => e.textContent === 'Game mode')).toBe(true);
  btn('Teams 2v2').click();
  btn('Play').click();
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ mode: 'teams' }));
  root.replaceChildren();
  title();
  expect(btn('Teams 2v2').getAttribute('aria-pressed')).toBe('true');
});
