import { extractAttachments } from "../attachments/extract";
import { sanitizeDownloadFilename } from "../attachments/download";
import type {
  AttachmentResult,
  AttachmentSearchOptions,
  GmailAttachmentBody,
  GmailHeader,
  GmailLabel,
  GmailLabelListResponse,
  GmailMessage,
  GmailMessageListResponse,
  GmailMessageSummary,
  GmailProfile,
  SearchProgress
} from "../domain/types";
import { buildGmailQuery } from "./query";

const GMAIL_API_ROOT = "https://gmail.googleapis.com/gmail/v1/users/me";
const MESSAGE_PAGE_SIZE = 500;
const MESSAGE_CONCURRENCY = 6;
const MAX_TRANSIENT_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 500;

export interface GmailAuthSession {
  token: string;
  getAccessToken: (interactive: boolean) => Promise<string>;
  invalidateAccessToken: (token: string) => Promise<void>;
  refreshPromise?: Promise<string>;
  rateLimitHits?: number;
  rateLimitUntil?: number;
}

interface SearchCallbacks {
  onAttachments: (attachments: AttachmentResult[]) => void;
  onProgress: (progress: SearchProgress) => void;
}

export interface GmailMessageMutationResult {
  succeededIds: string[];
  failedIds: string[];
  labelIdsByMessageId?: GmailMessageLabelMap;
  authorizationError?: GmailAuthorizationError;
}

export type GmailMessageLabelMap = Record<string, string[]>;

export interface GmailSearchState {
  pageToken?: string;
  nextPageToken?: string;
  pendingMessageIds: string[];
  processedMessageIds: Set<string>;
  listedMessageIds: Set<string>;
  progress: SearchProgress;
  isComplete: boolean;
}

export class GmailAuthorizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "GmailAuthorizationError";
  }
}

class GmailInsufficientPermissionsError extends GmailAuthorizationError {
  constructor(message: string) {
    super(message);
    this.name = "GmailInsufficientPermissionsError";
  }
}

export class GmailRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GmailRequestError";
  }
}

export class GmailRateLimitError extends GmailRequestError {
  constructor(status: number) {
    super(
      "Gmail is temporarily limiting requests. Wait a moment and try again.",
      status,
      true
    );
    this.name = "GmailRateLimitError";
  }
}

export function createGmailSearchState(): GmailSearchState {
  return {
    pendingMessageIds: [],
    processedMessageIds: new Set(),
    listedMessageIds: new Set(),
    progress: {
      estimatedMessages: 0,
      listedMessages: 0,
      inspectedMessages: 0,
      attachmentsFound: 0
    },
    isComplete: false
  };
}

export function adjustGmailSearchAttachmentCount(
  searchState: GmailSearchState,
  delta: number
): SearchProgress {
  searchState.progress.attachmentsFound = Math.max(
    0,
    searchState.progress.attachmentsFound + delta
  );
  return { ...searchState.progress };
}

function isTransientStatus(status: number): boolean {
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function isRateLimitResponse(status: number, detail: string): boolean {
  return (
    status === 429 ||
    (status === 403 &&
      /rateLimitExceeded|userRateLimitExceeded|rate[_\s-]*limit/i.test(detail))
  );
}

function messageConcurrency(session: GmailAuthSession): number {
  const rateLimitHits = session.rateLimitHits ?? 0;
  if (rateLimitHits >= 2) {
    return 1;
  }
  if (rateLimitHits === 1) {
    return 3;
  }
  return MESSAGE_CONCURRENCY;
}

function messagePageSize(session: GmailAuthSession): number {
  const rateLimitHits = session.rateLimitHits ?? 0;
  if (rateLimitHits >= 2) {
    return 100;
  }
  if (rateLimitHits === 1) {
    return 250;
  }
  return MESSAGE_PAGE_SIZE;
}

function isInsufficientPermissions(status: number, detail: string): boolean {
  return (
    status === 403 &&
    /insufficient(?:[_\s-]+(?:authentication[_\s-]+)?)?(?:permissions?|scopes?)|access_token_scope_insufficient/i.test(
      detail
    )
  );
}

function retryDelayMs(response: Response, retryAttempt: number): number {
  const retryAfter = response.headers.get("Retry-After");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) {
      return Math.min(Math.max(seconds * 1000, 0), 30_000);
    }

    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
      return Math.min(Math.max(retryAt - Date.now(), 0), 30_000);
    }
  }

  return BASE_RETRY_DELAY_MS * 2 ** retryAttempt;
}

