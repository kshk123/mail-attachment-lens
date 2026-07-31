import { describe, expect, it } from "vitest";
import {
  LARGE_ATTACHMENT_WARNING_BYTES,
  requiresLargeAttachmentWarning,
  sanitizeDownloadFilename
} from "./download";

describe("requiresLargeAttachmentWarning", () => {
  it("warns at and above the 10 MB threshold", () => {
    expect(
      requiresLargeAttachmentWarning(LARGE_ATTACHMENT_WARNING_BYTES - 1)
    ).toBe(false);
    expect(
      requiresLargeAttachmentWarning(LARGE_ATTACHMENT_WARNING_BYTES)
    ).toBe(true);
    expect(
      requiresLargeAttachmentWarning(LARGE_ATTACHMENT_WARNING_BYTES * 2)
    ).toBe(true);
  });
});

describe("sanitizeDownloadFilename", () => {
  it("removes path separators and filesystem-invalid characters", () => {
    expect(
      sanitizeDownloadFilename('../2026\\invoice:*?"<>|.pdf')
    ).toBe("_2026_invoice_.pdf");
  });

  it("removes control and bidirectional formatting characters", () => {
    expect(
      sanitizeDownloadFilename("report\n\u202eexe.pdf")
    ).toBe("report_exe.pdf");
  });

  it("avoids empty and Windows-reserved filenames", () => {
    expect(sanitizeDownloadFilename("...   ")).toBe("attachment");
    expect(sanitizeDownloadFilename("CON.txt")).toBe("_CON.txt");
  });

  it("limits long names while preserving a normal extension", () => {
    const sanitized = sanitizeDownloadFilename(
      `${"quarterly-report-".repeat(20)}.pdf`
    );

    expect(Array.from(sanitized)).toHaveLength(180);
    expect(sanitized.endsWith(".pdf")).toBe(true);
  });

  it("preserves ordinary Unicode filenames", () => {
    expect(sanitizeDownloadFilename("Résumé 2026.pdf")).toBe(
      "Résumé 2026.pdf"
    );
  });
});
