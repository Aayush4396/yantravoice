import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  INITIAL_INVENTORY_SEED,
  INITIAL_WORK_ORDERS_SEED,
} from '../server/corpus.ts';
import {
  buildSafeInteractionPayload,
  buildSafeInventoryPayload,
  buildSafeWorkOrderPayload,
  computeInventoryStatus,
  sanitizeId,
  stripUndefined,
} from './shared/sanitize.ts';
import type {
  InteractionLog,
  InventoryItem,
  WorkOrder,
  WorkOrderDraft,
  WorkOrderStatus,
} from './shared/types.ts';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const localConfigModules = import.meta.glob('../firebase-applet-config.json', {
  eager: true,
}) as Record<string, { default: FirebaseAppletConfig }>;

const localConfig = localConfigModules['../firebase-applet-config.json']?.default;

const firebaseConfig: FirebaseAppletConfig = localConfig ?? {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey?.trim() &&
    firebaseConfig.projectId?.trim() &&
    firebaseConfig.appId?.trim()
);

let app: FirebaseApp | null = null;
export let db: Firestore | null = null;
export let auth: Auth | null = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId || '(default)');
  auth = getAuth(app);
}

function requireDb(): Firestore {
  if (!db) {
    throw new Error(
      'Firebase Firestore is not configured. Provide firebase-applet-config.json or VITE_FIREBASE_* environment variables.'
    );
  }
  return db;
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (isFirebaseConfigured) {
  void testConnection();
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth) {
    throw new Error(
      'Firebase Auth is not configured in this workspace. Add firebase-applet-config.json (gitignored) or VITE_FIREBASE_* environment variables, or use Terminal Preview mode.'
    );
  }
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutTerminal(): Promise<void> {
  if (!auth) return;
  await firebaseSignOut(auth);
}

/**
 * Ensures the authenticated operator's PII-free workspace root and initial
 * 4-machine demo plant inventory + historical tickets exist in Firestore.
 */
export async function ensureWorkspaceSeeded(userId: string): Promise<void> {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const workspacePath = `users/${uid}`;
  const workspaceRef = doc(firestore, 'users', uid);

  try {
    const snap = await getDoc(workspaceRef);
    if (!snap.exists()) {
      await setDoc(
        workspaceRef,
        stripUndefined({
          userId: uid,
          terminalId: 'HMI-BAY-01',
          plantName: 'Pune Precision Plant — Bay 2',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }

  const invPath = `users/${uid}/inventory`;
  let existingInvCount = 0;
  try {
    const q = query(collection(firestore, 'users', uid, 'inventory'), where('userId', '==', uid));
    const snap = await getDocs(q);
    existingInvCount = snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, invPath);
  }

  if (existingInvCount === 0) {
    await seedPlantCollections(uid);
  }
}

async function seedPlantCollections(uid: string): Promise<void> {
  const firestore = requireDb();
  // Batch 1: Seed 6 spare parts SKUs first so workOrders `exists()` rule passes
  const invPath = `users/${uid}/inventory`;
  try {
    const invBatch = writeBatch(firestore);
    for (const item of INITIAL_INVENTORY_SEED) {
      const safe = buildSafeInventoryPayload(uid, item, serverTimestamp(), serverTimestamp());
      invBatch.set(doc(firestore, 'users', uid, 'inventory', safe.sku), safe);
    }
    await invBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, invPath);
  }

  // Batch 2: Seed 4 historical CMMS work orders
  const woPath = `users/${uid}/workOrders`;
  try {
    const woBatch = writeBatch(firestore);
    for (const wo of INITIAL_WORK_ORDERS_SEED) {
      const safe = buildSafeWorkOrderPayload(uid, wo, serverTimestamp(), serverTimestamp());
      woBatch.set(doc(firestore, 'users', uid, 'workOrders', safe.orderNumber), safe);
    }
    await woBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, woPath);
  }
}

/**
 * Cleanly resets the operator's demo plant data (work orders, drafts, inventory, logs)
 * back to the clean 4-machine starting state (with SKU-BRG-08 at 0 stock).
 */
export async function resetDemoPlantData(userId: string): Promise<void> {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const subcollections = ['workOrders', 'drafts', 'interactions', 'inventory'] as const;

  for (const sub of subcollections) {
    const colPath = `users/${uid}/${sub}`;
    try {
      const q = query(collection(firestore, 'users', uid, sub), where('userId', '==', uid));
      const snap = await getDocs(q);
      for (const docSnap of snap.docs) {
        await deleteDoc(docSnap.ref);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, colPath);
    }
  }

  await seedPlantCollections(uid);
}

export function subscribeInventory(
  userId: string,
  onData: (items: InventoryItem[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const path = `users/${uid}/inventory`;
  const q = query(collection(firestore, 'users', uid, 'inventory'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as InventoryItem)
        .sort((a, b) => a.sku.localeCompare(b.sku));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeWorkOrders(
  userId: string,
  onData: (orders: WorkOrder[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const path = `users/${uid}/workOrders`;
  const q = query(
    collection(firestore, 'users', uid, 'workOrders'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const orders = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as WorkOrder),
      }));
      onData(orders);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeInteractionLogs(
  userId: string,
  onData: (logs: InteractionLog[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const path = `users/${uid}/interactions`;
  const q = query(
    collection(firestore, 'users', uid, 'interactions'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const logs = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as InteractionLog),
      }));
      onData(logs);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Executes an atomic Firestore transaction that creates the WorkOrder (or Reorder Request)
 * and decrements spare-part inventory in the same commit without ever allowing negative stock.
 */
export async function commitWorkOrderTransaction(
  userId: string,
  draft: WorkOrderDraft,
  orderNumber: string
): Promise<{ orderNumber: string; remainingStock: number }> {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const safeOrderId = sanitizeId(orderNumber, 32, 'WO-2301');
  const invRef = doc(firestore, 'users', uid, 'inventory', draft.partSku);
  const woRef = doc(firestore, 'users', uid, 'workOrders', safeOrderId);
  const path = `users/${uid}/workOrders/${safeOrderId}`;

  try {
    return await runTransaction(firestore, async (tx) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) {
        throw new Error(`Inventory SKU ${draft.partSku} not found in Firestore.`);
      }

      const invData = invSnap.data() as InventoryItem;
      const currentQty = invData.quantity;
      let remainingStock = currentQty;

      if (draft.orderType === 'maintenance') {
        if (currentQty < draft.qty) {
          throw new Error(
            `Insufficient stock for ${draft.partSku}: only ${currentQty} left in ${invData.binLocation}.`
          );
        }
        remainingStock = currentQty - draft.qty;
        tx.update(invRef, {
          quantity: remainingStock,
          status: computeInventoryStatus(remainingStock, invData.reorderLevel),
          updatedAt: serverTimestamp(),
        });
      }

      const safeOrder = buildSafeWorkOrderPayload(
        uid,
        {
          orderNumber: safeOrderId,
          draftId: draft.draftId,
          machineId: draft.machineId,
          machineName: draft.machineName,
          faultCode: draft.faultCode,
          partSku: draft.partSku,
          partName: draft.partName,
          binLocation: draft.binLocation,
          qty: draft.qty,
          priority: draft.priority,
          status: 'Open',
          orderType: draft.orderType,
          sourceDocId: draft.sourceDocId,
          sourcePageRef: draft.sourcePageRef,
          notes: draft.notes,
        },
        serverTimestamp(),
        serverTimestamp()
      );

      tx.set(woRef, safeOrder);
      return { orderNumber: safeOrder.orderNumber, remainingStock };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Progresses WorkOrder status strictly following Open -> In Progress -> Resolved.
 */
export async function advanceWorkOrderStatus(
  userId: string,
  orderId: string,
  currentStatus: WorkOrderStatus
): Promise<WorkOrderStatus> {
  const nextStatus: WorkOrderStatus | null =
    currentStatus === 'Open'
      ? 'In Progress'
      : currentStatus === 'In Progress'
        ? 'Resolved'
        : null;

  if (!nextStatus) return currentStatus;

  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const safeId = sanitizeId(orderId, 64);
  const path = `users/${uid}/workOrders/${safeId}`;
  try {
    await updateDoc(doc(firestore, 'users', uid, 'workOrders', safeId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    return nextStatus;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Persists a measured voice diagnostic session log to `/users/{uid}/interactions/{id}`.
 */
export async function saveInteractionLog(
  userId: string,
  log: Omit<InteractionLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const firestore = requireDb();
  const uid = sanitizeId(userId, 128);
  const docId = sanitizeId(`INT-${Date.now().toString(36).toUpperCase()}`, 64);
  const path = `users/${uid}/interactions/${docId}`;
  const safePayload = buildSafeInteractionPayload(uid, log, serverTimestamp(), serverTimestamp());

  try {
    await setDoc(doc(firestore, 'users', uid, 'interactions', docId), safePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
