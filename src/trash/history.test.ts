import { describe, expect, it } from "vitest";
import {
  parseStoredUndoHistory,
  pruneUndoHistory,
  UNDO_HISTORY_MAX_ACTIONS,
  UNDO_HISTORY_MAX_AGE_MS
} from "./history";

describe("Trash Undo history", () => {
  it("migrates the previous single-batch storage format", () => {
    expect(
      parseStoredUndoHistory(
        { messageIds: ["message-1"], createdAt: 1_000 },
        1_000
      )
    ).toEqual([{ messageIds: ["message-1"], createdAt: 1_000 }]);
  });

  it("drops expired actions and keeps the newest 20", () => {
    const now = UNDO_HISTORY_MAX_AGE_MS + 10_000;
    const history = [
      { messageIds: ["expired"], createdAt: 1 },
      ...Array.from(
        { length: UNDO_HISTORY_MAX_ACTIONS + 3 },
        (_, index) => ({
          messageIds: [`message-${index}`],
          createdAt: now - 1_000 + index
        })
      )
    ];

    const pruned = pruneUndoHistory(history, now);

    expect(pruned).toHaveLength(UNDO_HISTORY_MAX_ACTIONS);
    expect(pruned[0]?.messageIds).toEqual(["message-3"]);
    expect(pruned.at(-1)?.messageIds).toEqual(["message-22"]);
  });

  it("ignores invalid stored records", () => {
    expect(
      parseStoredUndoHistory(
        [
          { messageIds: [], createdAt: 100 },
          { messageIds: [42], createdAt: 100 },
          { messageIds: ["valid"], createdAt: 100 }
        ],
        100
      )
    ).toEqual([{ messageIds: ["valid"], createdAt: 100 }]);
  });

  it("preserves saved labels used to restore the original location", () => {
    expect(
      parseStoredUndoHistory(
        {
          messageIds: ["message-1"],
          createdAt: 100,
          labelIdsByMessageId: {
            "message-1": ["INBOX", "Label_1"]
          }
        },
        100
      )
    ).toEqual([
      {
        messageIds: ["message-1"],
        createdAt: 100,
        labelIdsByMessageId: {
          "message-1": ["INBOX", "Label_1"]
        }
      }
    ]);
  });
});
