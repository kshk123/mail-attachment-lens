import { describe, expect, it } from "vitest";
import type { SearchProgress } from "../domain/types";
import { calculateSearchProgress } from "./progress";

const OVERESTIMATED_PROGRESS: SearchProgress = {
  estimatedMessages: 500,
  listedMessages: 100,
  inspectedMessages: 100,
  attachmentsFound: 12
};

describe("calculateSearchProgress", () => {
  it("uses Gmail's capped estimate while a search is still running", () => {
    expect(
      calculateSearchProgress(OVERESTIMATED_PROGRESS, undefined, false)
    ).toEqual({
      percent: 20,
      targetMessages: 500
    });
  });

  it("uses the known listed count after a successful search", () => {
    expect(
      calculateSearchProgress(OVERESTIMATED_PROGRESS, undefined, true)
    ).toEqual({
      percent: 100,
      targetMessages: 100
    });
  });

  it("reports a completed empty search as complete", () => {
    expect(
      calculateSearchProgress(
        {
          estimatedMessages: 50,
          listedMessages: 0,
          inspectedMessages: 0,
          attachmentsFound: 0
        },
        undefined,
        true
      )
    ).toEqual({
      percent: 100,
      targetMessages: 0
    });
  });
});
