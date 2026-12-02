import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const hasValidConfig = Boolean(
  firebaseConfig &&
  typeof firebaseConfig.projectId === 'string' &&
  firebaseConfig.projectId.length > 0 &&
  firebaseConfig.projectId !== 'remixed-project-id' &&
  typeof firebaseConfig.apiKey === 'string' &&
  firebaseConfig.apiKey.length > 0
);

const app = hasValidConfig
  ? getApps().length
    ? getApps()[0]!
    : initializeApp(firebaseConfig)
  : null;

export const auth = app ? getAuth(app) : null;
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export function isFirebaseClientConfigured(): boolean {
  return Boolean(auth);
}
