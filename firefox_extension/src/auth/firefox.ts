import { browser } from "wxt/browser";
import type { GmailAuthAdapter } from "../../../src/auth/adapter";

const UNCONFIGURED_CLIENT_MARKER = "000000000000-example";
const GOOGLE_OAUTH_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const DISCONNECTED_STORAGE_KEY = "firefoxGmailDisconnected";
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

interface CachedToken {
  token: string;
  expiresAt: number;
}

let cachedToken: CachedToken | undefined;
let authGeneration = 0;

function configuredClientId(): string {
  return import.meta.env.WXT_FIREFOX_GOOGLE_CLIENT_ID ?? "";
}

export function isFirefoxOAuthConfigured(): boolean {
  const clientId = configuredClientId();
  return Boolean(clientId) && !clientId.includes(UNCONFIGURED_CLIENT_MARKER);
}

export function getFirefoxOAuthRedirectUrl(): string {
  return browser.identity.getRedirectURL();
}

function randomState(): string {
  return crypto.randomUUID();
}

function parseOAuthResult(
  redirectedTo: string,
  expectedState: string
): CachedToken {
  const parsed = new URL(redirectedTo);
  const values = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const returnedState = values.get("state");
  if (!returnedState || returnedState !== expectedState) {
    throw new Error("Google authorization returned an invalid state.");
  }

  const oauthError = values.get("error");
  if (oauthError) {
    throw new Error(
      oauthError === "access_denied"
        ? "Google authorization was cancelled."
        : `Google authorization failed: ${oauthError}`
    );
  }

  const token = values.get("access_token");
  if (!token) {
    throw new Error("Google did not return an access token.");
  }

  const expiresInSeconds = Number(values.get("expires_in") ?? "3600");
  const safeExpiresInSeconds = Number.isFinite(expiresInSeconds)
    ? Math.max(0, expiresInSeconds)
    : 3600;

  return {
    token,
    expiresAt: Date.now() + safeExpiresInSeconds * 1000
  };
}

export async function getFirefoxAccessToken(
  interactive = true
): Promise<string> {
  if (!isFirefoxOAuthConfigured()) {
    throw new Error(
      "Google OAuth is not configured. Add WXT_FIREFOX_GOOGLE_CLIENT_ID to firefox_extension/.env and rebuild the extension."
    );
  }

  const storedState = await browser.storage.local.get(
    DISCONNECTED_STORAGE_KEY
  );
  const wasDisconnected = storedState[DISCONNECTED_STORAGE_KEY] === true;
  if (!interactive && wasDisconnected) {
    throw new Error("Gmail is disconnected.");
  }

  if (
    !wasDisconnected &&
    cachedToken &&
    cachedToken.expiresAt - TOKEN_EXPIRY_MARGIN_MS > Date.now()
  ) {
    return cachedToken.token;
  }

  const requestGeneration = authGeneration;
  const state = randomState();
  const redirectUri = getFirefoxOAuthRedirectUrl();
  const parameters = new URLSearchParams({
    client_id: configuredClientId(),
    redirect_uri: redirectUri,
    response_type: "token",
    scope: GOOGLE_OAUTH_SCOPE,
    state,
    include_granted_scopes: "true",
    prompt: interactive ? "select_account" : "none"
  });
  const redirectedTo = await browser.identity.launchWebAuthFlow({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${parameters.toString()}`,
    interactive
  });
  if (!redirectedTo) {
    throw new Error("Google authorization did not complete.");
  }

  const nextToken = parseOAuthResult(redirectedTo, state);
  if (requestGeneration !== authGeneration) {
    throw new Error("Gmail is disconnected.");
  }

  const latestStoredState = await browser.storage.local.get(
    DISCONNECTED_STORAGE_KEY
  );
  const isNowDisconnected =
    latestStoredState[DISCONNECTED_STORAGE_KEY] === true;
  if (isNowDisconnected && (!interactive || !wasDisconnected)) {
    throw new Error("Gmail is disconnected.");
  }

  if (interactive) {
    await browser.storage.local.remove(DISCONNECTED_STORAGE_KEY);
    if (requestGeneration !== authGeneration) {
      throw new Error("Gmail is disconnected.");
    }
  }

  cachedToken = nextToken;
  return nextToken.token;
}

export async function invalidateFirefoxAccessToken(
  token: string
): Promise<void> {
  if (cachedToken?.token === token) {
    cachedToken = undefined;
  }
}

export async function disconnectFirefoxAccessToken(
  _token?: string
): Promise<void> {
  authGeneration += 1;
  cachedToken = undefined;
  await browser.storage.local.set({
    [DISCONNECTED_STORAGE_KEY]: true
  });
}

export const firefoxAuthAdapter: GmailAuthAdapter = {
  isConfigured: isFirefoxOAuthConfigured,
  getAccessToken: getFirefoxAccessToken,
  invalidateAccessToken: invalidateFirefoxAccessToken,
  disconnectAccessToken: disconnectFirefoxAccessToken,
  getConfigurationHelp: () => ({
    clientType: "Firefox Web application",
    environmentFile: "firefox_extension/.env",
    redirectUri: getFirefoxOAuthRedirectUrl()
  })
};
