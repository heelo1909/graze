// Firebase Realtime Database as the relay's database (relay.ts). The SDK is loaded with a dynamic
// import so it ships in its own chunk; only online play downloads it. Each link gets its own
// Firebase app (its own connection), so closing a link really disconnects it and the server's
// onDisconnect cleanup runs. No DOM access in src/net/.
import type { RelayDb } from './relay';

/** The web-app config from the Firebase console (these values are public by design). */
export interface FirebaseConfig {
  apiKey: string;
  databaseURL: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
}

let apps = 0;

export async function openFirebase(cfg: FirebaseConfig): Promise<RelayDb> {
  const [{ initializeApp, deleteApp }, fdb] = await Promise.all([import('firebase/app'), import('firebase/database')]);
  const app = initializeApp(cfg, `graze-${++apps}`);
  const db = fdb.getDatabase(app);
  const at = (p: string): ReturnType<typeof fdb.ref> => fdb.ref(db, p);
  return {
    set: (p, v) => fdb.set(at(p), v),
    push: async (p, v) => { await fdb.push(at(p), v); },
    remove: (p) => fdb.remove(at(p)),
    exists: async (p) => (await fdb.get(at(p))).exists(),
    onChildAdded: (p, cb) => fdb.onChildAdded(at(p), (s) => cb(s.key ?? '', s.val() as unknown)),
    onChildRemoved: (p, cb) => fdb.onChildRemoved(at(p), (s) => cb(s.key ?? '')),
    onGone: (p, cb) => {
      let seen = false;
      return fdb.onValue(at(p), (s) => {
        if (s.exists()) seen = true;
        else if (seen) { seen = false; cb(); }
      });
    },
    removeOnDisconnect: (p) => fdb.onDisconnect(at(p)).remove(),
    close: () => { void deleteApp(app).catch(() => undefined); },
  };
}
