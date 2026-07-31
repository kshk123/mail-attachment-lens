# Mail Attachment Lens

## Product concept
The product is a browser extension for finding attachments across a Gmail
mailbox.

The user searches the mailbox, selects the attachment types they want, and
chooses how the results should be ordered. The extension finds matching
messages, extracts their attachment metadata, filters the attachments, and
presents them as an organized list.

This is a search-driven utility, not a continuously synchronized attachment
library. It does not need to index the entire mailbox before it becomes useful.

## Core workflow
1. The user authorizes Gmail access for searching and reversible Trash actions.
2. The user chooses mailbox or label locations and structured search criteria,
   such as sender and date range.
3. The user selects one or more attachment types, such as images, PDFs,
   documents, spreadsheets, or archives.
4. The extension searches Gmail for matching messages.
5. It traverses the messages' MIME parts and extracts matching attachments.
6. It orders the attachment results by the user's choice.
7. The user can download an attachment, open its original Gmail message, or
   move selected individual messages to Trash and undo that action.

## Result filtering and ordering
Attachment filtering should use both MIME type and filename extension because
email attachment metadata is not always consistent.

Useful ordering options include:

- Newest or oldest message first
- Filename
- File size
- Sender
- Message subject

Useful information for each result includes:

- Filename
- File type
- File size
- Sender
- Message subject
- Message date
- A link to the original email

## Product form
The first version should support both Firefox and Chromium-based browsers,
starting with Firefox and Google Chrome. It should use a full-page extension
interface because a toolbar popup is too small for search controls and a
substantial result list.

The extension should use the official Gmail API rather than scraping or
modifying Gmail's web interface. It can call Gmail directly from the browser;
no hosted application backend is required.

## Browser compatibility
The Firefox and Chrome versions should share the search, attachment-processing,
sorting, storage, and UI code. Browser-specific behavior should be isolated
behind small adapters.

The implementation should:

- Use the cross-browser WebExtensions API surface where possible.
- Avoid relying on Chrome-only APIs.
- Keep browser-specific manifest fields in separate generated manifests or
  build variants.
- Handle Google OAuth separately where Firefox and Chrome require different
  extension IDs, client configuration, or redirect URLs.
- Normalize Promise and callback API differences when necessary.
- Test both packaged builds as part of every release.

Firefox and Chromium are largely compatible at the WebExtensions level, but
their authentication, manifest, background execution, and store-signing
details should not be assumed to be identical.

## Technical approach
### Search
- Translate the user's criteria into a Gmail search query.
- Use the Gmail API to retrieve matching message IDs.
- Paginate through the complete result set.
- Fetch the message structure needed to locate attachment MIME parts.

### Attachment extraction
- Traverse nested MIME parts rather than assuming attachments are direct
  children of a message.
- Match the selected file types using MIME type and filename extension.
- Exclude signature images, tracking pixels, and other inline assets by
  default.
- Fetch attachment contents only when the user requests a preview or download.

### Sorting
- Group attachments by their individual source message.
- Order the message groups and their attachments locally using the user's
  selected order.
- Show search progress while message metadata is still being collected.

### Local state
- Keep authentication and working state in the extension.
- Store only minimal local data needed to resume an interrupted search or cache
  recent results.
- Use IndexedDB if result caching becomes necessary.
- Do not upload or retain email or attachment data on an application server.

## MVP
The first version should support:

- Installable Firefox and Chrome builds from one shared codebase
- Google authentication with Gmail read/modify access
- Structured Gmail mailbox, label, date, sender, and subject filters
- Attachment-type selection
- A paginated or progressively loaded result list
- Ordering by date, filename, size, sender, and subject
- Attachment download
- Opening the source message in Gmail
- Per-email and bulk actions for moving individual messages to Gmail Trash
- Multi-level Undo with selection of the specific messages to restore
- Search progress, cancellation, and useful error states

Previews, bulk downloads, saved searches, and duplicate detection can be added
later if users need them.

## Privacy position
The extension should have a simple privacy model:

- Mailbox searches run only when initiated by the user.
- Gmail data is requested directly from Google's API.
- Attachment contents are fetched only on demand.
- No mailbox data is sent to an application backend.
- Any local cache can be cleared by the user.
- The extension requests the narrowest Gmail permission that supports the
  product.

## Non-goals for the first version
- Building a permanent mirror of the user's mailbox
- Continuously indexing mail in the background
- Providing a cross-device attachment library
- Storing attachment contents
- Running a hosted SaaS backend
- Permanently deleting Gmail messages
- Searching inside the contents of downloaded attachments

## Key risks
Important implementation risks include:

- Google OAuth verification and permission requirements
- Browser-specific OAuth client and redirect configuration
- Differences between Firefox and Chrome extension APIs and manifests
- Separate Firefox Add-ons and Chrome Web Store review processes
- Slow searches across very large result sets
- Gmail API pagination, quotas, and interrupted requests
- Complex and inconsistent MIME structures
- Incorrectly classified attachment types
- Noise from inline images and signature assets
- High memory use when handling large files in the browser

The extension should address these with narrow searches, progressive results,
resumable operations, lazy content fetching, and conservative memory use.

## Suggested roadmap
### Phase 1
Build shared Firefox and Chrome extension shells, browser-specific
authentication adapters, mailbox search, attachment extraction, filtering,
sorting, downloading, source-message links, and reversible Trash actions.

### Phase 2
Improve result quality with inline-asset filtering, previews, saved searches,
and better handling of large result sets.

### Phase 3
Add optional conveniences such as multi-select downloads, ZIP export, duplicate
detection, and support for additional Chromium-based browsers.

## Summary
The product should begin as a local, search-driven extension for Firefox and
Chrome:

1. Search Gmail using criteria chosen by the user.
2. Extract only the desired attachment types from matching messages.
3. Present those attachments in the user's desired order.
4. Fetch file contents only when the user previews or downloads them.
5. Let the user move unwanted source messages to Trash with confirmation and
   Undo, without permanent deletion.

This design directly supports the core use case without requiring a hosted
backend or a full-mailbox indexing system.
