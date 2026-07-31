import type { SearchProgress } from "../domain/types";

export interface SearchProgressDisplay {
  percent: number;
  targetMessages: number;
}

export function calculateSearchProgress(
  progress: SearchProgress,
  messageLimit: number | undefined,
  isComplete: boolean
): SearchProgressDisplay {
  if (isComplete) {
    return {
      percent: 100,
      targetMessages: progress.listedMessages
    };
  }

  const cappedEstimate =
    progress.estimatedMessages > 0
      ? Math.min(
          progress.estimatedMessages,
          messageLimit ?? progress.estimatedMessages
        )
      : 0;
  const targetMessages = Math.max(
    progress.listedMessages,
    cappedEstimate
  );
  const percent =
    targetMessages > 0
      ? Math.min(
          100,
          Math.round((progress.inspectedMessages / targetMessages) * 100)
        )
      : 0;

  return { percent, targetMessages };
}
