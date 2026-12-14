import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  initializeFirestore,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyD7hhqFinxS9YVgCbjmBqmZJ5EZs_PhJ5o',
  authDomain: 'cvbd-f4f46.firebaseapp.com',
  projectId: 'cvbd-f4f46',
  storageBucket: 'cvbd-f4f46.firebasestorage.app',
  messagingSenderId: '619992016790',
  appId: '1:619992016790:web:3cd5d8453282a9ac061fb7',
};

export const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true,
});
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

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
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{
  reachable: boolean;
  reason?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { reachable: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Permission denied means Firestore service IS reachable and rules are active
    if (
      message.includes('Missing or insufficient permissions') ||
      message.includes('permission-denied')
    ) {
      return { reachable: true };
    }
    if (message.includes('the client is offline')) {
      return {
        reachable: false,
        reason:
          'Firestore is not enabled yet on project cvbd-f4f46 (or the API key restricts Cloud Firestore). Create a Firestore Database in Firebase Console to enable cloud sync.',
      };
    }
    return { reachable: true };
  }
}
