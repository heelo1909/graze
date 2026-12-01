// Online chat panel (bottom-left). Typing only works while you're not driving (waiting, out of
// the round, between rounds), so ← → / A D always steer during play. Enter opens the box,
// Enter sends, Esc closes. Text only via textContent (messages are other people's input).
import { TUNING } from '../config';
import type { ChatLine } from '../net/chat';
import { el } from './dom';
import { loadPref, savePref } from './screens';

const KEEP = 8;

export class ChatPanel {
  private readonly root = el('div', 'chat');
  private readonly list = el('ul', 'chat-list');
  private readonly input = el('input', 'chat-input');
  private readonly hide = el('button', 'chat-hide');
  private readonly room = el('p', 'chat-room');
  private canType = false;
  private hidden = loadPref('chatHidden') === '1';

  constructor(private readonly onSend: (text: string) => void) {
    this.input.type = 'text';
    this.input.maxLength = TUNING.CHAT_MAX;
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.setAttribute('aria-label', 'Chat message');
    this.hide.type = 'button';
    this.hide.addEventListener('click', () => { this.hidden = !this.hidden; savePref('chatHidden', this.hidden ? '1' : '0'); this.paint(); });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const t = this.input.value.trim();
        if (t) this.onSend(t);
        this.input.value = '';
      } else if (e.key === 'Escape') {
        this.input.blur();
      }
    });
    this.root.append(this.room, this.list, this.input, this.hide);
    addEventListener('keydown', this.onKey);
    this.setCanType(false);
    this.paint();
  }

  mount(parent: HTMLElement = document.body): void { parent.append(this.root); }

  remove(): void {
    removeEventListener('keydown', this.onKey);
    this.root.remove();
  }

  /** The line above the chat: room code (so friends can join with Join Room) and link status. */
  setRoom(code: string, status = ''): void {
    this.room.textContent = status ? `Room ${code} · ${status}` : `Room ${code}`;
  }

  add(line: ChatLine): void {
    const li = el('li');
    const who = el('span', 'chat-name', `${line.name}: `);
    who.style.color = line.color;
    li.append(who, document.createTextNode(line.text));
    this.list.append(li);
    while (this.list.children.length > KEEP) this.list.firstElementChild?.remove();
  }

  /** Typing is allowed only while this player isn't driving. */
  setCanType(on: boolean): void {
    if (on === this.canType) return;
    this.canType = on;
    this.input.disabled = !on;
    this.input.placeholder = on ? 'Enter to chat' : 'Chat opens when you are out or between rounds';
    if (!on && document.activeElement === this.input) this.input.blur();
  }

  private paint(): void {
    this.list.hidden = this.hidden;
    this.input.hidden = this.hidden;
    this.hide.textContent = this.hidden ? 'Show chat' : 'Hide chat';
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' || !this.canType || this.hidden || document.activeElement === this.input) return;
    const a = document.activeElement;
    if (a instanceof HTMLButtonElement || a instanceof HTMLInputElement) return;
    e.preventDefault();
    this.input.focus();
  };
}
