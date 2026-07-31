export const LARGE_ATTACHMENT_WARNING_BYTES = 10 * 1024 * 1024;
const MAX_DOWNLOAD_FILENAME_LENGTH = 180;
const INVALID_FILENAME_CHARACTERS =
  /[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]+/g;
const WINDOWS_RESERVED_NAME =
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function requiresLargeAttachmentWarning(size: number): boolean {
  return size >= LARGE_ATTACHMENT_WARNING_BYTES;
}

export function sanitizeDownloadFilename(filename: string): string {
  let sanitized = filename
    .normalize("NFC")
    .replace(INVALID_FILENAME_CHARACTERS, "_")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");

  if (!sanitized) {
    return "attachment";
  }

  const firstNameSegment = sanitized.split(".")[0] ?? "";
  if (WINDOWS_RESERVED_NAME.test(firstNameSegment)) {
    sanitized = `_${sanitized}`;
  }

  const characters = Array.from(sanitized);
  if (characters.length <= MAX_DOWNLOAD_FILENAME_LENGTH) {
    return sanitized;
  }

  const extensionStart = sanitized.lastIndexOf(".");
  const extension =
    extensionStart > 0 && sanitized.length - extensionStart <= 20
      ? sanitized.slice(extensionStart)
      : "";
  const extensionCharacters = Array.from(extension);
  const basenameLength =
    MAX_DOWNLOAD_FILENAME_LENGTH - extensionCharacters.length;
  const basename = characters
    .slice(0, basenameLength)
    .join("")
    .replace(/[.\s]+$/g, "");

  return `${basename || "attachment"}${extension}`;
}
