import { browser } from "wxt/browser";

const DASHBOARD_TAB_STORAGE_KEY = "dashboardTabId";

export default defineBackground(() => {
  browser.browserAction.onClicked.addListener(async () => {
    const dashboardUrl = browser.runtime.getURL("/dashboard.html");
    const storedState = await browser.storage.session.get(
      DASHBOARD_TAB_STORAGE_KEY
    );
    const dashboardTabId = storedState[DASHBOARD_TAB_STORAGE_KEY];

    if (typeof dashboardTabId === "number") {
      try {
        const existingTab = await browser.tabs.get(dashboardTabId);
        await browser.tabs.update(dashboardTabId, { active: true });
        if (existingTab.windowId !== undefined) {
          await browser.windows.update(existingTab.windowId, { focused: true });
        }
        return;
      } catch {
        await browser.storage.session.remove(DASHBOARD_TAB_STORAGE_KEY);
      }
    }

    const newTab = await browser.tabs.create({ url: dashboardUrl });
    if (newTab.id !== undefined) {
      await browser.storage.session.set({
        [DASHBOARD_TAB_STORAGE_KEY]: newTab.id
      });
    }
  });

  browser.tabs.onRemoved.addListener(async (tabId) => {
    const storedState = await browser.storage.session.get(
      DASHBOARD_TAB_STORAGE_KEY
    );
    if (storedState[DASHBOARD_TAB_STORAGE_KEY] === tabId) {
      await browser.storage.session.remove(DASHBOARD_TAB_STORAGE_KEY);
    }
  });
});