async function waitForRetry(
  delayMs: number,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;
    let settled = false;

    const handleAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutId !== undefined) {
        globalThis.clearTimeout(timeoutId);
      }
      signal.removeEventListener("abort", handleAbort);
      reject(
        signal.reason ?? new DOMException("The request was aborted.", "AbortError")
      );
    };

    if (signal.aborted) {
      handleAbort();
      return;
    }

    timeoutId = globalThis.setTimeout(() => {
      settled = true;
      signal.removeEventListener("abort", handleAbort);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", handleAbort, { once: true });

    if (signal.aborted) {
      handleAbort();
    }
  });
}

async function refreshAuthSession(
  session: GmailAuthSession,
  rejectedToken: string
): Promise<string> {
  if (session.token !== rejectedToken) {
    return session.token;
  }

  if (!session.refreshPromise) {
    session.refreshPromise = (async () => {
      await session.invalidateAccessToken(rejectedToken);
      const refreshedToken = await session.getAccessToken(false);
      if (!refreshedToken) {
        throw new Error("Google did not return a refreshed access token.");
      }
      session.token = refreshedToken;
      return refreshedToken;
    })().finally(() => {
      session.refreshPromise = undefined;
    });
  }

  return session.refreshPromise;
}

async function gmailFetch<T>(
  path: string,
  session: GmailAuthSession,
  signal: AbortSignal,
  requestInit: RequestInit = {},
  retryUnauthorized = true,
  retryAttempt = 0
): Promise<T> {
  const sharedRateLimitDelay =
    (session.rateLimitUntil ?? 0) - Date.now();
  if (sharedRateLimitDelay > 0) {
    await waitForRetry(sharedRateLimitDelay, signal);
  }

  const requestToken = session.token;
  const headers = new Headers(requestInit.headers);
  headers.set("Authorization", `Bearer ${requestToken}`);
  let response: Response;

  try {
    response = await fetch(`${GMAIL_API_ROOT}${path}`, {
      ...requestInit,
      headers,
      signal
    });
  } catch (error) {
    signal.throwIfAborted();
    if (retryAttempt < MAX_TRANSIENT_RETRIES) {
      await waitForRetry(
        BASE_RETRY_DELAY_MS * 2 ** retryAttempt,
        signal
      );
      return gmailFetch<T>(
        path,
        session,
        signal,
        requestInit,
        retryUnauthorized,
        retryAttempt + 1
      );
    }
    throw new GmailRequestError(
      "Could not reach Gmail after several attempts. Check your connection and try again.",
      0,
      true,
      { cause: error }
    );
  }

  if (!response.ok) {
    if (response.status === 401) {
      if (retryUnauthorized) {
        try {
          await refreshAuthSession(session, requestToken);
        } catch (error) {
          throw new GmailAuthorizationError(
            "Google authorization expired and could not be refreshed. Reconnect and try again.",
            { cause: error }
          );
        }
        return gmailFetch<T>(
          path,
          session,
          signal,
          requestInit,
          false,
          retryAttempt
        );
      }

      try {
        await session.invalidateAccessToken(requestToken);
      } catch {
        // The useful error is the failed authorization, not cache cleanup.
      }
      throw new GmailAuthorizationError(
        "Google rejected the refreshed authorization. Reconnect and try again."
      );
    }

    const detail = await response.text();
    if (isInsufficientPermissions(response.status, detail)) {
      throw new GmailInsufficientPermissionsError(
        "Google authorization is missing required Gmail permission. Please reconnect and allow access again."
      );
    }

    const rateLimited = isRateLimitResponse(response.status, detail);
    const retryable = rateLimited || isTransientStatus(response.status);
    if (rateLimited) {
      session.rateLimitHits = (session.rateLimitHits ?? 0) + 1;
    }
    if (retryable && retryAttempt < MAX_TRANSIENT_RETRIES) {
      const delay = retryDelayMs(response, retryAttempt);
      if (rateLimited) {
        session.rateLimitUntil = Math.max(
          session.rateLimitUntil ?? 0,
          Date.now() + delay
        );
      }
      await waitForRetry(delay, signal);
      return gmailFetch<T>(
        path,
        session,
        signal,
        requestInit,
        retryUnauthorized,
        retryAttempt + 1
      );
    }
    if (rateLimited) {
      throw new GmailRateLimitError(response.status);
    }
    throw new GmailRequestError(
      `Gmail API request failed (${response.status})${
        detail ? `: ${detail}` : ""
      }`,
      response.status,
      retryable
    );
  }

  return (await response.json()) as T;
}

