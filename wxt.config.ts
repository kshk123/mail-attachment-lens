import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: () => ({
    name: "Mail Attachment Lens",
    description:
      "Turn email attachments into a sortable file list. Filter by type, sender, or date. Download files and clean up source emails.",
    version: "0.1.2",
    key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0N4tpXMFDVnS+YDtR3CZe29FfSpqvLSWD5it+L9JyWSqSOFTvYCZMiwnIafXHgTynoCgnMogVaVKCl31b7L9QLgjp1gcRXUPE3EIGYU9GQM3db1Mz7izHHT+QfYYVQPEMZwl0csTqZUqjm308YYYmoKFwkuB1ZQ8j5d63unfAUFlwwZFCmbZL0AUq6kx0sf84wETNWMsS6VyDR09OZKMDi5l2m/sfHQnQHEXkPVp0FmPjzFvEj/7Tzv0+MUawM8fsojnZTmNRkfIt4Onnsgmv3X7pifOQ1qGfb59MXxsf83IyPIkRlqfQ87tCecZ8pvHl0iTsU77M12GG/4vnsOjLwIDAQAB",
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
    }
  })
});
