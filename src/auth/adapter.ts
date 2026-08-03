export interface OAuthConfigurationHelp {
  clientType: string;
  environmentFile: string;
  redirectUri?: string;
}

export interface GmailAuthAdapter {
  isConfigured: () => boolean;
  getAccessToken: (interactive: boolean) => Promise<string>;
  invalidateAccessToken: (token: string) => Promise<void>;
  disconnectAccessToken: (token?: string) => Promise<void>;
  getConfigurationHelp: () => OAuthConfigurationHelp;
}
