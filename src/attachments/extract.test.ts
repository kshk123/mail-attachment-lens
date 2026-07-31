import { describe, expect, it } from "vitest";
import type { GmailMessage } from "../domain/types";
import {
  extractAttachments,
  matchesAttachmentCategories,
  sortAttachments
} from "./extract";

const nestedMessage: GmailMessage = {
  id: "message-1",
  threadId: "thread-1",
  internalDate: "1767225600000",
  payload: {
    mimeType: "multipart/mixed",
    headers: [
      { name: "From", value: "Alice <alice@example.com>" },
      { name: "Subject", value: "Quarterly paperwork" }
    ],
    parts: [
      {
        partId: "0",
        mimeType: "multipart/alternative",
        parts: [
          {
            partId: "0.1",
            mimeType: "text/plain",
            body: { size: 25, data: "SGVsbG8" }
          }
        ]
      },
      {
        partId: "1",
        mimeType: "application/pdf",
        filename: "report.PDF",
        headers: [
          {
            name: "Content-Disposition",
            value: 'attachment; filename="report.PDF"'
          }
        ],
        body: {
          attachmentId: "attachment-1",
          size: 2048
        }
      },
      {
        partId: "2",
        mimeType: "image/png",
        filename: "signature.png",
        headers: [
          {
            name: "Content-Disposition",
            value: 'inline; filename="signature.png"'
          }
        ],
        body: {
          attachmentId: "attachment-2",
          size: 300
        }
      }
    ]
  }
};

describe("matchesAttachmentCategories", () => {
  it("uses filename extensions when MIME metadata is generic", () => {
    expect(
      matchesAttachmentCategories(
        "budget.xlsx",
        "application/octet-stream",
        ["spreadsheets"]
      )
    ).toBe(true);
  });

  it("uses MIME type when a filename has no useful extension", () => {
    expect(
      matchesAttachmentCategories("scan", "application/pdf", ["pdf"])
    ).toBe(true);
  });
});

describe("extractAttachments", () => {
  it("recursively finds matching attachments", () => {
    const attachments = extractAttachments(nestedMessage, ["pdf"], false);

    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      filename: "report.PDF",
      sender: "Alice <alice@example.com>",
      subject: "Quarterly paperwork",
      attachmentId: "attachment-1",
      size: 2048
    });
  });

  it("excludes inline attachments unless requested", () => {
    expect(extractAttachments(nestedMessage, ["images"], false)).toHaveLength(0);
    expect(extractAttachments(nestedMessage, ["images"], true)).toHaveLength(1);
  });
});

describe("sortAttachments", () => {
  const attachments = extractAttachments(nestedMessage, ["all"], true);

  it("sorts without mutating the source array", () => {
    const originalOrder = attachments.map(({ key }) => key);
    const sorted = sortAttachments(attachments, "filename-asc");

    expect(sorted.map(({ filename }) => filename)).toEqual([
      "report.PDF",
      "signature.png"
    ]);
    expect(attachments.map(({ key }) => key)).toEqual(originalOrder);
  });
});
