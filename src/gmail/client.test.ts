import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AttachmentSearchOptions,
  SearchProgress
} from "../domain/types";
import {
  adjustGmailSearchAttachmentCount,
  createGmailSearchState,
  decodeBase64Url,
  GmailAuthorizationError,
  GmailRequestError,
  getGmailMessageSummaries,
  getGmailProfile,
  listGmailLabels,
  setGmailMessagesTrashed,
  type GmailAuthSession,
  searchGmailAttachments
} from "./client";

const SEARCH_OPTIONS: AttachmentSearchOptions = {
  query: "from:alice@example.com",
  categories: ["all"],
  includeInline: false
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function createAuthSession(
  overrides: Partial<GmailAuthSession> = {}
): GmailAuthSession {
  return {
    token: "initial-token",
    getAccessToken: vi.fn(async () => "refreshed-token"),
    invalidateAccessToken: vi.fn(async () => undefined),
    ...overrides
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("searchGmailAttachments", () => {
  it("paginates without exceeding the configured message limit", async () => {
    let listPage = 0;
    const progressUpdates: SearchProgress[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes("/messages?")) {
        listPage += 1;
        if (listPage === 1) {
          expect(url).toContain("maxResults=3");
          return jsonResponse({
            messages: [
              { id: "message-1", threadId: "thread-1" },
              { id: "message-2", threadId: "thread-2" }
            ],
            nextPageToken: "next",
            resultSizeEstimate: 20
          });
        }

        expect(url).toContain("maxResults=1");
        return jsonResponse({
          messages: [{ id: "message-3", threadId: "thread-3" }],
          resultSizeEstimate: 20
        });
      }

      const messageId = url.match(/\/messages\/([^?]+)/)?.[1] ?? "unknown";
      return jsonResponse({
        id: messageId,
        threadId: `thread-${messageId}`,
        payload: { mimeType: "multipart/mixed", parts: [] }
      });
    });

    await searchGmailAttachments(
      createAuthSession(),
      { ...SEARCH_OPTIONS, messageLimit: 3 },
      new AbortController().signal,
      {
        onAttachments: vi.fn(),
        onProgress: (progress) => progressUpdates.push(progress)
      }
    );

    expect(listPage).toBe(2);
    expect(progressUpdates.at(-1)).toMatchObject({
      listedMessages: 3,
      inspectedMessages: 3
    });
  });

  it("aborts and drains sibling workers after the first message failure", async () => {
    let slowRequestWasAborted = false;
    const onAttachments = vi.fn();
    const onProgress = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);

      if (url.includes("/messages?")) {
        return jsonResponse({
          messages: [
            { id: "failing-message", threadId: "thread-1" },
            { id: "slow-message", threadId: "thread-2" }
          ]
        });
      }

      if (url.includes("/failing-message?")) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return jsonResponse({ error: "invalid request" }, 400);
      }

      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        const rejectAsAborted = (): void => {
          slowRequestWasAborted = true;
          reject(
            signal?.reason ??
              new DOMException("The request was aborted.", "AbortError")
          );
        };

        if (signal?.aborted) {
          rejectAsAborted();
          return;
        }
        signal?.addEventListener("abort", rejectAsAborted, { once: true });
      });
    });

    await expect(
      searchGmailAttachments(
        createAuthSession(),
        SEARCH_OPTIONS,
        new AbortController().signal,
        { onAttachments, onProgress }
      )
    ).rejects.toThrow("Gmail API request failed (400)");

    expect(slowRequestWasAborted).toBe(true);
    expect(onAttachments).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  it("invalidates a rejected token and retries once with a fresh token", async () => {
    const invalidateAccessToken = vi.fn(async () => undefined);
    const getAccessToken = vi.fn(async () => "refreshed-token");
    const session = createAuthSession({
      invalidateAccessToken,
      getAccessToken
    });
    let requestCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      requestCount += 1;
      const authorization = new Headers(init?.headers).get("Authorization");

      if (authorization === "Bearer initial-token") {
        return jsonResponse({ error: "expired" }, 401);
      }

      expect(authorization).toBe("Bearer refreshed-token");
      return jsonResponse({ messages: [] });
    });

    await searchGmailAttachments(
      session,
      SEARCH_OPTIONS,
      new AbortController().signal,
      { onAttachments: vi.fn(), onProgress: vi.fn() }
    );

    expect(requestCount).toBe(2);
    expect(invalidateAccessToken).toHaveBeenCalledOnce();
    expect(invalidateAccessToken).toHaveBeenCalledWith("initial-token");
    expect(getAccessToken).toHaveBeenCalledWith(false);
    expect(session.token).toBe("refreshed-token");
  });

  it("invalidates a refreshed token when the single retry is also rejected", async () => {
    const invalidateAccessToken = vi.fn(async () => undefined);
    const session = createAuthSession({ invalidateAccessToken });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "expired" }, 401)
    );

    await expect(
      searchGmailAttachments(
        session,
        SEARCH_OPTIONS,
        new AbortController().signal,
        { onAttachments: vi.fn(), onProgress: vi.fn() }
      )
    ).rejects.toBeInstanceOf(GmailAuthorizationError);

    expect(invalidateAccessToken).toHaveBeenNthCalledWith(1, "initial-token");
    expect(invalidateAccessToken).toHaveBeenNthCalledWith(2, "refreshed-token");
  });

  it("does not misreport a Gmail outage after token refresh as an auth failure", async () => {
    let requestCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      requestCount += 1;
      if (requestCount === 1) {
        return jsonResponse({ error: "expired" }, 401);
      }
      return new Response(JSON.stringify({ error: "busy" }), {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "0"
          }
        });
    });

    const request = searchGmailAttachments(
      createAuthSession(),
      SEARCH_OPTIONS,
      new AbortController().signal,
      { onAttachments: vi.fn(), onProgress: vi.fn() }
    );

    await expect(request).rejects.toMatchObject({
      constructor: GmailRequestError,
      status: 503,
      retryable: true
    });
  });

  it("retries transient Gmail failures before continuing", async () => {
    let listAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages?")) {
        listAttempts += 1;
        if (listAttempts < 3) {
          return new Response(JSON.stringify({ error: "busy" }), {
            status: 503,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "0"
            }
          });
        }
        return jsonResponse({ messages: [] });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    await searchGmailAttachments(
      createAuthSession(),
      SEARCH_OPTIONS,
      new AbortController().signal,
      { onAttachments: vi.fn(), onProgress: vi.fn() }
    );

    expect(listAttempts).toBe(3);
  });

  it("slows later pages after Gmail reports a rate limit", async () => {
    let listPage = 0;
    let messageAttempts = 0;
    const session = createAuthSession();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages?")) {
        listPage += 1;
        if (listPage === 1) {
          expect(url).toContain("maxResults=500");
          return jsonResponse({
            messages: [{ id: "message-1", threadId: "thread-1" }],
            nextPageToken: "next"
          });
        }

        expect(url).toContain("maxResults=250");
        return jsonResponse({ messages: [] });
      }

      messageAttempts += 1;
      if (messageAttempts === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: "User rate limit exceeded.",
              errors: [{ reason: "userRateLimitExceeded" }]
            }
          }),
          {
            status: 403,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "0"
            }
          }
        );
      }

      return jsonResponse({
        id: "message-1",
        threadId: "thread-1",
        payload: { mimeType: "multipart/mixed", parts: [] }
      });
    });

    await searchGmailAttachments(
      session,
      SEARCH_OPTIONS,
      new AbortController().signal,
      { onAttachments: vi.fn(), onProgress: vi.fn() }
    );

    expect(messageAttempts).toBe(2);
    expect(session.rateLimitHits).toBe(1);
    expect(listPage).toBe(2);
  });

  it("skips messages that disappear after the result page is listed", async () => {
    const progressUpdates: SearchProgress[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages?")) {
        return jsonResponse({
          messages: [
            { id: "gone", threadId: "thread-gone" },
            { id: "present", threadId: "thread-present" }
          ]
        });
      }
      if (url.includes("/messages/gone?")) {
        return jsonResponse({ error: "not found" }, 404);
      }
      return jsonResponse({
        id: "present",
        threadId: "thread-present",
        payload: { mimeType: "multipart/mixed", parts: [] }
      });
    });

    await searchGmailAttachments(
      createAuthSession(),
      SEARCH_OPTIONS,
      new AbortController().signal,
      {
        onAttachments: vi.fn(),
        onProgress: (progress) => progressUpdates.push(progress)
      }
    );

    expect(progressUpdates.at(-1)).toMatchObject({
      listedMessages: 2,
      inspectedMessages: 2
    });
  });

  it("resumes a failed page without fetching completed messages twice", async () => {
    const searchState = createGmailSearchState();
    let firstMessageFetches = 0;
    let secondMessageFetches = 0;
    let shouldFail = true;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages?")) {
        return jsonResponse({
          messages: [
            { id: "first", threadId: "thread-first" },
            { id: "second", threadId: "thread-second" }
          ]
        });
      }
      if (url.includes("/messages/first?")) {
        firstMessageFetches += 1;
        return jsonResponse({
          id: "first",
          threadId: "thread-first",
          payload: { mimeType: "multipart/mixed", parts: [] }
        });
      }
      secondMessageFetches += 1;
      if (shouldFail) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return jsonResponse({ error: "invalid request" }, 400);
      }
      return jsonResponse({
        id: "second",
        threadId: "thread-second",
        payload: { mimeType: "multipart/mixed", parts: [] }
      });
    });

    await expect(
      searchGmailAttachments(
        createAuthSession(),
        SEARCH_OPTIONS,
        new AbortController().signal,
        { onAttachments: vi.fn(), onProgress: vi.fn() },
        searchState
      )
    ).rejects.toThrow("Gmail API request failed (400)");

    shouldFail = false;
    await searchGmailAttachments(
      createAuthSession(),
      SEARCH_OPTIONS,
      new AbortController().signal,
      { onAttachments: vi.fn(), onProgress: vi.fn() },
      searchState
    );

    expect(firstMessageFetches).toBe(1);
    expect(secondMessageFetches).toBe(2);
    expect(searchState.isComplete).toBe(true);
  });
});