export async function setGmailMessagesTrashed(
  messageIds: readonly string[],
  trashed: boolean,
  session: GmailAuthSession,
  signal: AbortSignal,
  restoreLabelIdsByMessageId: GmailMessageLabelMap = {}
): Promise<GmailMessageMutationResult> {
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  const capturedLabelIdsByMessageId: GmailMessageLabelMap = {};

  for (let index = 0; index < messageIds.length; index += 1) {
    signal.throwIfAborted();
    const messageId = messageIds[index];
    if (!messageId) {
      continue;
    }

    try {
      let currentLabelIds: string[] = [];
      if (trashed) {
        const currentMessage = await gmailFetch<GmailMessage>(
          `/messages/${encodeURIComponent(messageId)}?format=minimal&fields=id,labelIds`,
          session,
          signal
        );
        currentLabelIds = [...(currentMessage.labelIds ?? [])];
      }
      const restoreLabelIds = [
        ...new Set(restoreLabelIdsByMessageId[messageId] ?? [])
      ];
      if (!trashed && restoreLabelIds.length > 0) {
        await gmailFetch<GmailMessage>(
          `/messages/${encodeURIComponent(messageId)}/modify`,
          session,
          signal,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              addLabelIds: restoreLabelIds,
              removeLabelIds: ["TRASH"]
            })
          }
        );
      } else {
        const action = trashed ? "trash" : "untrash";
        await gmailFetch<GmailMessage>(
          `/messages/${encodeURIComponent(messageId)}/${action}`,
          session,
          signal,
          { method: "POST" }
        );
      }
      succeededIds.push(messageId);
      if (trashed) {
        capturedLabelIdsByMessageId[messageId] = currentLabelIds;
      }
    } catch (error) {
      failedIds.push(
        ...messageIds.slice(index).filter((id): id is string => Boolean(id))
      );
      const authorizationError =
        error instanceof GmailInsufficientPermissionsError
          ? new GmailAuthorizationError(
              `${
                trashed ? "Trash" : "Restoring from Trash"
              } needs additional Google authorization. Please reconnect and allow access again.`,
              { cause: error }
            )
          : error instanceof GmailAuthorizationError
            ? error
            : undefined;
      return {
        succeededIds,
        failedIds,
        ...(trashed
          ? { labelIdsByMessageId: capturedLabelIdsByMessageId }
          : {}),
        authorizationError
      };
    }
  }

  return {
    succeededIds,
    failedIds,
    ...(trashed
      ? { labelIdsByMessageId: capturedLabelIdsByMessageId }
      : {})
  };
}

export async function listGmailLabels(
  session: GmailAuthSession,
  signal: AbortSignal
): Promise<GmailLabel[]> {
  const response = await gmailFetch<GmailLabelListResponse>(
    "/labels?fields=labels(id,name,type)",
    session,
    signal
  );
  return response.labels ?? [];
}

export async function getGmailProfile(
  session: GmailAuthSession,
  signal: AbortSignal
): Promise<GmailProfile> {
  return gmailFetch<GmailProfile>(
    "/profile?fields=emailAddress",
    session,
    signal
  );
}

