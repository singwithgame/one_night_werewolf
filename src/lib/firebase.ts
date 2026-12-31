import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Firebase 앱·인증·실시간 DB 초기화
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

// 중복 익명 로그인 요청을 방지하기 위한 싱글톤 Promise
let authPromise: Promise<string> | null = null;

/**
 * Firebase 익명 인증을 보장하고 인증 완료 후 실제 auth.uid를 반환합니다.
 */
export function ensureAnonymousAuth(): Promise<string> {
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser.uid);
  }
  if (!authPromise) {
    authPromise = new Promise<string>((resolve, reject) => {
      const unsubscribe = onAuthStateChanged(
        auth,
        async (user) => {
          unsubscribe();
          if (user) {
            resolve(user.uid);
            return;
          }
          try {
            const cred = await signInAnonymously(auth);
            resolve(cred.user.uid);
          } catch (err) {
            authPromise = null;
            reject(err);
          }
        },
        (err) => {
          unsubscribe();
          authPromise = null;
          reject(err);
        }
      );
    });
  }
  return authPromise;
}

/**
 * 현재 인증된 Firebase 사용자 UID를 동기적으로 반환합니다.
 */
export function getCurrentUid(): string | null {
  return auth.currentUser?.uid ?? null;
}
