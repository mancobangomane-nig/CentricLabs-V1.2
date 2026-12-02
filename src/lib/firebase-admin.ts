import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

if (!getApps().length && firebaseConfig?.projectId && firebaseConfig.projectId !== 'remixed-project-id') {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

export const adminAuth = getApps().length ? getAuth() : null;

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(adminAuth);
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  if (!adminAuth) {
    throw new Error('Firebase Admin Auth is not configured.');
  }
  return await adminAuth.verifyIdToken(idToken, true);
}