function gmailHeaderValue(
  headers: GmailHeader[] | undefined,
  name: string
): string {
  return (
    headers?.find(
      (header) => header.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    )?.value ?? ""
  );
}

export async function getGmailMessageSummaries(
  messageIds: readonly string[],
  session: GmailAuthSession,
  signal: AbortSignal
): Promise<GmailMessageSummary[]> {
  const uniqueMessageIds = [...new Set(messageIds)];
  const summaries: GmailMessageSummary[] = [];
  const workerController = new AbortController();
  let nextIndex = 0;
  let firstFailure: unknown;

  const abortFromParent = (): void => {
    workerController.abort(signal.reason);
  };
  if (signal.aborted) {
    abortFromParent();
  } else {
    signal.addEventListener("abort", abortFromParent, { once: true });
  }

  const worker = async (): Promise<void> => {
    while (
      nextIndex < uniqueMessageIds.length &&
      firstFailure === undefined &&
      !workerController.signal.aborted
    ) {
      const messageId = uniqueMessageIds[nextIndex];
      nextIndex += 1;
      if (!messageId) {
        continue;
      }

      try {
        const message = await gmailFetch<GmailMessage>(
          `/messages/${encodeURIComponent(
            messageId
          )}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=id%2CthreadId%2CinternalDate%2Cpayload%28headers%29`,
          session,
          workerController.signal
        );
        const headers = message.payload?.headers;
        summaries.push({
          messageId,
          sender: gmailHeaderValue(headers, "From") || "Unknown sender",
          subject: gmailHeaderValue(headers, "Subject") || "(No subject)",
          messageDate: Number(message.internalDate) || 0
        });
      } catch (error) {
        if (
          error instanceof GmailRequestError &&
          error.status === 404 &&
          !signal.aborted
        ) {
          continue;
        }
        if (firstFailure === undefined && !signal.aborted) {
          firstFailure = error;
          workerController.abort(error);
        }
        return;
      }
    }
  };

  try {
    await Promise.allSettled(
      Array.from(
        { length: Math.min(4, uniqueMessageIds.length) },
        () => worker()
      )
    );
  } finally {
    signal.removeEventListener("abort", abortFromParent);
  }

  signal.throwIfAborted();
  if (firstFailure !== undefined) {
    throw firstFailure;
  }
  return summaries;
}

async function inspectMessagePage(
  messageIds: readonly string[],
  session: GmailAuthSession,
  options: AttachmentSearchOptions,
  parentSignal: AbortSignal,
  progress: SearchProgress,
  searchState: GmailSearchState,
  callbacks: SearchCallbacks
): Promise<void> {
  const workerController = new AbortController();
  let nextMessageIndex = 0;
  let firstFailure: unknown;

  const abortWorkersFromParent = (): void => {
    workerController.abort(parentSignal.reason);
  };

  if (parentSignal.aborted) {
    abortWorkersFromParent();
  } else {
    parentSignal.addEventListener("abort", abortWorkersFromParent, {
      once: true
    });
  }

  const worker = async (workerIndex: number): Promise<void> => {
    while (
      nextMessageIndex < messageIds.length &&
      firstFailure === undefined &&
      !workerController.signal.aborted
    ) {
      if (workerIndex >= messageConcurrency(session)) {
        return;
      }

      const messageId = messageIds[nextMessageIndex];
      nextMessageIndex += 1;

      if (!messageId) {
        continue;
      }

      try {
        workerController.signal.throwIfAborted();
        const message = await gmailFetch<GmailMessage>(
          `/messages/${encodeURIComponent(messageId)}?format=full&fields=id,threadId,internalDate,payload`,
          session,
          workerController.signal
        );

        if (firstFailure !== undefined || workerController.signal.aborted) {
          return;
        }

        const attachments = extractAttachments(
          message,
          options.categories,
          options.includeInline
        );
        searchState.processedMessageIds.add(messageId);
        progress.inspectedMessages += 1;
        progress.attachmentsFound += attachments.length;

        if (attachments.length > 0) {
          callbacks.onAttachments(attachments);
        }
        callbacks.onProgress({ ...progress });
      } catch (error) {
        if (
          error instanceof GmailRequestError &&
          error.status === 404 &&
          !parentSignal.aborted
        ) {
          searchState.processedMessageIds.add(messageId);
          progress.inspectedMessages += 1;
          callbacks.onProgress({ ...progress });
          continue;
        }

        if (firstFailure === undefined && !parentSignal.aborted) {
          firstFailure = error;
          workerController.abort(error);
        }
        return;
      }
    }
  };

  const workerCount = Math.min(
    messageConcurrency(session),
    messageIds.length
  );
  try {
    await Promise.allSettled(
      Array.from({ length: workerCount }, (_, index) => worker(index))
    );
  } finally {
    parentSignal.removeEventListener("abort", abortWorkersFromParent);
  }

  parentSignal.throwIfAborted();
  if (firstFailure !== undefined) {
    throw firstFailure;
  }
}