describe("adjustGmailSearchAttachmentCount", () => {
  it("updates resumable search counts without going below zero", () => {
    const searchState = createGmailSearchState();
    searchState.progress.attachmentsFound = 5;

    expect(
      adjustGmailSearchAttachmentCount(searchState, -2).attachmentsFound
    ).toBe(3);
    expect(searchState.progress.attachmentsFound).toBe(3);

    expect(
      adjustGmailSearchAttachmentCount(searchState, -10).attachmentsFound
    ).toBe(0);
    expect(searchState.progress.attachmentsFound).toBe(0);
  });
});

describe("decodeBase64Url", () => {
  it("decodes unpadded URL-safe attachment data", () => {
    expect(Array.from(decodeBase64Url("SGVsbG8td29ybGQ_"))).toEqual([
      72, 101, 108, 108, 111, 45, 119, 111, 114, 108, 100, 63
    ]);
  });
});

describe("setGmailMessagesTrashed", () => {
  it("captures current labels immediately before moving each message to Trash", async () => {
    const requests: Array<{ url: string; method?: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      requests.push({ url, method: init?.method });
      if (!init?.method) {
        return jsonResponse({
          id: "message",
          labelIds: url.includes("message%2F1")
            ? ["INBOX", "Label_1"]
            : ["Label_2"]
        });
      }
      return jsonResponse({ id: "message" });
    });

    const result = await setGmailMessagesTrashed(
      ["message/1", "message-2"],
      true,
      createAuthSession(),
      new AbortController().signal
    );

    expect(result).toEqual({
      succeededIds: ["message/1", "message-2"],
      failedIds: [],
      labelIdsByMessageId: {
        "message/1": ["INBOX", "Label_1"],
        "message-2": ["Label_2"]
      }
    });
    expect(requests).toEqual([
      {
        url: expect.stringContaining(
          "/messages/message%2F1?format=minimal&fields=id,labelIds"
        ),
        method: undefined
      },
      {
        url: expect.stringContaining("/messages/message%2F1/trash"),
        method: "POST"
      },
      {
        url: expect.stringContaining(
          "/messages/message-2?format=minimal&fields=id,labelIds"
        ),
        method: undefined
      },
      {
        url: expect.stringContaining("/messages/message-2/trash"),
        method: "POST"
      }
    ]);
  });

  it("uses the untrash endpoint for undo", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "message-1" }));

    await setGmailMessagesTrashed(
      ["message-1"],
      false,
      createAuthSession(),
      new AbortController().signal
    );

    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      "/messages/message-1/untrash"
    );
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("removes Trash and reapplies original labels when restoring", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "message-1" }));

    const result = await setGmailMessagesTrashed(
      ["message-1"],
      false,
      createAuthSession(),
      new AbortController().signal,
      { "message-1": ["INBOX", "Label_1", "INBOX"] }
    );

    expect(result).toEqual({
      succeededIds: ["message-1"],
      failedIds: []
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      "/messages/message-1/modify"
    );
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({
        addLabelIds: ["INBOX", "Label_1"],
        removeLabelIds: ["TRASH"]
      })
    });
  });

  it("stops after a failure and reports unprocessed messages", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ id: "message-1", labelIds: ["INBOX"] })
      )
      .mockResolvedValueOnce(jsonResponse({ id: "message-1" }))
      .mockResolvedValueOnce(jsonResponse({ error: "invalid" }, 400));

    const result = await setGmailMessagesTrashed(
      ["message-1", "message-2", "message-3"],
      true,
      createAuthSession(),
      new AbortController().signal
    );

    expect(result).toEqual({
      succeededIds: ["message-1"],
      failedIds: ["message-2", "message-3"],
      labelIdsByMessageId: {
        "message-1": ["INBOX"]
      }
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("returns authorization failures so the UI can request reconnection", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "expired" }, 401)
    );

    const result = await setGmailMessagesTrashed(
      ["message-1", "message-2"],
      true,
      createAuthSession(),
      new AbortController().signal
    );

    expect(result.succeededIds).toEqual([]);
    expect(result.failedIds).toEqual(["message-1", "message-2"]);
    expect(result.authorizationError).toBeInstanceOf(
      GmailAuthorizationError
    );
  });

  it("explains how to recover when Trash permission is missing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: 403,
            message: "Request had insufficient authentication scopes.",
            status: "PERMISSION_DENIED",
            details: [
              {
                reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT"
              }
            ]
          }
        },
        403
      )
    );

    const result = await setGmailMessagesTrashed(
      ["message-1"],
      true,
      createAuthSession(),
      new AbortController().signal
    );

    expect(result.failedIds).toEqual(["message-1"]);
    expect(result.authorizationError).toBeInstanceOf(
      GmailAuthorizationError
    );
    expect(result.authorizationError?.message).toBe(
      "Trash needs additional Google authorization. Please reconnect and allow access again."
    );
  });

  it("does not misclassify unrelated Gmail 403 failures as authorization", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: 403,
            message: "A policy prevents this operation.",
            status: "PERMISSION_DENIED"
          }
        },
        403
      )
    );

    const result = await setGmailMessagesTrashed(
      ["message-1"],
      true,
      createAuthSession(),
      new AbortController().signal
    );

    expect(result.authorizationError).toBeUndefined();
    expect(result.failedIds).toEqual(["message-1"]);
  });
});

