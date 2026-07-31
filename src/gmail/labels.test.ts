import { describe, expect, it } from "vitest";
import { reconcileSelectedLocationIds } from "./labels";

describe("reconcileSelectedLocationIds", () => {
  it("removes deleted user labels while preserving system locations", () => {
    expect(
      reconcileSelectedLocationIds(
        ["system:INBOX", "user:Label_1", "user:Label_deleted"],
        [
          {
            id: "Label_1",
            name: "Renamed receipts",
            type: "user"
          }
        ]
      )
    ).toEqual({
      validIds: ["system:INBOX", "user:Label_1"],
      removedIds: ["user:Label_deleted"]
    });
  });
});
