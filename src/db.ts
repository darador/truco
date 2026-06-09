import { Card, Player, EnvidoActionType, TrucoActionType } from './types';

export interface RecordedRecommendation {
  historyState: string[];
  recommendedAction: string;
  confidence: number;
  ev: number;
  actionTaken: string;
}

export interface RecordedHand {
  id: string; // Unique hand identifier (UUID or timestamp)
  gameId: string; // Game identifier to group hands of a same match
  timestamp: string; // ISO datetime
  initialScore: { player: number; opponent: number };
  position: 'mano' | 'pie';
  myHand: Card[];
  opponentPoints: number | null;
  playedCardsPlayer: Card[];
  playedCardsOpponent: Card[];
  envidoHistory: { player: Player; action: EnvidoActionType }[];
  trucoHistory: { player: Player; action: TrucoActionType }[];
  winner: Player | null;
  pointsWon: number;
  recommendations: RecordedRecommendation[];
}

export class TrucoDB {
  private static dbName = 'TrucoAdvisorDB';
  private static storeName = 'hands';
  private static version = 1;

  private static open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        reject(new Error('IndexedDB is not supported in this environment.'));
        return;
      }
      const request = window.indexedDB.open(this.dbName, this.version);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'id' });
        }
      };
    });
  }

  static saveHand(hand: RecordedHand): Promise<void> {
    return this.open().then(db => {
      return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, 'readwrite');
        const store = transaction.objectStore(this.storeName);
        const request = store.put(hand);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    });
  }

  static getAllHands(): Promise<RecordedHand[]> {
    return this.open().then(db => {
      return new Promise<RecordedHand[]>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, 'readonly');
        const store = transaction.objectStore(this.storeName);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    });
  }

  static clearAll(): Promise<void> {
    return this.open().then(db => {
      return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, 'readwrite');
        const store = transaction.objectStore(this.storeName);
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    });
  }
}