export async function searchGmailAttachments(
  session: GmailAuthSession,
  options: AttachmentSearchOptions,
  signal: AbortSignal,
  callbacks: SearchCallbacks,
  searchState: GmailSearchState = createGmailSearchState()
): Promise<void> {
  if (searchState.isComplete) {
    callbacks.onProgress({ ...searchState.progress });
    return;
  }

  const progress = searchState.progress;
  const query = buildGmailQuery(options.query);

  do {
    signal.throwIfAborted();
    if (searchState.pendingMessageIds.length === 0) {
      const remaining =
        options.messageLimit === undefined
          ? MESSAGE_PAGE_SIZE
          : options.messageLimit - searchState.listedMessageIds.size;

      if (remaining <= 0) {
        searchState.isComplete = true;
        break;
      }

      const maxResults = Math.min(messagePageSize(session), remaining);
      const parameters = new URLSearchParams({
        q: query,
        maxResults: String(maxResults)
      });
      if (options.includeSpamTrash) {
        parameters.set("includeSpamTrash", "true");
      }
      if (searchState.pageToken) {
        parameters.set("pageToken", searchState.pageToken);
      }

      const page = await gmailFetch<GmailMessageListResponse>(
        `/messages?${parameters.toString()}`,
        session,
        signal
      );
      const messageIds = (page.messages ?? []).map(({ id }) => id);
      for (const messageId of messageIds) {
        searchState.listedMessageIds.add(messageId);
      }
      searchState.pendingMessageIds = messageIds;
      searchState.nextPageToken = page.nextPageToken;
      progress.estimatedMessages = page.resultSizeEstimate ?? 0;
      progress.listedMessages = searchState.listedMessageIds.size;
      callbacks.onProgress({ ...progress });
    }

    const messageIds = searchState.pendingMessageIds.filter(
      (messageId) => !searchState.processedMessageIds.has(messageId)
    );

    await inspectMessagePage(
      messageIds,
      session,
      options,
      signal,
      progress,
      searchState,
      callbacks
    );

    searchState.pendingMessageIds = [];
    searchState.pageToken = searchState.nextPageToken;
    searchState.nextPageToken = undefined;
    if (
      !searchState.pageToken ||
      (options.messageLimit !== undefined &&
        searchState.listedMessageIds.size >= options.messageLimit)
    ) {
      searchState.isComplete = true;
    }
  } while (!searchState.isComplete);
}

export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized.padEnd(normalized.length + paddingLength, "="));
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

export async function downloadAttachment(
  attachment: AttachmentResult,
  session: GmailAuthSession,
  signal: AbortSignal
): Promise<void> {
  let encodedData = attachment.embeddedData;

  if (!encodedData && attachment.attachmentId) {
    const body = await gmailFetch<GmailAttachmentBody>(
      `/messages/${encodeURIComponent(
        attachment.messageId
      )}/attachments/${encodeURIComponent(attachment.attachmentId)}`,
      session,
      signal
    );
    encodedData = body.data;
  }

  if (!encodedData) {
    throw new Error(`Gmail did not return data for ${attachment.filename}.`);
  }

  const blob = new Blob([decodeBase64Url(encodedData)], {
    type: attachment.mimeType
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = sanitizeDownloadFilename(attachment.filename);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
