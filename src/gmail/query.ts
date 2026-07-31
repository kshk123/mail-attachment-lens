export type DateRangeFilter =
  | "any"
  | "7d"
  | "30d"
  | "90d"
  | "1y"
  | "custom";

export interface StructuredMailFilters {
  locationQueries: string[];
  dateRange: DateRangeFilter;
  startDate: string;
  endDate: string;
  sender: string;
  subject: string;
}

const DATE_QUERIES: Record<DateRangeFilter, string> = {
  any: "",
  "7d": "newer_than:7d",
  "30d": "newer_than:30d",
  "90d": "newer_than:90d",
  "1y": "newer_than:1y",
  custom: ""
};

function quotedSearchValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\s+/g, " ")
    .trim();
}

export function buildGmailLabelQuery(labelName: string): string {
  const normalizedName = quotedSearchValue(labelName);
  return normalizedName ? `label:"${normalizedName}"` : "";
}

export function buildStructuredGmailQuery(
  filters: StructuredMailFilters
): string {
  const sender = quotedSearchValue(filters.sender);
  const subject = quotedSearchValue(filters.subject);
  const startDate =
    filters.dateRange === "custom"
      ? formatGmailDate(filters.startDate)
      : undefined;
  const endDate =
    filters.dateRange === "custom"
      ? formatInclusiveEndDate(filters.endDate)
      : undefined;
  const locations = filters.locationQueries
    .map((query) => query.trim())
    .filter(Boolean);
  const locationQuery =
    locations.length > 1 ? `{${locations.join(" ")}}` : locations[0] ?? "";

  return [
    locationQuery,
    DATE_QUERIES[filters.dateRange],
    startDate ? `after:${startDate}` : "",
    endDate ? `before:${endDate}` : "",
    sender ? `from:"${sender}"` : "",
    subject ? `subject:"${subject}"` : ""
  ]
    .filter(Boolean)
    .join(" ");
}

function formatGmailDate(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return undefined;
  }
  return date.replace(/-/g, "/");
}

function formatInclusiveEndDate(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return undefined;
  }

  const [year, month, day] = date.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return undefined;
  }

  const followingDay = new Date(Date.UTC(year, month - 1, day + 1));
  return followingDay.toISOString().slice(0, 10).replace(/-/g, "/");
}

export function buildGmailQuery(userQuery: string): string {
  const trimmedQuery = userQuery.trim();

  if (!trimmedQuery) {
    return "has:attachment";
  }

  if (/(^|\s)has:attachment(\s|$)/i.test(trimmedQuery)) {
    return trimmedQuery;
  }

  return `(${trimmedQuery}) has:attachment`;
}
