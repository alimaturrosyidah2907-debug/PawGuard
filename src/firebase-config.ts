import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, ref, uploadBytes, getDownloadURL, type FirebaseStorage } from 'firebase/storage';
import firebaseConfigJson from '../firebase-applet-config.json';
import { compressImageFile } from './utils/crypto';

export const firebaseConfig = firebaseConfigJson;

export const isFirebaseConfigured = Boolean(
  firebaseConfig &&
    firebaseConfig.apiKey &&
    firebaseConfig.apiKey.trim().length > 10 &&
    !firebaseConfig.apiKey.includes('MY_'),
);

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;
let googleProviderInstance: GoogleAuthProvider | null = null;
let authPersistencePromise: Promise<void> = Promise.resolve();

if (isFirebaseConfigured) {
  appInstance = initializeApp(firebaseConfig);
  authInstance = getAuth(appInstance);
  authPersistencePromise = setPersistence(authInstance, browserLocalPersistence).catch(() => {});
  dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
  storageInstance = getStorage(appInstance);
  googleProviderInstance = new GoogleAuthProvider();
  googleProviderInstance.setCustomParameters({ prompt: 'select_account' });
}

export const app = appInstance as FirebaseApp;
export const auth = authInstance as Auth;
export const db = dbInstance as Firestore;
export const storage = storageInstance as FirebaseStorage;
export const googleProvider = googleProviderInstance as GoogleAuthProvider;
export { authPersistencePromise };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (!isFirebaseConfigured || !dbInstance) return false;
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Koneksi Firestore offline. Periksa konfigurasi Firebase Anda.');
      return false;
    }
    return true;
  }
}

/**
 * Upload media to Firebase Storage; falls back cleanly to compressed JPEG data URL
 * if Storage bucket is not initialized on Starter projects.
 */
export async function uploadMediaFile(
  file: File,
  folderPath: string,
): Promise<{ url: string; mediaType: 'image' | 'video' }> {
  const isVideo = file.type.startsWith('video/');
  if (isVideo) {
    if (storageInstance) {
      const storageRef = ref(storageInstance, `${folderPath}/${Date.now()}_${file.name}`);
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      return { url, mediaType: 'video' };
    }
    throw new Error('Firebase Storage belum tersedia untuk unggah video.');
  }

  const { blob, dataUrl } = await compressImageFile(file, 900, 0.72);
  if (storageInstance) {
    try {
      const storageRef = ref(storageInstance, `${folderPath}/${Date.now()}.jpg`);
      await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
      const url = await getDownloadURL(storageRef);
      return { url, mediaType: 'image' };
    } catch {
      // Fallback to compressed inline data URL (under 250KB, allowed by Firestore rules)
      return { url: dataUrl, mediaType: 'image' };
    }
  }
  return { url: dataUrl, mediaType: 'image' };
}
