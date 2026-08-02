export const UNDO_HISTORY_MAX_ACTIONS = 20;
export const UNDO_HISTORY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredUndoTrashBatch {
  messageIds: string[];
  createdAt: number;
  labelIdsByMessageId?: Record<string, string[]>;
}

function isStoredLabelMap(candidate: unknown): boolean {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    !Array.isArray(candidate) &&
    Object.entries(candidate).every(
      ([messageId, labelIds]) =>
        messageId.length > 0 &&
        Array.isArray(labelIds) &&
        labelIds.every((labelId) => typeof labelId === "string")
    )
  );
}

function isStoredUndoTrashBatch(
  candidate: unknown
): candidate is StoredUndoTrashBatch {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "messageIds" in candidate &&
    Array.isArray(candidate.messageIds) &&
    candidate.messageIds.length > 0 &&
    candidate.messageIds.every((id) => typeof id === "string") &&
    "createdAt" in candidate &&
    typeof candidate.createdAt === "number" &&
    (!("labelIdsByMessageId" in candidate) ||
      isStoredLabelMap(candidate.labelIdsByMessageId))
  );
}

export function pruneUndoHistory<
  T extends { messageIds: string[]; createdAt: number }
>(history: readonly T[], now = Date.now()): T[] {
  return history
    .filter(
      ({ messageIds, createdAt }) =>
        messageIds.length > 0 &&
        now - createdAt <= UNDO_HISTORY_MAX_AGE_MS
    )
    .slice(-UNDO_HISTORY_MAX_ACTIONS);
}

export function parseStoredUndoHistory(
  stored: unknown,
  now = Date.now()
): StoredUndoTrashBatch[] {
  const candidates = Array.isArray(stored) ? stored : [stored];
  return pruneUndoHistory(
    candidates.filter(isStoredUndoTrashBatch),
    now
  );
}
