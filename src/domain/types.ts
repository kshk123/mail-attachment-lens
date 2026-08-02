export const ATTACHMENT_CATEGORIES = [
  "all",
  "pdf",
  "images",
  "documents",
  "spreadsheets",
  "presentations",
  "archives"
] as const;

export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];

export type SortOrder =
  | "date-desc"
  | "date-asc"
  | "filename-asc"
  | "filename-desc"
  | "size-desc"
  | "size-asc"
  | "sender-asc"
  | "subject-asc";

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessagePartBody {
  attachmentId?: string;
  size?: number;
  data?: string;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: GmailMessagePartBody;
  parts?: GmailMessagePart[];
}

export interface GmailMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: GmailMessagePart;
}

export interface GmailMessageReference {
  id: string;
  threadId: string;
}

export interface GmailMessageListResponse {
  messages?: GmailMessageReference[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export interface GmailAttachmentBody {
  attachmentId?: string;
  size?: number;
  data?: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type: "system" | "user";
}

export interface GmailLabelListResponse {
  labels?: GmailLabel[];
}

export interface GmailProfile {
  emailAddress: string;
}

export interface GmailMessageSummary {
  messageId: string;
  sender: string;
  subject: string;
  messageDate: number;
}

export interface AttachmentResult {
  key: string;
  messageId: string;
  threadId: string;
  partId: string;
  attachmentId?: string;
  embeddedData?: string;
  filename: string;
  mimeType: string;
  size: number;
  sender: string;
  subject: string;
  messageDate: number;
  isInline: boolean;
}

export interface AttachmentSearchOptions {
  query: string;
  categories: AttachmentCategory[];
  includeInline: boolean;
  includeSpamTrash?: boolean;
  messageLimit?: number;
}

export interface SearchProgress {
  estimatedMessages: number;
  listedMessages: number;
  inspectedMessages: number;
  attachmentsFound: number;
}
