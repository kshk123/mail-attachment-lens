import type {
  AttachmentCategory,
  AttachmentResult,
  GmailHeader,
  GmailMessage,
  GmailMessagePart,
  SortOrder
} from "../domain/types";

const CATEGORY_EXTENSIONS: Record<
  Exclude<AttachmentCategory, "all">,
  ReadonlySet<string>
> = {
  pdf: new Set(["pdf"]),
  images: new Set([
    "avif",
    "bmp",
    "gif",
    "heic",
    "heif",
    "jpeg",
    "jpg",
    "png",
    "svg",
    "tif",
    "tiff",
    "webp"
  ]),
  documents: new Set(["doc", "docx", "odt", "pages", "rtf", "txt"]),
  spreadsheets: new Set(["csv", "numbers", "ods", "xls", "xlsm", "xlsx"]),
  presentations: new Set(["key", "odp", "ppt", "pptx"]),
  archives: new Set(["7z", "bz2", "gz", "rar", "tar", "tgz", "zip"])
};

const CATEGORY_MIME_PREFIXES: Record<
  Exclude<AttachmentCategory, "all">,
  readonly string[]
> = {
  pdf: ["application/pdf"],
  images: ["image/"],
  documents: [
    "application/msword",
    "application/rtf",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.openxmlformats-officedocument.wordprocessingml",
    "text/plain"
  ],
  spreadsheets: [
    "application/vnd.ms-excel",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.openxmlformats-officedocument.spreadsheetml",
    "text/csv"
  ],
  presentations: [
    "application/vnd.ms-powerpoint",
    "application/vnd.oasis.opendocument.presentation",
    "application/vnd.openxmlformats-officedocument.presentationml"
  ],
  archives: [
    "application/gzip",
    "application/vnd.rar",
    "application/x-7z-compressed",
    "application/x-bzip2",
    "application/x-rar-compressed",
    "application/x-tar",
    "application/zip"
  ]
};

function headerValue(
  headers: GmailHeader[] | undefined,
  headerName: string
): string {
  return (
    headers?.find(
      ({ name }) => name.toLocaleLowerCase() === headerName.toLocaleLowerCase()
    )?.value ?? ""
  );
}

function filenameExtension(filename: string): string {
  const finalDot = filename.lastIndexOf(".");
  return finalDot >= 0 ? filename.slice(finalDot + 1).toLocaleLowerCase() : "";
}

export function matchesAttachmentCategories(
  filename: string,
  mimeType: string,
  categories: readonly AttachmentCategory[]
): boolean {
  if (categories.length === 0 || categories.includes("all")) {
    return true;
  }

  const extension = filenameExtension(filename);
  const normalizedMimeType = mimeType.toLocaleLowerCase();

  return categories.some((category) => {
    if (category === "all") {
      return true;
    }

    return (
      CATEGORY_EXTENSIONS[category].has(extension) ||
      CATEGORY_MIME_PREFIXES[category].some((prefix) =>
        normalizedMimeType.startsWith(prefix)
      )
    );
  });
}

export function extractAttachments(
  message: GmailMessage,
  categories: readonly AttachmentCategory[],
  includeInline: boolean
): AttachmentResult[] {
  const root = message.payload;
  if (!root) {
    return [];
  }

  const sender = headerValue(root.headers, "From") || "Unknown sender";
  const subject = headerValue(root.headers, "Subject") || "(No subject)";
  const headerDate = Date.parse(headerValue(root.headers, "Date"));
  const internalDate = Number(message.internalDate);
  const messageDate = Number.isFinite(internalDate)
    ? internalDate
    : Number.isFinite(headerDate)
      ? headerDate
      : 0;
  const results: AttachmentResult[] = [];

  const visit = (part: GmailMessagePart): void => {
    const filename = part.filename?.trim() ?? "";
    const mimeType = part.mimeType?.trim() || "application/octet-stream";
    const disposition = headerValue(part.headers, "Content-Disposition");
    const isInline = /^inline(?:;|$)/i.test(disposition);
    const hasDownloadableBody = Boolean(
      part.body?.attachmentId || part.body?.data
    );

    if (
      filename &&
      hasDownloadableBody &&
      (includeInline || !isInline) &&
      matchesAttachmentCategories(filename, mimeType, categories)
    ) {
      const partId =
        part.partId || part.body?.attachmentId || `${results.length}`;
      results.push({
        key: `${message.id}:${partId}`,
        messageId: message.id,
        threadId: message.threadId,
        partId,
        attachmentId: part.body?.attachmentId,
        embeddedData: part.body?.data,
        filename,
        mimeType,
        size: part.body?.size ?? 0,
        sender,
        subject,
        messageDate,
        isInline
      });
    }

    for (const child of part.parts ?? []) {
      visit(child);
    }
  };

  visit(root);
  return results;
}

const textCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base"
});

export function sortAttachments(
  attachments: readonly AttachmentResult[],
  sortOrder: SortOrder
): AttachmentResult[] {
  return [...attachments].sort((left, right) => {
    switch (sortOrder) {
      case "date-asc":
        return left.messageDate - right.messageDate;
      case "date-desc":
        return right.messageDate - left.messageDate;
      case "filename-asc":
        return textCollator.compare(left.filename, right.filename);
      case "filename-desc":
        return textCollator.compare(right.filename, left.filename);
      case "size-asc":
        return left.size - right.size;
      case "size-desc":
        return right.size - left.size;
      case "sender-asc":
        return textCollator.compare(left.sender, right.sender);
      case "subject-asc":
        return textCollator.compare(left.subject, right.subject);
    }
  });
}
