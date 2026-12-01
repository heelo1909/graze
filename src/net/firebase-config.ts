// Firebase project for the backup connection (see README "Backup connection").
// Only the Realtime Database URL is needed; it is meant to be public (the database rules limit access).
// Set this to null to use direct links only.
import type { FirebaseConfig } from './firebase';

export const FIREBASE_CONFIG: FirebaseConfig | null = {
  databaseURL: 'https://graze-68dd2-default-rtdb.firebaseio.com',
};
