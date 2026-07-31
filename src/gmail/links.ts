export function gmailThreadUrl(
  threadId: string,
  accountEmail: string
): string {
  const authQuery = accountEmail
    ? `?authuser=${encodeURIComponent(accountEmail)}`
    : "";
  return `https://mail.google.com/mail/${authQuery}#all/${encodeURIComponent(
    threadId
  )}`;
}
