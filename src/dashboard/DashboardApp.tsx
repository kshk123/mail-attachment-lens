import { useEffect, useMemo, useRef, useState } from "react";
import { browser } from "wxt/browser";
import {
  sortAttachments
} from "../attachments/extract";
import { requiresLargeAttachmentWarning } from "../attachments/download";
import type { GmailAuthAdapter } from "../auth/adapter";
import type {
  AttachmentCategory,
  AttachmentResult,
  AttachmentSearchOptions,
  GmailLabel,
  GmailMessageSummary,
  SearchProgress,
  SortOrder
} from "../domain/types";
import {
  adjustGmailSearchAttachmentCount,
  createGmailSearchState,
  downloadAttachment,
  getGmailMessageSummaries,
  getGmailProfile,
  GmailAuthorizationError,
  GmailRateLimitError,
  GmailRequestError,
  listGmailLabels,
  setGmailMessagesTrashed,
  type GmailAuthSession,
  type GmailSearchState,
  searchGmailAttachments
} from "../gmail/client";
import { calculateSearchProgress } from "../gmail/progress";
import {
  buildGmailLabelQuery,
  buildStructuredGmailQuery,
  type DateRangeFilter
} from "../gmail/query";
import { gmailThreadUrl } from "../gmail/links";
import { reconcileSelectedLocationIds } from "../gmail/labels";
import {
  parseStoredUndoHistory,
  pruneUndoHistory
} from "../trash/history";

const CATEGORY_OPTIONS: Array<{
  value: AttachmentCategory;
  label: string;
}> = [
  { value: "all", label: "All files" },
  { value: "pdf", label: "PDFs" },
  { value: "images", label: "Images" },
  { value: "documents", label: "Word & text files" },
  { value: "spreadsheets", label: "Spreadsheets" },
  { value: "presentations", label: "Presentations" },
  { value: "archives", label: "Archives" }
];

interface MailLocationOption {
  id: string;
  label: string;
  query: string;
  includeSpamTrash?: boolean;
}

const SYSTEM_LOCATION_OPTIONS: MailLocationOption[] = [
  { id: "system:INBOX", label: "Inbox", query: "in:inbox" },
  { id: "system:SENT", label: "Sent", query: "in:sent" },
  { id: "system:DRAFT", label: "Drafts", query: "in:drafts" },
  { id: "system:STARRED", label: "Starred", query: "is:starred" },
  { id: "system:IMPORTANT", label: "Important", query: "is:important" },
  {
    id: "system:SPAM",
    label: "Spam",
    query: "in:spam",
    includeSpamTrash: true
  },
  {
    id: "system:TRASH",
    label: "Trash",
    query: "in:trash",
    includeSpamTrash: true
  },
  { id: "system:CATEGORY_PERSONAL", label: "Primary", query: "category:primary" },
  { id: "system:CATEGORY_SOCIAL", label: "Social", query: "category:social" },
  {
    id: "system:CATEGORY_PROMOTIONS",
    label: "Promotions",
    query: "category:promotions"
  },
  { id: "system:CATEGORY_UPDATES", label: "Updates", query: "category:updates" },
  { id: "system:CATEGORY_FORUMS", label: "Forums", query: "category:forums" }
];

const EMPTY_PROGRESS: SearchProgress = {
  estimatedMessages: 0,
  listedMessages: 0,
  inspectedMessages: 0,
  attachmentsFound: 0
};

const COLLAPSED_ATTACHMENT_COUNT = 2;
const ATTACHMENT_COLLAPSE_THRESHOLD = 3;
const UNDO_TRASH_STORAGE_KEY = "undoTrashBatch";
const RESTORABLE_SYSTEM_LABEL_IDS = new Set([
  "INBOX",
  "SPAM",
  "UNREAD",
  "STARRED",
  "IMPORTANT",
  "CATEGORY_PERSONAL",
  "CATEGORY_SOCIAL",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS"
]);

interface UndoTrashBatch {
  messageIds: string[];
  attachments: AttachmentResult[];
  createdAt: number;
  labelIdsByMessageId: Record<string, string[]>;
  sourceSearchState?: GmailSearchState;
}

interface MessageAttachmentGroup {
  messageId: string;
  threadId: string;
  sender: string;
  subject: string;
  messageDate: number;
  attachments: AttachmentResult[];
}

