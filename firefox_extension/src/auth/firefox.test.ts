import { beforeEach, describe, expect, it, vi } from "vitest";

const browserMocks = vi.hoisted(() => ({
  getRedirectURL: vi.fn(),
  launchWebAuthFlow: vi.fn(),
  storageGet: vi.fn(),
  storageRemove: vi.fn(),
  storageSet: vi.fn()
}));

vi.mock("wxt/browser", () => ({
  browser: {
    identity: {
      getRedirectURL: browserMocks.getRedirectURL,
      launchWebAuthFlow: browserMocks.launchWebAuthFlow
    },
    storage: {
      local: {
        get: browserMocks.storageGet,
        remove: browserMocks.storageRemove,
        set: browserMocks.storageSet
      }
    }
  }
}));

describe("Firefox OAuth", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv(
      "WXT_FIREFOX_GOOGLE_CLIENT_ID",
      "configured.apps.googleusercontent.com"
    );
    browserMocks.getRedirectURL.mockReturnValue(
      "https://example.extensions.allizom.org/"
    );
    browserMocks.storageGet.mockResolvedValue({});
    browserMocks.storageRemove.mockResolvedValue(undefined);
    browserMocks.storageSet.mockResolvedValue(undefined);
  });

  it("uses Firefox WebAuthFlow and validates the returned state", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "expected-state" });
    browserMocks.launchWebAuthFlow.mockResolvedValue(
      "https://example.extensions.allizom.org/#access_token=token-1&expires_in=3600&state=expected-state"
    );
    const { getFirefoxAccessToken } = await import("./firefox");

    await expect(getFirefoxAccessToken(true)).resolves.toBe("token-1");
    const call = browserMocks.launchWebAuthFlow.mock.calls[0]?.[0];
    expect(call.interactive).toBe(true);
    expect(call.url).toContain("response_type=token");
    expect(call.url).toContain("prompt=select_account");
    expect(browserMocks.storageRemove).toHaveBeenCalledWith(
      "firefoxGmailDisconnected"
    );
  });

  it("does not silently reconnect after an explicit disconnect", async () => {
    browserMocks.storageGet.mockResolvedValue({
      firefoxGmailDisconnected: true
    });
    const { getFirefoxAccessToken } = await import("./firefox");

    await expect(getFirefoxAccessToken(false)).rejects.toThrow(
      "Gmail is disconnected"
    );
    expect(browserMocks.launchWebAuthFlow).not.toHaveBeenCalled();
  });

  it("clears every cached token on disconnect and checks the stored flag first", async () => {
    let disconnected = false;
    browserMocks.storageGet.mockImplementation(async () =>
      disconnected ? { firefoxGmailDisconnected: true } : {}
    );
    browserMocks.storageSet.mockImplementation(async () => {
      disconnected = true;
    });
    browserMocks.storageRemove.mockImplementation(async () => {
      disconnected = false;
    });
    vi.stubGlobal("crypto", { randomUUID: () => "expected-state" });
    browserMocks.launchWebAuthFlow.mockResolvedValue(
      "https://example.extensions.allizom.org/#access_token=token-1&expires_in=3600&state=expected-state"
    );
    const { disconnectFirefoxAccessToken, getFirefoxAccessToken } =
      await import("./firefox");

    await expect(getFirefoxAccessToken(true)).resolves.toBe("token-1");
    await disconnectFirefoxAccessToken("a-different-token");
    await expect(getFirefoxAccessToken(false)).rejects.toThrow(
      "Gmail is disconnected"
    );
    expect(browserMocks.launchWebAuthFlow).toHaveBeenCalledTimes(1);
  });

  it("does not let an in-flight silent refresh undo Disconnect", async () => {
    let disconnected = false;
    let finishOAuth: ((redirectedTo: string) => void) | undefined;
    browserMocks.storageGet.mockImplementation(async () =>
      disconnected ? { firefoxGmailDisconnected: true } : {}
    );
    browserMocks.storageSet.mockImplementation(async () => {
      disconnected = true;
    });
    browserMocks.storageRemove.mockImplementation(async () => {
      disconnected = false;
    });
    vi.stubGlobal("crypto", { randomUUID: () => "expected-state" });
    browserMocks.launchWebAuthFlow.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finishOAuth = resolve;
        })
    );
    const { disconnectFirefoxAccessToken, getFirefoxAccessToken } =
      await import("./firefox");

    const pendingToken = getFirefoxAccessToken(false);
    await vi.waitFor(() => {
      expect(browserMocks.launchWebAuthFlow).toHaveBeenCalledOnce();
    });
    await disconnectFirefoxAccessToken();
    finishOAuth?.(
      "https://example.extensions.allizom.org/#access_token=token-1&expires_in=3600&state=expected-state"
    );

    await expect(pendingToken).rejects.toThrow("Gmail is disconnected");
    expect(browserMocks.storageRemove).not.toHaveBeenCalled();
  });

  it("does not clear the disconnect marker after a silent OAuth success", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "expected-state" });
    browserMocks.launchWebAuthFlow.mockResolvedValue(
      "https://example.extensions.allizom.org/#access_token=token-1&expires_in=3600&state=expected-state"
    );
    const { getFirefoxAccessToken } = await import("./firefox");

    await expect(getFirefoxAccessToken(false)).resolves.toBe("token-1");
    expect(browserMocks.storageRemove).not.toHaveBeenCalled();
  });

  it("rejects an OAuth response with the wrong state", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "expected-state" });
    browserMocks.launchWebAuthFlow.mockResolvedValue(
      "https://example.extensions.allizom.org/#access_token=token-1&state=wrong-state"
    );
    const { getFirefoxAccessToken } = await import("./firefox");

    await expect(getFirefoxAccessToken(true)).rejects.toThrow(
      "invalid state"
    );
  });
});
