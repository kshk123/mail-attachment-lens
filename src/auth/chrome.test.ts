import { beforeEach, describe, expect, it, vi } from "vitest";

const browserMocks = vi.hoisted(() => ({
  getManifest: vi.fn(),
  storageGet: vi.fn(),
  storageSet: vi.fn(),
  getAuthToken: vi.fn(),
  removeCachedAuthToken: vi.fn()
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      getManifest: browserMocks.getManifest
    },
    storage: {
      local: {
        get: browserMocks.storageGet,
        set: browserMocks.storageSet
      }
    },
    identity: {
      getAuthToken: browserMocks.getAuthToken,
      removeCachedAuthToken: browserMocks.removeCachedAuthToken
    }
  }
}));

import { getChromeAccessToken } from "./chrome";

beforeEach(() => {
  vi.clearAllMocks();
  browserMocks.getManifest.mockReturnValue({
    oauth2: { client_id: "configured.apps.googleusercontent.com" }
  });
  browserMocks.storageSet.mockResolvedValue(undefined);
  browserMocks.removeCachedAuthToken.mockResolvedValue(undefined);
});

describe("getChromeAccessToken", () => {
  it("clears a legacy cached token without prompting during startup", async () => {
    browserMocks.storageGet.mockResolvedValue({});
    browserMocks.getAuthToken.mockResolvedValue({ token: "readonly-token" });

    await expect(getChromeAccessToken(false)).rejects.toThrow(
      "authorization must be updated"
    );

    expect(browserMocks.getAuthToken).toHaveBeenCalledWith({
      interactive: false
    });
    expect(browserMocks.removeCachedAuthToken).toHaveBeenCalledWith({
      token: "readonly-token"
    });
    expect(browserMocks.storageSet).not.toHaveBeenCalled();
  });

  it("prompts once and records the upgraded modify scope", async () => {
    browserMocks.storageGet.mockResolvedValue({});
    browserMocks.getAuthToken
      .mockResolvedValueOnce({ token: "readonly-token" })
      .mockResolvedValueOnce({ token: "modify-token" });

    await expect(getChromeAccessToken(true)).resolves.toBe("modify-token");

    expect(browserMocks.getAuthToken).toHaveBeenNthCalledWith(1, {
      interactive: false
    });
    expect(browserMocks.getAuthToken).toHaveBeenNthCalledWith(2, {
      interactive: true
    });
    expect(browserMocks.storageSet).toHaveBeenCalledWith({
      gmailOAuthScopeVersion: 2
    });
  });

  it("reuses tokens normally after the scope upgrade", async () => {
    browserMocks.storageGet.mockResolvedValue({
      gmailOAuthScopeVersion: 2
    });
    browserMocks.getAuthToken.mockResolvedValue({ token: "modify-token" });

    await expect(getChromeAccessToken(false)).resolves.toBe("modify-token");

    expect(browserMocks.getAuthToken).toHaveBeenCalledOnce();
    expect(browserMocks.removeCachedAuthToken).not.toHaveBeenCalled();
  });
});
