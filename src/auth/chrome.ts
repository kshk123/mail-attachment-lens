import { browser } from "wxt/browser";

const UNCONFIGURED_CLIENT_MARKER = "CONFIGURE_WXT_GOOGLE_CLIENT_ID";
const OAUTH_SCOPE_VERSION_KEY = "gmailOAuthScopeVersion";
const CURRENT_OAUTH_SCOPE_VERSION = 2;

export function isChromeOAuthConfigured(): boolean {
  const clientId = browser.runtime.getManifest().oauth2?.client_id ?? "";
  return Boolean(clientId) && !clientId.includes(UNCONFIGURED_CLIENT_MARKER);
}

export async function getChromeAccessToken(
  interactive = true
): Promise<string> {
  if (!isChromeOAuthConfigured()) {
    throw new Error(
      "Google OAuth is not configured. Add WXT_GOOGLE_CLIENT_ID to .env and rebuild the extension."
    );
  }

  const storedScopeVersion = await browser.storage.local.get(
    OAUTH_SCOPE_VERSION_KEY
  );
  const needsScopeUpgrade =
    storedScopeVersion[OAUTH_SCOPE_VERSION_KEY] !==
    CURRENT_OAUTH_SCOPE_VERSION;

  if (needsScopeUpgrade) {
    try {
      const cachedResult = await browser.identity.getAuthToken({
        interactive: false
      });
      if (cachedResult.token) {
        await forgetChromeAccessToken(cachedResult.token);
      }
    } catch {
      // There may be no cached token on a first install.
    }

    if (!interactive) {
      throw new Error(
        "Google authorization must be updated before Gmail can be modified."
      );
    }
  }

  const result = await browser.identity.getAuthToken({ interactive });
  const token = result.token;

  if (!token) {
    throw new Error("Google did not return an access token.");
  }

  if (needsScopeUpgrade) {
    await browser.storage.local.set({
      [OAUTH_SCOPE_VERSION_KEY]: CURRENT_OAUTH_SCOPE_VERSION
    });
  }

  return token;
}

export async function forgetChromeAccessToken(token: string): Promise<void> {
  await browser.identity.removeCachedAuthToken({ token });
}
