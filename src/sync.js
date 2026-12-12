// Firebase(Firestore) 同期。ログイン不要の「同期コード」方式。
// 環境変数(VITE_FIREBASE_*)が未設定なら何もしない（ローカル保存のみで動作）。
import { deviceId } from './storage.js';

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const syncAvailable = !!(cfg.apiKey && cfg.projectId && cfg.appId);

let dbPromise = null;
let fs = null;
function getDb() {
  if (!syncAvailable) return Promise.resolve(null);
  if (!dbPromise) {
    // Firebase SDK は設定があるときだけ読み込む（未設定時はダウンロードもしない）
    dbPromise = Promise.all([import('firebase/app'), import('firebase/firestore')]).then(([app, firestore]) => {
      fs = firestore;
      return firestore.getFirestore(app.initializeApp(cfg));
    });
  }
  return dbPromise;
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(16));
  return [...r].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}
export const cleanCode = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const isValidCode = (s) => cleanCode(s).length >= 16;
export const formatCode = (c) => c.match(/.{1,4}/g)?.join('-') ?? c;

// onRemote(data | null) を呼ぶ。戻り値は購読解除関数
export async function subscribe(code, onRemote, onStatus) {
  const db = await getDb();
  if (!db) return () => {};
  const ref = fs.doc(db, 'sync', code);
  return fs.onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      onStatus('ok');
      onRemote(snap.exists() ? snap.data() : null);
    },
    (err) => {
      console.error('sync error', err);
      onStatus('error');
    },
  );
}

export async function push(code, data) {
  const db = await getDb();
  if (!db) return;
  await fs.setDoc(fs.doc(db, 'sync', code), { ...data, deviceId, pushedAt: Date.now() });
}
