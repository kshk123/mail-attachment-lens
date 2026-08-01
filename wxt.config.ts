import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: () => ({
    name: "Mail Attachment Lens",
    description:
      "Turn email attachments into a sortable file list. Filter by type, sender, or date. Download files and clean up source emails.",
    version: "0.1.1",
    minimum_chrome_version: "105",
    permissions: ["identity", "storage"],
    host_permissions: ["https://gmail.googleapis.com/*"],
    oauth2: {
      client_id:
        import.meta.env.WXT_GOOGLE_CLIENT_ID ??
        "CONFIGURE_WXT_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
      scopes: ["https://www.googleapis.com/auth/gmail.modify"]
    },
    action: {
      default_title: "Search Gmail attachments",
      default_icon: {
        "16": "icons/icon-16.png",
        "32": "icons/icon-32.png",
        "48": "icons/icon-48.png",
        "128": "icons/icon-128.png"
      }
    },
    icons: {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    }
  })
});
