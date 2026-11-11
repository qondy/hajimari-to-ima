import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

// NOTE: Firebase の Web 設定は秘匿情報ではなく、実質的な防御は firestore.rules 側で行う。
// （他のミニアプリと同様に、この値はコミットして良い）
const firebaseConfig = {
  apiKey: 'AIzaSyBvbXSsdsAOfWyLboXvn_e_emIzJ3mqPck',
  authDomain: 'hajimari-to-ima.firebaseapp.com',
  projectId: 'hajimari-to-ima',
  storageBucket: 'hajimari-to-ima.firebasestorage.app',
  messagingSenderId: '129635529546',
  appId: '1:129635529546:web:a3eda93febb65ff7f107b3',
};

export const app = initializeApp(firebaseConfig);

export const db = getFirestore(app);
export const auth = getAuth(app);
