import { describe, expect, it } from "vitest";
import { gmailThreadUrl } from "./links";

describe("gmailThreadUrl", () => {
  it("selects the authenticated Gmail account with authuser", () => {
    expect(gmailThreadUrl("thread/123", "person@example.com")).toBe(
      "https://mail.google.com/mail/?authuser=person%40example.com#all/thread%2F123"
    );
  });

  it("uses the current Gmail account when no address is available", () => {
    expect(gmailThreadUrl("thread-123", "")).toBe(
      "https://mail.google.com/mail/#all/thread-123"
    );
  });
});
