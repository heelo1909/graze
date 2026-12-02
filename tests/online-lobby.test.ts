// @vitest-environment jsdom
// Server-room lobby: the owner gets Start and settings (sent to the server); others only watch.
import { beforeEach, describe, expect, test } from 'vitest';
import { ClientSession } from '../src/net/client';
import { LoopbackHub } from '../src/net/loopback';
import { ServerRoom } from '../src/net/server-room';
import { againAction, showOnlineLobby } from '../src/online-lobby';

let root: HTMLElement;
beforeEach(() => { document.body.replaceChildren(); root = document.createElement('div'); document.body.append(root); });

const btn = (label: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label);

async function room() {
  const hub = new LoopbackHub();
  const link = await hub.transport().createRoom();
  const server = new ServerRoom(link, 'private', () => 5);
  const join = async (name: string) => {
    const c = new ClientSession(await hub.transport().joinRoom(link.code), name, () => 0);
    hub.flush();
    return c;
  };
  return { hub, server, join, code: link.code };
}

const noop = { begin: () => {}, leave: () => {} };

describe('server room lobby screen', () => {
  test('owner sees Start, and pressing it starts the match on the server', async () => {
    const { hub, server, join, code } = await room();
    const a = await join('Ann');
    await join('Bo');
    showOnlineLobby(root, code, null, a, noop);
    expect(btn('Start')?.disabled).toBe(false);
    expect(btn('Medium')).toBeDefined();
    expect(btn('Impossible')).toBeUndefined(); // too costly for the free room server
    btn('Bots off')!.click();
    hub.flush();
    expect(a.lobby?.bots).toBe(false);
    showOnlineLobby(root, code, null, a, noop);
    btn('Start')!.click();
    hub.flush();
    expect(server.host.started).toBe(true);
    expect(server.host.match!.slots).toHaveLength(2);
  });

  test('others see no Start and no Back to lobby', async () => {
    const { join, code } = await room();
    await join('Ann');
    const b = await join('Bo');
    showOnlineLobby(root, code, null, b, noop);
    expect(btn('Start')).toBeUndefined();
    expect(root.textContent).toContain('Waiting for the host to start');
    expect(againAction(null, b, () => {})).toBeNull();
  });

  test("owner's Back to lobby brings everyone back", async () => {
    const { hub, server, join } = await room();
    const a = await join('Ann');
    const b = await join('Bo');
    a.sendStart();
    hub.flush();
    server.host.match!.phase = 'matchEnd';
    againAction(null, a, () => {})!();
    hub.flush();
    expect(b.state).toBe('lobby');
  });
});
