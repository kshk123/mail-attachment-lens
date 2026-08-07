# Mail Attachment Lens

A local browser extension that turns Gmail attachments into a sortable file
list, downloads requested files, and moves unwanted source emails to Trash with
selective Undo.

![Mail Attachment Lens demo](store-assets/video/mail-attachment-lens-demo.gif)

Install it from the
[Chrome Web Store](https://chromewebstore.google.com/detail/mail-attachment-lens/dkhihfhcobnmoeaagcndaccmojdpomfe)
or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/mail-attachment-lens/).

Chrome and Firefox share the search, extraction, filtering, sorting, storage,
and UI code, with separate authentication adapters and browser builds.

## Current functionality

- Full-page extension interface
- Checkbox selection for Gmail mailboxes, categories, and custom labels
- Structured date-range, sender, and subject filters
- PDF, image, document, spreadsheet, presentation, and archive filters
- Recursive MIME attachment extraction
- Inline-attachment exclusion by default
- Progressive multi-page Gmail searches with transient-error retries
- Search cancellation, resumable interrupted searches, and message limits
- Ordering by date, filename, size, sender, or subject
- Results grouped by their individual source email
- On-demand attachment downloads
- Links to the original Gmail thread in the authenticated Gmail account
- Per-email Trash actions plus a fixed bulk bar with range selection and Clear
- Multi-level Undo with a chooser for restoring specific trashed emails
- No permanent-deletion capability
- No application backend

## Requirements

- Node.js 20.19.x, or Node.js 22.12 or newer
- npm
- A Google Cloud project with the Gmail API enabled
- A Chrome Extension OAuth client
- A Google account configured as a test user while the OAuth app is in testing

## Google OAuth setup

1. Create or select a dedicated Google Cloud project.
2. Enable the Gmail API.
3. Configure the OAuth consent screen.
4. Add `https://www.googleapis.com/auth/gmail.modify` to the requested
   scopes.
5. Add the Gmail account used for development as a test user.
6. Build and load the extension once to obtain its Chrome extension ID.
7. Create a **Chrome Extension** OAuth client for that extension ID.
8. Copy `.env.example` to `.env` and replace the example value:

   ```text
   WXT_GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
   ```

9. Rebuild and reload the extension.

For a stable unpacked extension ID during OAuth setup, add a fixed extension
`key` to the development manifest configuration or use the ID assigned to the
packed/store build. Do not commit private development configuration.

## Development

Install dependencies:

```bash
npm install
```

Start Chrome with the development extension:

```bash
npm run dev
```

OAuth client IDs are tied to a Chrome extension ID. For the initial OAuth
setup, prefer loading the production output from `.output/chrome-mv3/`
manually so its path, and therefore its unpacked extension ID, remains stable.
The WXT development runner uses a different output directory unless a fixed
manifest key is configured.

Create a production Chrome build:

```bash
npm run build
```

The unpacked build is written to:

```text
.output/chrome-mv3/
```

Run validation:

```bash
npm test
npm run typecheck
npm run build
```

## How searches work

The extension translates the selected mailbox/label, date, sender, and subject
filters into a Gmail query. It appends `has:attachment`, pages through matching
message IDs, and retrieves each message's MIME structure. It recursively
extracts attachments, applies MIME/filename filtering, groups attachments by
their individual source email, and orders the results locally.

Attachment bytes are fetched only when Download is selected. Gmail data is not
sent to an application server. When the user explicitly confirms a Trash
action, the extension moves the selected individual messages to Gmail Trash.
Undo removes the Trash label and reapplies the message's saved original labels.
The extension does not permanently delete messages.

## Support

For help or to report a problem, open an issue in the
[GitHub issue tracker](https://github.com/kshk123/mail-attachment-lens/issues).

## OAuth publication note

`gmail.modify` is a restricted Google OAuth scope. Development with configured
test users can proceed before verification, but a public release requires
Google's restricted-scope review. The local-only architecture and absence of an
application backend should be documented clearly during that process. The
requested scope permits more Gmail operations than this extension exposes; the
product uses it only for searching/reading messages, downloading requested
attachments, and moving messages to or from Trash.