interface TrashHistoryEmail {
  messageId: string;
  subject: string;
  sender: string;
  trashedAt: number;
  hasDetails: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return "Unknown";
  }

  const units = ["B", "KB", "MB", "GB"];
  const unitIndex = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / 1024 ** unitIndex;
  return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${
    units[unitIndex]
  }`;
}

function formatDate(timestamp: number): string {
  if (!timestamp) {
    return "Unknown date";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(timestamp);
}

function formatDateOnly(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium"
  }).format(new Date(`${value}T00:00:00`));
}

function formatCustomDateRange(startDate: string, endDate: string): string {
  return `${formatDateOnly(startDate)} – ${formatDateOnly(endDate)}`;
}

async function persistUndoTrashHistory(
  history: readonly UndoTrashBatch[]
): Promise<void> {
  const prunedHistory = pruneUndoHistory(history);
  if (prunedHistory.length === 0) {
    await browser.storage.local.remove(UNDO_TRASH_STORAGE_KEY);
    return;
  }

  await browser.storage.local.set({
    [UNDO_TRASH_STORAGE_KEY]: prunedHistory.map((batch) => ({
      messageIds: batch.messageIds,
      createdAt: batch.createdAt,
      labelIdsByMessageId: Object.fromEntries(
        batch.messageIds.map((messageId) => [
          messageId,
          batch.labelIdsByMessageId[messageId] ?? []
        ])
      )
    }))
  });
}

function buildTrashHistoryEmails(
  history: readonly UndoTrashBatch[]
): TrashHistoryEmail[] {
  const seenMessageIds = new Set<string>();
  const emails: TrashHistoryEmail[] = [];

  for (const batch of [...history].reverse()) {
    for (const messageId of batch.messageIds) {
      if (seenMessageIds.has(messageId)) {
        continue;
      }
      seenMessageIds.add(messageId);
      const attachment = batch.attachments.find(
        (item) => item.messageId === messageId
      );
      emails.push({
        messageId,
        subject: attachment?.subject ?? "Email in Gmail Trash",
        sender: attachment?.sender ?? "Loading details…",
        trashedAt: batch.createdAt,
        hasDetails: Boolean(attachment)
      });
    }
  }

  return emails;
}

interface DashboardAppProps {
  auth: GmailAuthAdapter;
}

export default function DashboardApp({ auth }: DashboardAppProps) {
  const [authStatus, setAuthStatus] = useState<
    "checking" | "disconnected" | "connecting" | "connected"
  >("checking");
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
  const [gmailLabels, setGmailLabels] = useState<GmailLabel[]>([]);
  const [accountEmail, setAccountEmail] = useState("");
  const [isLoadingLocations, setIsLoadingLocations] = useState(true);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [locationFilter, setLocationFilter] = useState("");
  const [dateRange, setDateRange] = useState<DateRangeFilter>("any");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [isDateDialogOpen, setIsDateDialogOpen] = useState(false);
  const [draftStartDate, setDraftStartDate] = useState("");
  const [draftEndDate, setDraftEndDate] = useState("");
  const [sender, setSender] = useState("");
  const [subject, setSubject] = useState("");
  const [categories, setCategories] = useState<AttachmentCategory[]>(["all"]);
  const [sortOrder, setSortOrder] = useState<SortOrder>("date-desc");
  const [messageLimit, setMessageLimit] = useState("500");
  const [includeInline, setIncludeInline] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentResult[]>([]);
  const [progress, setProgress] = useState<SearchProgress>(EMPTY_PROGRESS);
  const [isSearching, setIsSearching] = useState(false);
  const [canResumeSearch, setCanResumeSearch] = useState(false);
  const [isLargeSearchDialogOpen, setIsLargeSearchDialogOpen] = useState(false);
  const [activeMessageLimit, setActiveMessageLimit] =
    useState<number | undefined>(500);
  const [hasCompletedSearch, setHasCompletedSearch] = useState(false);
  const [error, setError] = useState("");
  const [downloadKey, setDownloadKey] = useState("");
  const [largeDownloadAttachment, setLargeDownloadAttachment] =
    useState<AttachmentResult | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [expandedMessageIds, setExpandedMessageIds] = useState<string[]>([]);
  const [isTrashDialogOpen, setIsTrashDialogOpen] = useState(false);
  const [trashDialogMessageIds, setTrashDialogMessageIds] = useState<string[]>(
    []
  );
  const [isMovingToTrash, setIsMovingToTrash] = useState(false);
  const [undoTrashHistory, setUndoTrashHistory] = useState<UndoTrashBatch[]>(
    []
  );
  const [isUndoingTrash, setIsUndoingTrash] = useState(false);
  const [undoResultNotice, setUndoResultNotice] = useState("");
  const [isUndoDialogOpen, setIsUndoDialogOpen] = useState(false);
  const [trashHistoryEmails, setTrashHistoryEmails] = useState<
    TrashHistoryEmail[]
  >([]);
  const [selectedRestoreMessageIds, setSelectedRestoreMessageIds] = useState<
    string[]
  >([]);
  const [isLoadingTrashHistory, setIsLoadingTrashHistory] = useState(false);
  const [trashHistoryError, setTrashHistoryError] = useState("");
  const accessTokenRef = useRef<string | undefined>(undefined);
  const searchControllerRef = useRef<AbortController | undefined>(undefined);
  const searchStateRef = useRef<GmailSearchState | undefined>(undefined);
  const searchOptionsRef = useRef<AttachmentSearchOptions | undefined>(
    undefined
  );
  const locationPickerRef = useRef<HTMLDetailsElement | null>(null);
  const lastSelectedMessageIndexRef = useRef<number | null>(null);
  const undoTrashBatch = undoTrashHistory.at(-1) ?? null;
  const undoableEmailCount = new Set(
    undoTrashHistory.flatMap(({ messageIds }) => messageIds)
  ).size;

  const sortedAttachments = useMemo(
    () => sortAttachments(attachments, sortOrder),
    [attachments, sortOrder]
  );
  const groupedAttachments = useMemo(() => {
    const groups = new Map<string, MessageAttachmentGroup>();

    for (const attachment of sortedAttachments) {
      const existingGroup = groups.get(attachment.messageId);
      if (existingGroup) {
        existingGroup.attachments.push(attachment);
        continue;
      }

      groups.set(attachment.messageId, {
        messageId: attachment.messageId,
        threadId: attachment.threadId,
        sender: attachment.sender,
        subject: attachment.subject,
        messageDate: attachment.messageDate,
        attachments: [attachment]
      });
    }

    return [...groups.values()];
  }, [sortedAttachments]);
  const resultMessageIds = useMemo(
    () => groupedAttachments.map(({ messageId }) => messageId),
    [groupedAttachments]
  );
  const selectedMessageIdSet = useMemo(
    () => new Set(selectedMessageIds),
    [selectedMessageIds]
  );
  const allResultMessagesSelected =
    resultMessageIds.length > 0 &&
    resultMessageIds.every((messageId) =>
      selectedMessageIdSet.has(messageId)
    );
  const selectedRestoreMessageIdSet = useMemo(
    () => new Set(selectedRestoreMessageIds),
    [selectedRestoreMessageIds]
  );
  const allTrashHistoryEmailsSelected =
    trashHistoryEmails.length > 0 &&
    trashHistoryEmails.every(({ messageId }) =>
      selectedRestoreMessageIdSet.has(messageId)
    );
  const userLocationOptions = useMemo<MailLocationOption[]>(
    () =>
      gmailLabels
        .filter(({ type }) => type === "user")
        .sort((left, right) => left.name.localeCompare(right.name))
        .map(({ id, name }) => ({
          id: `user:${id}`,
          label: name,
          query: buildGmailLabelQuery(name)
        })),
    [gmailLabels]
  );
  const allLocationOptions = useMemo(
    () => [...SYSTEM_LOCATION_OPTIONS, ...userLocationOptions],
    [userLocationOptions]
  );
  const normalizedLocationFilter = locationFilter.trim().toLocaleLowerCase();
  const visibleSystemLocations = SYSTEM_LOCATION_OPTIONS.filter(({ label }) =>
    label.toLocaleLowerCase().includes(normalizedLocationFilter)
  );
  const visibleUserLocations = userLocationOptions.filter(({ label }) =>
    label.toLocaleLowerCase().includes(normalizedLocationFilter)
  );
  const selectedLocationOptions = allLocationOptions.filter(({ id }) =>
    selectedLocationIds.includes(id)
  );
  const locationSummary =
    selectedLocationOptions.length === 0
      ? "All mail"
      : selectedLocationOptions.length === 1
        ? selectedLocationOptions[0]?.label ?? "1 location"
        : `${selectedLocationOptions[0]?.label ?? "Locations"} +${
            selectedLocationOptions.length - 1
          }`;

  useEffect(() => {
    if (
      !isDateDialogOpen &&
      !isTrashDialogOpen &&
      !isLargeSearchDialogOpen &&
      !isUndoDialogOpen &&
      !largeDownloadAttachment
    ) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setIsDateDialogOpen(false);
        setIsLargeSearchDialogOpen(false);
        setLargeDownloadAttachment(null);
        if (!isUndoingTrash) {
          setIsUndoDialogOpen(false);
          setSelectedRestoreMessageIds([]);
        }
        if (!isMovingToTrash) {
          setIsTrashDialogOpen(false);
          setTrashDialogMessageIds([]);
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    isDateDialogOpen,
    isLargeSearchDialogOpen,
    isMovingToTrash,
    isTrashDialogOpen,
    isUndoDialogOpen,
    isUndoingTrash,
    largeDownloadAttachment
  ]);

  useEffect(() => {
    const closeLocationPicker = (event: MouseEvent): void => {
      if (
        locationPickerRef.current?.open &&
        !locationPickerRef.current.contains(event.target as Node)
      ) {
        locationPickerRef.current.removeAttribute("open");
      }
    };
    const closeLocationPickerWithEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        locationPickerRef.current?.removeAttribute("open");
      }
    };

    document.addEventListener("mousedown", closeLocationPicker);
    document.addEventListener("keydown", closeLocationPickerWithEscape);
    return () => {
      document.removeEventListener("mousedown", closeLocationPicker);
      document.removeEventListener("keydown", closeLocationPickerWithEscape);
    };
  }, []);

  const createAuthSession = (token: string): GmailAuthSession => ({
    token,
    invalidateAccessToken: async (rejectedToken) => {
      await auth.invalidateAccessToken(rejectedToken);
      if (accessTokenRef.current === rejectedToken) {
        accessTokenRef.current = undefined;
      }
    },
    getAccessToken: async (interactive) => {
      const refreshedToken = await auth.getAccessToken(interactive);
      accessTokenRef.current = refreshedToken;
      return refreshedToken;
    }
  });

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const token = await auth.getAccessToken(false);
        accessTokenRef.current = token;
        setAuthStatus("connected");
        const session = createAuthSession(token);
        const [labelsResult, profileResult] = await Promise.allSettled([
          listGmailLabels(session, controller.signal),
          getGmailProfile(session, controller.signal)
        ]);
        if (!controller.signal.aborted) {
          if (labelsResult.status === "fulfilled") {
            setGmailLabels(labelsResult.value);
          }
          if (profileResult.status === "fulfilled") {
            setAccountEmail(profileResult.value.emailAddress);
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setAuthStatus("disconnected");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingLocations(false);
        }
      }
    })();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    void (async () => {
      const stored = await browser.storage.local.get(
        UNDO_TRASH_STORAGE_KEY
      );
      const candidate = stored[UNDO_TRASH_STORAGE_KEY];
      const storedHistory = parseStoredUndoHistory(candidate);
      if (storedHistory.length > 0) {
        const hydratedHistory = storedHistory.map((batch) => ({
          messageIds: batch.messageIds,
          attachments: [],
          createdAt: batch.createdAt,
          labelIdsByMessageId: batch.labelIdsByMessageId ?? {}
        }));
        setUndoTrashHistory(hydratedHistory);
        await persistUndoTrashHistory(hydratedHistory);
      } else if (candidate !== undefined) {
        await browser.storage.local.remove(UNDO_TRASH_STORAGE_KEY);
      }
    })();
  }, []);

  const toggleCategory = (category: AttachmentCategory): void => {
    if (category === "all") {
      setCategories(["all"]);
      return;
    }

    setCategories((current) => {
      const withoutAll = current.filter((item) => item !== "all");
      const next = withoutAll.includes(category)
        ? withoutAll.filter((item) => item !== category)
        : [...withoutAll, category];
      return next.length > 0 ? next : ["all"];
    });
  };

  const toggleLocation = (locationId: string): void => {
    setSelectedLocationIds((current) =>
      current.includes(locationId)
        ? current.filter((id) => id !== locationId)
        : [...current, locationId]
    );
  };

  const openDateDialog = (): void => {
    setDraftStartDate(startDate);
    setDraftEndDate(endDate);
    setIsDateDialogOpen(true);
  };

  const handleDateRangeChange = (nextRange: DateRangeFilter): void => {
    if (nextRange === "custom") {
      openDateDialog();
      return;
    }

    setDateRange(nextRange);
  };

  const applyCustomDateRange = (): void => {
    if (
      !draftStartDate ||
      !draftEndDate ||
      draftStartDate > draftEndDate
    ) {
      return;
    }

    setStartDate(draftStartDate);
    setEndDate(draftEndDate);
    setDateRange("custom");
    setIsDateDialogOpen(false);
  };

  const startSearch = async (resumeSearch = false): Promise<void> => {
    if (isSearching) {
      return;
    }

    const hasResumableState = Boolean(
      resumeSearch &&
        searchOptionsRef.current &&
        searchStateRef.current
    );
    let searchOptions = hasResumableState
      ? searchOptionsRef.current
      : undefined;
    let searchState = hasResumableState
      ? searchStateRef.current
      : createGmailSearchState();

    const controller = new AbortController();
    searchControllerRef.current = controller;
    setError("");
    setCanResumeSearch(false);
    if (hasResumableState) {
      setActiveMessageLimit(searchOptions?.messageLimit);
      setHasCompletedSearch(false);
    }
    setIsSearching(true);

    try {
      const token = await auth.getAccessToken(true);
      accessTokenRef.current = token;
      const session = createAuthSession(token);

      if (!hasResumableState) {
        setIsLoadingLocations(true);
        const [labelsResult, profileResult] = await Promise.allSettled([
          listGmailLabels(session, controller.signal),
          !accountEmail
            ? getGmailProfile(session, controller.signal)
            : Promise.resolve({ emailAddress: accountEmail })
        ]);
        if (profileResult.status === "fulfilled") {
          setAccountEmail(profileResult.value.emailAddress);
        }
        if (labelsResult.status === "rejected") {
          throw labelsResult.reason;
        }

        const refreshedLabels = labelsResult.value;
        setGmailLabels(refreshedLabels);
        const { validIds, removedIds } = reconcileSelectedLocationIds(
          selectedLocationIds,
          refreshedLabels
        );
        if (removedIds.length > 0) {
          setSelectedLocationIds(validIds);
          setError(
            `${removedIds.length} selected Gmail ${
              removedIds.length === 1 ? "label no longer exists and was" : "labels no longer exist and were"
            } removed. Review “Look in” and search again.`
          );
          return;
        }

        const refreshedUserLocations: MailLocationOption[] = refreshedLabels
          .filter(({ type }) => type === "user")
          .map(({ id, name }) => ({
            id: `user:${id}`,
            label: name,
            query: buildGmailLabelQuery(name)
          }));
        const refreshedLocationOptions: MailLocationOption[] = [
          ...SYSTEM_LOCATION_OPTIONS,
          ...refreshedUserLocations
        ].filter(({ id }) => validIds.includes(id));

        searchOptions = {
          query: buildStructuredGmailQuery({
            locationQueries: refreshedLocationOptions.map(
              ({ query }) => query
            ),
            dateRange,
            startDate,
            endDate,
            sender,
            subject
          }),
          categories,
          includeInline,
          includeSpamTrash: refreshedLocationOptions.some(
            ({ includeSpamTrash }) => includeSpamTrash
          ),
          messageLimit:
            messageLimit === "all" ? undefined : Number(messageLimit)
        };
        searchState = createGmailSearchState();
        searchOptionsRef.current = searchOptions;
        searchStateRef.current = searchState;
        setAttachments([]);
        setProgress(EMPTY_PROGRESS);
        setSelectedMessageIds([]);
        lastSelectedMessageIndexRef.current = null;
        setExpandedMessageIds([]);
        setUndoResultNotice("");
        setActiveMessageLimit(searchOptions.messageLimit);
        setHasCompletedSearch(false);
        setIsLoadingLocations(false);
      } else if (!accountEmail) {
        try {
          const profile = await getGmailProfile(session, controller.signal);
          setAccountEmail(profile.emailAddress);
        } catch {
          // Account-specific links can fall back to Gmail's current account.
        }
      }

      if (!searchOptions || !searchState) {
        throw new Error("The Gmail search could not be prepared.");
      }
      await searchGmailAttachments(
        session,
        searchOptions,
        controller.signal,
        {
          onAttachments: (nextAttachments) => {
            setAttachments((current) => {
              const existingKeys = new Set(current.map(({ key }) => key));
              return [
                ...current,
                ...nextAttachments.filter(({ key }) => !existingKeys.has(key))
              ];
            });
          },
          onProgress: setProgress
        },
        searchState
      );
      setCanResumeSearch(false);
      setHasCompletedSearch(true);
    } catch (caughtError) {
      const hasPreparedSearch = Boolean(
        searchOptions &&
          searchState &&
          searchOptionsRef.current === searchOptions &&
          searchStateRef.current === searchState
      );
      const wasAborted =
        caughtError instanceof DOMException &&
        caughtError.name === "AbortError";
      if (wasAborted) {
        setCanResumeSearch(
          Boolean(hasPreparedSearch && searchState && !searchState.isComplete)
        );
      } else {
        const message =
          caughtError instanceof GmailRateLimitError
            ? hasPreparedSearch
              ? `${caughtError.message} If this continues, choose fewer emails under “How many emails to check,” then resume the search.`
              : `${caughtError.message} Please start the search again.`
            : caughtError instanceof Error
              ? caughtError.message
              : "The Gmail search failed.";
        setError(
          message
        );
        setCanResumeSearch(
          (caughtError instanceof GmailAuthorizationError ||
            (caughtError instanceof GmailRequestError &&
              caughtError.retryable)) &&
            Boolean(hasPreparedSearch && searchState && !searchState.isComplete)
        );
      }
    } finally {
      searchControllerRef.current = undefined;
      setIsLoadingLocations(false);
      setIsSearching(false);
    }
  };

  const requestNewSearch = (): void => {
    if (messageLimit === "all") {
      setIsLargeSearchDialogOpen(true);
      return;
    }
    void startSearch(false);
  };

  const cancelSearch = (): void => {
    searchControllerRef.current?.abort();
  };

  const handleDownload = async (
    attachment: AttachmentResult
  ): Promise<void> => {
    setError("");
    setDownloadKey(attachment.key);

    try {
      const token =
        accessTokenRef.current ?? (await auth.getAccessToken(true));
      accessTokenRef.current = token;
      await downloadAttachment(
        attachment,
        createAuthSession(token),
        new AbortController().signal
      );
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : `Could not download ${attachment.filename}.`
      );
    } finally {
      setDownloadKey("");
    }
  };

  const requestDownload = (attachment: AttachmentResult): void => {
    if (requiresLargeAttachmentWarning(attachment.size)) {
      setLargeDownloadAttachment(attachment);
      return;
    }
    void handleDownload(attachment);
  };

  const updateMessageSelection = (
    messageId: string,
    messageIndex: number,
    checked: boolean,
    shiftKey: boolean
  ): void => {
    const previousIndex = lastSelectedMessageIndexRef.current;
    const affectedMessageIds =
      shiftKey && previousIndex !== null
        ? groupedAttachments
            .slice(
              Math.min(previousIndex, messageIndex),
              Math.max(previousIndex, messageIndex) + 1
            )
            .map(({ messageId: rangeMessageId }) => rangeMessageId)
        : [messageId];

    setSelectedMessageIds((current) => {
      const next = new Set(current);
      for (const affectedMessageId of affectedMessageIds) {
        if (checked) {
          next.add(affectedMessageId);
        } else {
          next.delete(affectedMessageId);
        }
      }
      return [...next];
    });
    lastSelectedMessageIndexRef.current = messageIndex;
  };

  const toggleAllResultMessages = (): void => {
    setSelectedMessageIds(
      allResultMessagesSelected ? [] : resultMessageIds
    );
    lastSelectedMessageIndexRef.current = null;
  };

  const clearMessageSelection = (): void => {
    setSelectedMessageIds([]);
    lastSelectedMessageIndexRef.current = null;
  };

  const openTrashDialog = (messageIds: readonly string[]): void => {
    const uniqueMessageIds = [...new Set(messageIds)];
    if (
      uniqueMessageIds.length === 0 ||
      isMovingToTrash ||
      isUndoingTrash
    ) {
      return;
    }
    setTrashDialogMessageIds(uniqueMessageIds);
    setIsTrashDialogOpen(true);
  };

  const toggleMessageExpansion = (messageId: string): void => {
    setExpandedMessageIds((current) =>
      current.includes(messageId)
        ? current.filter((id) => id !== messageId)
        : [...current, messageId]
    );
  };

  const moveMessagesToTrash = async (): Promise<void> => {
    if (
      trashDialogMessageIds.length === 0 ||
      isMovingToTrash ||
      isUndoingTrash
    ) {
      return;
    }

    setError("");
    setUndoResultNotice("");
    setIsMovingToTrash(true);

    try {
      const token =
        accessTokenRef.current ?? (await auth.getAccessToken(true));
      accessTokenRef.current = token;
      const result = await setGmailMessagesTrashed(
        trashDialogMessageIds,
        true,
        createAuthSession(token),
        new AbortController().signal
      );
      const succeededIdSet = new Set(result.succeededIds);
      const removedAttachments = attachments.filter(({ messageId }) =>
        succeededIdSet.has(messageId)
      );

      if (result.succeededIds.length > 0) {
        setAttachments((current) =>
          current.filter(({ messageId }) => !succeededIdSet.has(messageId))
        );
        const activeSearchState = searchStateRef.current;
        if (activeSearchState) {
          setProgress(
            adjustGmailSearchAttachmentCount(
              activeSearchState,
              -removedAttachments.length
            )
          );
        } else {
          setProgress((current) => ({
            ...current,
            attachmentsFound: Math.max(
              0,
              current.attachmentsFound - removedAttachments.length
            )
          }));
        }
        const nextUndoBatch: UndoTrashBatch = {
          messageIds: result.succeededIds,
          attachments: removedAttachments,
          createdAt: Date.now(),
          labelIdsByMessageId: Object.fromEntries(
            result.succeededIds.map((messageId) => [
              messageId,
              result.labelIdsByMessageId?.[messageId] ?? []
            ])
          ),
          sourceSearchState: activeSearchState
        };
        const nextUndoHistory = pruneUndoHistory([
          ...undoTrashHistory,
          nextUndoBatch
        ]);
        setUndoTrashHistory(nextUndoHistory);
        await persistUndoTrashHistory(nextUndoHistory);
      }

      setSelectedMessageIds((current) =>
        current.filter((messageId) => !succeededIdSet.has(messageId))
      );
      setIsTrashDialogOpen(false);
      setTrashDialogMessageIds([]);

      if (result.authorizationError) {
        throw result.authorizationError;
      }

      if (result.failedIds.length > 0) {
        setError(
          `Could not move ${result.failedIds.length} email${
            result.failedIds.length === 1 ? "" : "s"
          } to Trash.`
        );
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not move the selected emails to Trash."
      );
      setIsTrashDialogOpen(false);
      setTrashDialogMessageIds([]);
    } finally {
      setIsMovingToTrash(false);
    }
  };

  const openUndoDialog = async (): Promise<void> => {
    if (
      undoTrashHistory.length === 0 ||
      isUndoingTrash ||
      isMovingToTrash
    ) {
      return;
    }

    const historyEmails = buildTrashHistoryEmails(undoTrashHistory);
    setTrashHistoryEmails(historyEmails);
    setSelectedRestoreMessageIds([]);
    setTrashHistoryError("");
    setIsUndoDialogOpen(true);

    const missingMessageIds = historyEmails
      .filter(({ hasDetails }) => !hasDetails)
      .map(({ messageId }) => messageId);
    if (missingMessageIds.length === 0) {
      return;
    }

    setIsLoadingTrashHistory(true);
    try {
      const token =
        accessTokenRef.current ?? (await auth.getAccessToken(true));
      accessTokenRef.current = token;
      const summaries = await getGmailMessageSummaries(
        missingMessageIds,
        createAuthSession(token),
        new AbortController().signal
      );
      const summariesById = new Map(
        summaries.map((summary: GmailMessageSummary) => [
          summary.messageId,
          summary
        ])
      );
      setTrashHistoryEmails((current) =>
        current.map((email) => {
          const summary = summariesById.get(email.messageId);
          if (!summary) {
            return email.hasDetails
              ? email
              : {
                  ...email,
                  sender: "Details unavailable",
                  hasDetails: true
                };
          }
          return {
            ...email,
            subject: summary.subject,
            sender: summary.sender,
            hasDetails: true
          };
        })
      );
    } catch (caughtError) {
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : "Could not load email details. You can still choose emails to restore.";
      if (caughtError instanceof GmailAuthorizationError) {
        setError(message);
        setIsUndoDialogOpen(false);
      } else {
        setTrashHistoryError(message);
      }
    } finally {
      setIsLoadingTrashHistory(false);
    }
  };

  const toggleRestoreMessage = (
    messageId: string,
    checked: boolean
  ): void => {
    setSelectedRestoreMessageIds((current) =>
      checked
        ? [...new Set([...current, messageId])]
        : current.filter((id) => id !== messageId)
    );
  };

  const toggleAllTrashHistoryEmails = (): void => {
    setSelectedRestoreMessageIds(
      allTrashHistoryEmailsSelected
        ? []
        : trashHistoryEmails.map(({ messageId }) => messageId)
    );
  };

  const restoreSelectedMessages = async (): Promise<void> => {
    if (
      selectedRestoreMessageIds.length === 0 ||
      isUndoingTrash ||
      isMovingToTrash
    ) {
      return;
    }

    setError("");
    setUndoResultNotice("");
    setTrashHistoryError("");
    setIsUndoingTrash(true);

    try {
      const token =
        accessTokenRef.current ?? (await auth.getAccessToken(true));
      accessTokenRef.current = token;
      const session = createAuthSession(token);
      const refreshedLabels = await listGmailLabels(
        session,
        new AbortController().signal
      );
      setGmailLabels(refreshedLabels);
      const validRestoreLabelIds = new Set(
        refreshedLabels
          .filter(
            ({ id, type }) =>
              type === "user" || RESTORABLE_SYSTEM_LABEL_IDS.has(id)
          )
          .map(({ id }) => id)
      );
      const selectedRestoreIdSet = new Set(selectedRestoreMessageIds);
      const restoreLabelIdsByMessageId: Record<string, string[]> = {};
      for (const batch of undoTrashHistory) {
        for (const messageId of batch.messageIds) {
          if (!selectedRestoreIdSet.has(messageId)) {
            continue;
          }
          restoreLabelIdsByMessageId[messageId] = (
            batch.labelIdsByMessageId[messageId] ?? []
          ).filter((labelId) => validRestoreLabelIds.has(labelId));
        }
      }
      const result = await setGmailMessagesTrashed(
        selectedRestoreMessageIds,
        false,
        session,
        new AbortController().signal,
        restoreLabelIdsByMessageId
      );
      const restoredIdSet = new Set(result.succeededIds);
      const restoredAttachments: AttachmentResult[] = [];
      const restoredOutsideCurrentSearch = new Set<string>();
      const nextUndoHistory: UndoTrashBatch[] = [];

      for (const batch of undoTrashHistory) {
        const restoredFromBatch = batch.messageIds.filter((messageId) =>
          restoredIdSet.has(messageId)
        );
        const belongsToCurrentSearch =
          batch.sourceSearchState !== undefined &&
          batch.sourceSearchState === searchStateRef.current;

        if (belongsToCurrentSearch) {
          restoredAttachments.push(
            ...batch.attachments.filter(({ messageId }) =>
              restoredIdSet.has(messageId)
            )
          );
        } else {
          for (const messageId of restoredFromBatch) {
            restoredOutsideCurrentSearch.add(messageId);
          }
        }

        const remainingMessageIds = batch.messageIds.filter(
          (messageId) => !restoredIdSet.has(messageId)
        );
        if (remainingMessageIds.length > 0) {
          const remainingMessageIdSet = new Set(remainingMessageIds);
          nextUndoHistory.push({
            ...batch,
            messageIds: remainingMessageIds,
            attachments: batch.attachments.filter(({ messageId }) =>
              remainingMessageIdSet.has(messageId)
            ),
            labelIdsByMessageId: Object.fromEntries(
              remainingMessageIds.map((messageId) => [
                messageId,
                batch.labelIdsByMessageId[messageId] ?? []
              ])
            )
          });
        }
      }

      setAttachments((current) => {
        const currentKeys = new Set(current.map(({ key }) => key));
        return [
          ...current,
          ...restoredAttachments.filter(({ key }) => !currentKeys.has(key))
        ];
      });
      if (restoredAttachments.length > 0 && searchStateRef.current) {
        setProgress(
          adjustGmailSearchAttachmentCount(
            searchStateRef.current,
            restoredAttachments.length
          )
        );
      }

      setUndoTrashHistory(nextUndoHistory);
      await persistUndoTrashHistory(nextUndoHistory);
      setTrashHistoryEmails((current) =>
        current.filter(({ messageId }) => !restoredIdSet.has(messageId))
      );
      setSelectedRestoreMessageIds(result.failedIds);

      if (result.succeededIds.length > 0) {
        const restoredCount = result.succeededIds.length;
        const refreshCount = restoredOutsideCurrentSearch.size;
        setUndoResultNotice(
          `Restored ${restoredCount} ${
            restoredCount === 1 ? "email" : "emails"
          } in Gmail.${
            refreshCount > 0
              ? ` Search again to show ${
                  refreshCount === 1
                    ? "1 email from an earlier search"
                    : `${refreshCount} emails from earlier searches`
                } in the results.`
              : ""
          }`
        );
      }

      if (result.authorizationError) {
        throw result.authorizationError;
      }

      if (result.failedIds.length > 0) {
        setTrashHistoryError(
          `Could not restore ${result.failedIds.length} email${
            result.failedIds.length === 1 ? "" : "s"
          }. The failed emails remain selected.`
        );
      } else {
        setIsUndoDialogOpen(false);
      }
    } catch (caughtError) {
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : "Could not restore the emails.";
      if (caughtError instanceof GmailAuthorizationError) {
        setError(message);
        setIsUndoDialogOpen(false);
      } else {
        setTrashHistoryError(message);
      }
    } finally {
      setIsUndoingTrash(false);
    }
  };

  const reconnectGoogle = async (): Promise<void> => {
    setError("");
    setAuthStatus("connecting");
    setIsLoadingLocations(true);
    try {
      const currentToken = accessTokenRef.current;
      if (currentToken) {
        await auth.invalidateAccessToken(currentToken);
        accessTokenRef.current = undefined;
      }
      setAccountEmail("");
      const token = await auth.getAccessToken(true);
      accessTokenRef.current = token;
      const controller = new AbortController();
      const session = createAuthSession(token);
      const [labels, profile] = await Promise.all([
        listGmailLabels(session, controller.signal),
        getGmailProfile(session, controller.signal)
      ]);
      setGmailLabels(labels);
      setAccountEmail(profile.emailAddress);
      setAuthStatus("connected");
    } catch (caughtError) {
      setAuthStatus("disconnected");
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not connect to Google."
      );
    } finally {
      setIsLoadingLocations(false);
    }
  };

  const disconnectGoogle = async (): Promise<void> => {
    if (isDisconnecting) {
      return;
    }

    setError("");
    setIsDisconnecting(true);
    try {
      searchControllerRef.current?.abort();
      const currentToken = accessTokenRef.current;
      await auth.disconnectAccessToken(currentToken);
      await browser.storage.local.remove(UNDO_TRASH_STORAGE_KEY);

      accessTokenRef.current = undefined;
      searchControllerRef.current = undefined;
      searchStateRef.current = undefined;
      searchOptionsRef.current = undefined;
      setAuthStatus("disconnected");
      setAccountEmail("");
      setGmailLabels([]);
      setIsLoadingLocations(false);
      setSelectedLocationIds([]);
      setLocationFilter("");
      setDateRange("any");
      setStartDate("");
      setEndDate("");
      setDraftStartDate("");
      setDraftEndDate("");
      setIsDateDialogOpen(false);
      setSender("");
      setSubject("");
      setCategories(["all"]);
      setSortOrder("date-desc");
      setMessageLimit("500");
      setIncludeInline(false);
      setAttachments([]);
      setProgress(EMPTY_PROGRESS);
      setIsSearching(false);
      setCanResumeSearch(false);
      setIsLargeSearchDialogOpen(false);
      setActiveMessageLimit(500);
      setHasCompletedSearch(false);
      setDownloadKey("");
      setLargeDownloadAttachment(null);
      setSelectedMessageIds([]);
      setExpandedMessageIds([]);
      setIsTrashDialogOpen(false);
      setTrashDialogMessageIds([]);
      setUndoTrashHistory([]);
      setUndoResultNotice("");
      setIsUndoDialogOpen(false);
      setTrashHistoryEmails([]);
      setSelectedRestoreMessageIds([]);
      setIsLoadingTrashHistory(false);
      setTrashHistoryError("");
      lastSelectedMessageIndexRef.current = null;
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not disconnect from Gmail."
      );
    } finally {
      setIsDisconnecting(false);
    }
  };

  const configuredLimit = activeMessageLimit;
  const {
    percent: inspectedPercent,
    targetMessages: progressTarget
  } = calculateSearchProgress(
    progress,
    configuredLimit,
    hasCompletedSearch
  );
  const isDraftDateRangeIncomplete = !draftStartDate || !draftEndDate;
  const hasInvalidDraftDateRange = Boolean(
    draftStartDate &&
      draftEndDate &&
      draftStartDate > draftEndDate
  );
  const additionalFilterCount =
    Number(Boolean(sender.trim())) +
    Number(Boolean(subject.trim())) +
    Number(includeInline);
  const oauthConfiguration = auth.getConfigurationHelp();

  return (
    <main
      className={`app-shell ${
        selectedMessageIds.length > 0 ? "app-shell-with-bulk-actions" : ""
      }`}
    >
      <header className="page-header">
        <div>
          <p className="eyebrow">LOCAL BROWSER EXTENSION</p>
          <h1>Mail Attachment Lens</h1>
          <p className="intro">
            Turn email attachments into a sortable file list. Download files
            and move unwanted emails safely to Trash.
          </p>
        </div>
        <div className="header-status">
          {authStatus === "connected" && accountEmail && (
            <div className="account-note">
              <span>Signed in as</span>
              <strong title={accountEmail}>{accountEmail}</strong>
              <button
                type="button"
                className="account-disconnect"
                onClick={() => void disconnectGoogle()}
                disabled={
                  isDisconnecting ||
                  isSearching ||
                  isMovingToTrash ||
                  isUndoingTrash ||
                  Boolean(downloadKey)
                }
              >
                {isDisconnecting ? "Disconnecting…" : "Disconnect"}
              </button>
            </div>
          )}
          <div className="privacy-note">
            <span className="privacy-dot" aria-hidden="true" />
            Gmail data is processed locally
          </div>
        </div>
      </header>

      {!auth.isConfigured() && (
        <section className="notice notice-warning">
          <strong>Google OAuth is not configured.</strong>
          <span>
            Add a {oauthConfiguration.clientType} OAuth client ID to{" "}
            <code>{oauthConfiguration.environmentFile}</code> and rebuild.
            {oauthConfiguration.redirectUri && (
              <>
                {" "}Its authorized redirect URI must be{" "}
                <code>{oauthConfiguration.redirectUri}</code>.
              </>
            )}
          </span>
        </section>
      )}

      {error && (
        <section className="notice notice-error" role="alert">
          <span>{error}</span>
          <div className="notice-actions">
            {error.toLocaleLowerCase().includes("authorization") && (
              <button
                type="button"
                className="text-button"
                onClick={reconnectGoogle}
              >
                Reconnect
              </button>
            )}
            {canResumeSearch && (
              <button
                type="button"
                className="text-button"
                onClick={() => void startSearch(true)}
              >
                Resume search
              </button>
            )}
          </div>
        </section>
      )}

      {!error && canResumeSearch && (
        <section className="notice notice-info" role="status">
          <span>
            Search paused. Results already found are still shown below.
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => void startSearch(true)}
          >
            Resume search
          </button>
        </section>
      )}

      {auth.isConfigured() && authStatus !== "connected" && (
        <section className="connect-panel" aria-labelledby="connect-heading">
          <div>
            <p className="connect-kicker">FIRST STEP</p>
            <h2 id="connect-heading">Connect your Gmail</h2>
            <p>
              Choose the Gmail account whose attachments you want to search.
              Your mailbox data stays between this extension and Google.
            </p>
          </div>
          <button
            type="button"
            className="primary-button connect-button"
            onClick={() => void reconnectGoogle()}
            disabled={authStatus === "checking" || authStatus === "connecting"}
          >
            {authStatus === "checking"
              ? "Checking connection…"
              : authStatus === "connecting"
                ? "Connecting…"
                : "Connect Gmail"}
          </button>
        </section>
      )}

      {authStatus === "connected" && (
      <section className="search-panel" aria-label="Attachment search">
        <div className="mail-filter-grid">
          <div className="field">
            <label>Look in</label>
            <details
              ref={locationPickerRef}
              className="location-picker"
              onClick={(event) => {
                if (isSearching) {
                  event.preventDefault();
                }
              }}
            >
              <summary>{locationSummary}</summary>
              <div className="location-picker-menu">
                <input
                  className="location-search"
                  type="search"
                  value={locationFilter}
                  onChange={(event) => setLocationFilter(event.target.value)}
                  placeholder="Find a folder or label"
                  aria-label="Find a Gmail folder or label"
                  disabled={isSearching}
                />

                {!normalizedLocationFilter && (
                  <label className="location-option location-option-all">
                    <input
                      type="checkbox"
                      checked={selectedLocationIds.length === 0}
                      onChange={() => setSelectedLocationIds([])}
                      disabled={isSearching}
                    />
                    <span>All mail</span>
                  </label>
                )}

                {visibleSystemLocations.length > 0 && (
                  <div className="location-group">
                    <p>Mailboxes</p>
                    {visibleSystemLocations.map(({ id, label }) => (
                      <label className="location-option" key={id}>
                        <input
                          type="checkbox"
                          checked={selectedLocationIds.includes(id)}
                          onChange={() => toggleLocation(id)}
                          disabled={isSearching}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                )}

                {(visibleUserLocations.length > 0 ||
                  isLoadingLocations) && (
                  <div className="location-group">
                    <p>Folders and labels</p>
                    {visibleUserLocations.map(({ id, label }) => (
                      <label className="location-option" key={id}>
                        <input
                          type="checkbox"
                          checked={selectedLocationIds.includes(id)}
                          onChange={() => toggleLocation(id)}
                          disabled={isSearching}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                    {isLoadingLocations && (
                      <span className="location-loading">
                        Loading your Gmail labels…
                      </span>
                    )}
                  </div>
                )}

                {!isLoadingLocations &&
                  visibleSystemLocations.length === 0 &&
                  visibleUserLocations.length === 0 && (
                    <p className="location-empty">No matching folders</p>
                  )}
              </div>
            </details>
          </div>

          <div className="field">
            <label htmlFor="date-range-filter">Received</label>
            <select
              id="date-range-filter"
              value={dateRange}
              onChange={(event) =>
                handleDateRangeChange(event.target.value as DateRangeFilter)
              }
              disabled={isSearching}
            >
              <option value="any">Any time</option>
              <option value="7d">In the last 7 days</option>
              <option value="30d">In the last 30 days</option>
              <option value="90d">In the last 3 months</option>
              <option value="1y">In the last year</option>
              <option value="custom">Custom range</option>
            </select>
            {dateRange === "custom" && (
              <button
                type="button"
                className="date-range-summary"
                onClick={openDateDialog}
                disabled={isSearching}
              >
                <span>{formatCustomDateRange(startDate, endDate)}</span>
                <strong>Change</strong>
              </button>
            )}
          </div>

        </div>

        <fieldset className="field file-types" disabled={isSearching}>
          <legend>Attachment types</legend>
          <div className="chip-list">
            {CATEGORY_OPTIONS.map(({ value, label }) => (
              <label
                className={`filter-chip ${
                  categories.includes(value) ? "filter-chip-selected" : ""
                }`}
                key={value}
              >
                <input
                  type="checkbox"
                  checked={categories.includes(value)}
                  onChange={() => toggleCategory(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <details className="more-filters">
          <summary>
            <span>More filters</span>
            {additionalFilterCount > 0 && (
              <span className="applied-filter-count">
                {additionalFilterCount} applied
              </span>
            )}
          </summary>
          <div className="more-filter-grid">
            <div className="field">
              <label htmlFor="sender-filter">From</label>
              <input
                id="sender-filter"
                type="text"
                value={sender}
                onChange={(event) => setSender(event.target.value)}
                placeholder="Anyone"
                disabled={isSearching}
              />
            </div>

            <div className="field">
              <label htmlFor="subject-filter">Subject contains</label>
              <input
                id="subject-filter"
                type="text"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Any subject"
                disabled={isSearching}
              />
            </div>

            <label className="inline-toggle">
              <input
                type="checkbox"
                checked={includeInline}
                onChange={(event) => setIncludeInline(event.target.checked)}
                disabled={isSearching}
              />
              Include inline attachments
            </label>
          </div>
        </details>

        <div className="search-footer">
          <div className="field">
            <label htmlFor="message-limit">How many emails to check</label>
            <select
              id="message-limit"
              value={messageLimit}
              onChange={(event) => setMessageLimit(event.target.value)}
              disabled={isSearching}
            >
              <option value="100">100 messages</option>
              <option value="500">500 messages</option>
              <option value="2000">2,000 messages</option>
              <option value="all">All matching messages</option>
            </select>
          </div>

          <div className="search-actions">
            <button
              type="button"
              className="primary-button"
              onClick={requestNewSearch}
              disabled={isSearching || !auth.isConfigured()}
            >
              {isSearching ? "Searching…" : "Search attachments"}
            </button>
            {isSearching && (
              <button
                type="button"
                className="secondary-button"
                onClick={cancelSearch}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </section>
      )}

      {isSearching && (
        <section className="progress-panel" aria-live="polite">
          <div className="progress-copy">
            <span>
              Inspected <strong>{progress.inspectedMessages}</strong> of{" "}
              <strong>{progressTarget}</strong>{" "}
              {progress.estimatedMessages > 0 ? "estimated " : ""}
              matching messages
            </span>
            <span>
              <strong>{progress.attachmentsFound}</strong> matching attachments
            </span>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={inspectedPercent}
          >
            <span style={{ width: `${inspectedPercent}%` }} />
          </div>
        </section>
      )}

      <section className="results-section" aria-label="Attachment results">
        <div className="results-header">
          <div>
            <p className="eyebrow">RESULTS</p>
            <h2>
              {sortedAttachments.length === 0
                ? "No attachments listed"
                : `${sortedAttachments.length.toLocaleString()} attachment${
                    sortedAttachments.length === 1 ? "" : "s"
                  } in ${groupedAttachments.length.toLocaleString()} email${
                    groupedAttachments.length === 1 ? "" : "s"
                  }`}
            </h2>
          </div>
          <div className="results-tools">
            {sortedAttachments.length > 0 && (
              <div className="result-sort">
                <label htmlFor="sort-order">Order by</label>
                <select
                  id="sort-order"
                  value={sortOrder}
                  onChange={(event) => {
                    setSortOrder(event.target.value as SortOrder);
                    lastSelectedMessageIndexRef.current = null;
                  }}
                >
                  <option value="date-desc">Newest first</option>
                  <option value="date-asc">Oldest first</option>
                  <option value="filename-asc">Filename A–Z</option>
                  <option value="filename-desc">Filename Z–A</option>
                  <option value="size-desc">Largest first</option>
                  <option value="size-asc">Smallest first</option>
                  <option value="sender-asc">Sender A–Z</option>
                  <option value="subject-asc">Subject A–Z</option>
                </select>
              </div>
            )}
            {hasCompletedSearch && (
              <span className="complete-badge">Search complete</span>
            )}
          </div>
        </div>

        {groupedAttachments.length > 0 && (
          <div className="selection-toolbar">
            <label className="select-all-emails">
              <input
                type="checkbox"
                className="result-checkbox"
                checked={allResultMessagesSelected}
                onChange={toggleAllResultMessages}
              />
              {allResultMessagesSelected ? "Deselect all" : "Select all"}{" "}
              {groupedAttachments.length}{" "}
              {groupedAttachments.length === 1 ? "email" : "emails"}
            </label>
          </div>
        )}

        {sortedAttachments.length === 0 ? (
          <div className="empty-state">
            <div className="empty-file" aria-hidden="true">
              <span />
            </div>
            <h3>
              {hasCompletedSearch
                ? "No matching attachments"
                : "Your results will appear here"}
            </h3>
            <p>
              {hasCompletedSearch
                ? "Try broadening the Gmail query or selecting more file types."
                : "Choose your filters and start a search."}
            </p>
          </div>
        ) : (
          <div className="result-list">
            {groupedAttachments.map((group, groupIndex) => {
              const isCollapsible =
                group.attachments.length > ATTACHMENT_COLLAPSE_THRESHOLD;
              const isExpanded = expandedMessageIds.includes(group.messageId);
              const visibleAttachments =
                isCollapsible && !isExpanded
                  ? group.attachments.slice(0, COLLAPSED_ATTACHMENT_COUNT)
                  : group.attachments;
              const additionalAttachmentCount =
                group.attachments.length - COLLAPSED_ATTACHMENT_COUNT;

              return (
                <article className="email-result" key={group.messageId}>
                  <header className="email-result-header">
                    <input
                      type="checkbox"
                      className="result-checkbox"
                      checked={selectedMessageIdSet.has(group.messageId)}
                      onChange={(event) =>
                        updateMessageSelection(
                          group.messageId,
                          groupIndex,
                          event.target.checked,
                          (event.nativeEvent as MouseEvent).shiftKey
                        )
                      }
                      aria-label={`Select email: ${group.subject}`}
                    />
                    <div className="email-summary">
                      <strong title={group.subject}>{group.subject}</strong>
                      <span title={group.sender}>— {group.sender}</span>
                    </div>
                    <time dateTime={new Date(group.messageDate).toISOString()}>
                      {formatDate(group.messageDate)}
                    </time>
                    <a
                      className="email-open-link"
                      href={gmailThreadUrl(group.threadId, accountEmail)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open
                    </a>
                    <button
                      type="button"
                      className="email-trash-button"
                      onClick={() => openTrashDialog([group.messageId])}
                      disabled={isMovingToTrash || isUndoingTrash}
                    >
                      Move to Trash
                    </button>
                  </header>

                  <div className="attachment-sublist">
                    {visibleAttachments.map((attachment) => (
                      <div className="attachment-row" key={attachment.key}>
                        <div className="file-cell">
                          <span
                            className="file-mark"
                            title={attachment.mimeType}
                          >
                            {attachment.filename
                              .split(".")
                              .pop()
                              ?.slice(0, 4) || "FILE"}
                          </span>
                          <strong
                            title={`${attachment.filename} (${attachment.mimeType})`}
                          >
                            {attachment.filename}
                          </strong>
                        </div>
                        <span className="attachment-size">
                          {formatBytes(attachment.size)}
                        </span>
                        <button
                          type="button"
                          className="download-button"
                          onClick={() => requestDownload(attachment)}
                          disabled={Boolean(downloadKey)}
                        >
                          {downloadKey === attachment.key
                            ? "Downloading…"
                            : "Download"}
                        </button>
                      </div>
                    ))}
                    {isCollapsible && (
                      <button
                        type="button"
                        className="attachment-expand-button"
                        onClick={() => toggleMessageExpansion(group.messageId)}
                        aria-expanded={isExpanded}
                      >
                        {isExpanded
                          ? "Show less"
                          : `Show ${additionalAttachmentCount} more`}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {isDateDialogOpen && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsDateDialogOpen(false);
            }
          }}
        >
          <section
            className="date-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="date-dialog-title"
          >
            <div className="date-dialog-heading">
              <div>
                <p className="eyebrow">CUSTOM RANGE</p>
                <h2 id="date-dialog-title">Choose dates</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="Close date selection"
                onClick={() => setIsDateDialogOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="date-dialog-fields">
              <div className="field">
                <label htmlFor="start-date-filter">From date</label>
                <input
                  id="start-date-filter"
                  type="date"
                  value={draftStartDate}
                  max={draftEndDate || undefined}
                  onChange={(event) => setDraftStartDate(event.target.value)}
                  autoFocus
                />
              </div>

              <div className="field">
                <label htmlFor="end-date-filter">To date</label>
                <input
                  id="end-date-filter"
                  type="date"
                  value={draftEndDate}
                  min={draftStartDate || undefined}
                  onChange={(event) => setDraftEndDate(event.target.value)}
                />
              </div>
            </div>

            {hasInvalidDraftDateRange && (
              <p className="field-error" role="alert">
                The From date must be earlier than the To date.
              </p>
            )}

            <div className="date-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setIsDateDialogOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={applyCustomDateRange}
                disabled={
                  isDraftDateRangeIncomplete || hasInvalidDraftDateRange
                }
              >
                Apply dates
              </button>
            </div>
          </section>
        </div>
      )}

      {isTrashDialogOpen && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !isMovingToTrash
            ) {
              setIsTrashDialogOpen(false);
              setTrashDialogMessageIds([]);
            }
          }}
        >
          <section
            className="date-dialog trash-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="trash-dialog-title"
            aria-describedby="trash-dialog-description"
          >
            <div className="date-dialog-heading">
              <div>
                <p className="eyebrow">MOVE TO TRASH</p>
                <h2 id="trash-dialog-title">
                  Move {trashDialogMessageIds.length}{" "}
                  {trashDialogMessageIds.length === 1 ? "email" : "emails"}?
                </h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="Close confirmation"
                onClick={() => {
                  setIsTrashDialogOpen(false);
                  setTrashDialogMessageIds([]);
                }}
                disabled={isMovingToTrash}
              >
                ×
              </button>
            </div>

            <p id="trash-dialog-description" className="trash-dialog-copy">
              {trashDialogMessageIds.length === 1
                ? "This moves the entire email"
                : "This moves each selected email"}{" "}
              to Gmail Trash, including every attachment{" "}
              {trashDialogMessageIds.length === 1 ? "in it" : "in them"}. It
              does not permanently delete anything.
            </p>

            <div className="date-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setIsTrashDialogOpen(false);
                  setTrashDialogMessageIds([]);
                }}
                disabled={isMovingToTrash}
                autoFocus
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-button"
                onClick={moveMessagesToTrash}
                disabled={isMovingToTrash || isUndoingTrash}
              >
                {isMovingToTrash ? "Moving…" : "Move to Trash"}
              </button>
            </div>
          </section>
        </div>
      )}

      {isLargeSearchDialogOpen && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsLargeSearchDialogOpen(false);
            }
          }}
        >
          <section
            className="date-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="large-search-dialog-title"
            aria-describedby="large-search-dialog-description"
          >
            <div className="date-dialog-heading">
              <div>
                <p className="eyebrow">LARGE SEARCH</p>
                <h2 id="large-search-dialog-title">
                  Search every matching email?
                </h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="Close confirmation"
                onClick={() => setIsLargeSearchDialogOpen(false)}
              >
                ×
              </button>
            </div>

            <p
              id="large-search-dialog-description"
              className="trash-dialog-copy"
            >
              This can take several minutes and make many Gmail requests. You
              can cancel it and resume from where it stopped.
            </p>

            <div className="date-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setIsLargeSearchDialogOpen(false)}
                autoFocus
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  setIsLargeSearchDialogOpen(false);
                  void startSearch(false);
                }}
              >
                Search all
              </button>
            </div>
          </section>
        </div>
      )}

      {largeDownloadAttachment && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setLargeDownloadAttachment(null);
            }
          }}
        >
          <section
            className="date-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="large-download-dialog-title"
            aria-describedby="large-download-dialog-description"
          >
            <div className="date-dialog-heading">
              <div>
                <p className="eyebrow">LARGE DOWNLOAD</p>
                <h2 id="large-download-dialog-title">
                  Download this large file?
                </h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="Close download warning"
                onClick={() => setLargeDownloadAttachment(null)}
              >
                ×
              </button>
            </div>

            <p
              id="large-download-dialog-description"
              className="trash-dialog-copy"
            >
              <strong>{largeDownloadAttachment.filename}</strong> is{" "}
              {formatBytes(largeDownloadAttachment.size)}. Gmail must load the
              whole file into this page before saving it, which may briefly
              slow the browser or use significant memory.
            </p>

            <div className="date-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setLargeDownloadAttachment(null)}
                autoFocus
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  const attachment = largeDownloadAttachment;
                  setLargeDownloadAttachment(null);
                  void handleDownload(attachment);
                }}
              >
                Download anyway
              </button>
            </div>
          </section>
        </div>
      )}

      {isUndoDialogOpen && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !isUndoingTrash
            ) {
              setIsUndoDialogOpen(false);
              setSelectedRestoreMessageIds([]);
            }
          }}
        >
          <section
            className="date-dialog undo-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="undo-dialog-title"
          >
            <div className="date-dialog-heading">
              <div>
                <p className="eyebrow">RESTORE EMAILS</p>
                <h2 id="undo-dialog-title">Choose emails to restore</h2>
              </div>
              <button
                type="button"
                className="dialog-close"
                aria-label="Close restore dialog"
                onClick={() => {
                  setIsUndoDialogOpen(false);
                  setSelectedRestoreMessageIds([]);
                }}
                disabled={isUndoingTrash}
              >
                ×
              </button>
            </div>

            <label className="undo-select-all">
              <input
                type="checkbox"
                className="result-checkbox"
                checked={allTrashHistoryEmailsSelected}
                onChange={toggleAllTrashHistoryEmails}
                disabled={
                  trashHistoryEmails.length === 0 || isUndoingTrash
                }
              />
              {allTrashHistoryEmailsSelected ? "Deselect all" : "Select all"}
            </label>

            <div className="undo-history-list">
              {trashHistoryEmails.map((email) => (
                <label
                  className="undo-history-row"
                  key={email.messageId}
                >
                  <input
                    type="checkbox"
                    className="result-checkbox"
                    checked={selectedRestoreMessageIdSet.has(email.messageId)}
                    onChange={(event) =>
                      toggleRestoreMessage(
                        email.messageId,
                        event.target.checked
                      )
                    }
                    disabled={isUndoingTrash}
                  />
                  <span className="undo-email-summary">
                    <strong title={email.subject}>{email.subject}</strong>
                    <span title={email.sender}>{email.sender}</span>
                  </span>
                  <time dateTime={new Date(email.trashedAt).toISOString()}>
                    Moved {formatDate(email.trashedAt)}
                  </time>
                </label>
              ))}
            </div>

            {isLoadingTrashHistory && (
              <p className="undo-loading">Loading email details…</p>
            )}
            {trashHistoryError && (
              <p className="field-error" role="alert">
                {trashHistoryError}
              </p>
            )}

            <div className="date-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setIsUndoDialogOpen(false);
                  setSelectedRestoreMessageIds([]);
                }}
                disabled={isUndoingTrash}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={restoreSelectedMessages}
                disabled={
                  selectedRestoreMessageIds.length === 0 ||
                  isUndoingTrash
                }
              >
                {isUndoingTrash
                  ? "Restoring…"
                  : `Restore selected${
                      selectedRestoreMessageIds.length > 0
                        ? ` (${selectedRestoreMessageIds.length})`
                        : ""
                    }`}
              </button>
            </div>
          </section>
        </div>
      )}

      {selectedMessageIds.length > 0 && (
        <div
          className="bulk-action-bar"
          role="region"
          aria-label="Selected email actions"
        >
          <strong>
            {selectedMessageIds.length}{" "}
            {selectedMessageIds.length === 1 ? "email" : "emails"} selected
          </strong>
          <button
            type="button"
            className="bulk-clear-button"
            onClick={clearMessageSelection}
            disabled={isMovingToTrash}
          >
            Clear selection
          </button>
          <button
            type="button"
            className="danger-button"
            onClick={() => openTrashDialog(selectedMessageIds)}
            disabled={isMovingToTrash || isUndoingTrash}
          >
            Move to Trash
          </button>
        </div>
      )}

      {undoTrashBatch && (
        <div
          className={`undo-toast ${
            selectedMessageIds.length > 0 ? "undo-toast-above-bulk" : ""
          }`}
          role="status"
        >
          <span>
            {undoableEmailCount}{" "}
            {undoableEmailCount === 1 ? "email" : "emails"} moved to trash
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => void openUndoDialog()}
            disabled={isUndoingTrash || isMovingToTrash}
          >
            Undo
          </button>
        </div>
      )}

      {undoResultNotice && (
        <div className="undo-toast restore-notice" role="status">
          <span>{undoResultNotice}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => setUndoResultNotice("")}
          >
            Dismiss
          </button>
        </div>
      )}
    </main>
  );
}
