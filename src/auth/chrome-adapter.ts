import type { GmailAuthAdapter } from "./adapter";
import {
  forgetChromeAccessToken,
  getChromeAccessToken,
  isChromeOAuthConfigured
} from "./chrome";

export const chromeAuthAdapter: GmailAuthAdapter = {
  isConfigured: isChromeOAuthConfigured,
  getAccessToken: getChromeAccessToken,
  invalidateAccessToken: forgetChromeAccessToken,
  disconnectAccessToken: async (token) => {
    if (token) {
      await forgetChromeAccessToken(token);
    }
  },
  getConfigurationHelp: () => ({
    clientType: "Chrome Extension",
    environmentFile: ".env"
  })
};