describe("listGmailLabels", () => {
  it("returns Gmail system and user labels", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        labels: [
          { id: "INBOX", name: "INBOX", type: "system" },
          { id: "Label_1", name: "Receipts", type: "user" }
        ]
      })
    );

    await expect(
      listGmailLabels(
        createAuthSession(),
        new AbortController().signal
      )
    ).resolves.toHaveLength(2);
  });
});

describe("getGmailProfile", () => {
  it("returns the active Gmail account address", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ emailAddress: "person@example.com" })
    );

    await expect(
      getGmailProfile(
        createAuthSession(),
        new AbortController().signal
      )
    ).resolves.toEqual({ emailAddress: "person@example.com" });
  });
});

describe("getGmailMessageSummaries", () => {
  it("loads subject, sender, and date for Trash history", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const messageId =
        String(input).match(/\/messages\/([^?]+)/)?.[1] ?? "unknown";
      return jsonResponse({
        id: messageId,
        threadId: `thread-${messageId}`,
        internalDate: "1767225600000",
        payload: {
          headers: [
            { name: "From", value: "Alice <alice@example.com>" },
            { name: "Subject", value: `Subject ${messageId}` }
          ]
        }
      });
    });

    await expect(
      getGmailMessageSummaries(
        ["message-1", "message-2"],
        createAuthSession(),
        new AbortController().signal
      )
    ).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          messageId: "message-1",
          sender: "Alice <alice@example.com>",
          subject: "Subject message-1",
          messageDate: 1767225600000
        }),
        expect.objectContaining({ messageId: "message-2" })
      ])
    );
  });

  it("skips messages no longer available in Gmail Trash", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "not found" }, 404)
    );

    await expect(
      getGmailMessageSummaries(
        ["missing"],
        createAuthSession(),
        new AbortController().signal
      )
    ).resolves.toEqual([]);
  });
});
