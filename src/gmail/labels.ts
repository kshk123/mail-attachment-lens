import type { GmailLabel } from "../domain/types";

export interface ReconciledLocationIds {
  validIds: string[];
  removedIds: string[];
}

export function reconcileSelectedLocationIds(
  selectedIds: readonly string[],
  labels: readonly GmailLabel[]
): ReconciledLocationIds {
  const availableUserIds = new Set(
    labels
      .filter(({ type }) => type === "user")
      .map(({ id }) => `user:${id}`)
  );
  const validIds: string[] = [];
  const removedIds: string[] = [];

  for (const id of selectedIds) {
    if (!id.startsWith("user:") || availableUserIds.has(id)) {
      validIds.push(id);
    } else {
      removedIds.push(id);
    }
  }

  return { validIds, removedIds };
}
