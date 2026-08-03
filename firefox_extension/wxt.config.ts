import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Mail Attachment Lens",
    description:
      "Turn email attachments into a sortable file list. Filter by type, sender, or date. Download files and clean up source emails.",
    version: "0.1.2",
    permissions: ["identity", "storage"],
    host_permissions: ["https://gmail.googleapis.com/*"],
    action: {
      default_title: "Open Mail Attachment Lens",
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
    },
    browser_specific_settings: {
      gecko: {
        id: "mail-attachment-lens@kshk123.github.io",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: [
            "personallyIdentifyingInfo",
            "personalCommunications"
          ]
        }
      },
      gecko_android: {
        strict_min_version: "142.0"
      }
    }
  }
});
