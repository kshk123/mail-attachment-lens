# Chrome Web Store listing

## Product name

Mail Attachment Lens

## Summary

Turn email attachments into a sortable file list. Use simple filters. Download
files and move unwanted emails to Trash.

## Detailed description

Turn email attachments into a sortable file list. Filter by type, sender,
subject, or date. Download files and move unwanted emails to Trash.

Mail Attachment Lens gives you an attachment-first view of your Gmail mailbox.
Instead of opening conversations one by one, choose what you need and see
matching files grouped by email.

Features:

- Search all mail, standard Gmail folders, or your own labels
- Find PDFs, images, documents, spreadsheets, presentations, and archives
- Sort results by date, filename, size, sender, or subject
- Move individual or selected emails to Gmail Trash
- Restore specific emails with selective Undo
- Download attachments only when you request them
- Open the original conversation in the correct Gmail account

Messages are moved to Gmail Trash and are never permanently deleted by the
extension.

Privacy:

Mail Attachment Lens runs locally in your browser and has no
developer-operated backend. Gmail data is not sent to the developer. Attachment
contents are retrieved only when you request a download.

Gmail message IDs needed for Undo are stored temporarily in Chrome's
extension-only local storage on your device and expire after seven days. They
are not synchronized or sent to the developer.

Mail Attachment Lens is an independent extension and is not affiliated with or
endorsed by Google.

## Category

Productivity

## Language

English

## Single purpose

Help users find, download, and clean up Gmail attachments and their source
emails.

## Permission justifications

### identity

Authenticates the user with Google and obtains the OAuth access token required
to call the Gmail API. The extension never receives the user's Google
password.

### storage

Stores the dashboard tab reference for the current browser session, the OAuth
scope-migration version, and Gmail message IDs for the Undo feature. Undo
history is limited to 20 recent Trash actions and expires after seven days.
Search results and attachment contents are not persisted.

### Host permission: https://gmail.googleapis.com/*

Connects only to Google's official Gmail API over HTTPS to search messages,
read attachment metadata, download user-selected files, and perform explicit
Trash or restore actions.

### OAuth scope: gmail.modify

Provides the Gmail read access needed to search messages and retrieve requested
attachments, plus the write access needed to move messages to or from Gmail
Trash. A narrower Gmail scope cannot support both parts of the disclosed
feature set. The extension does not send email or permanently delete messages.

## Privacy practices answers

The extension handles these user-data categories:

- Personally identifiable information: the signed-in Gmail address and message
  sender information
- Authentication information: a short-lived OAuth access token managed by
  Chrome Identity
- Personal communications: Gmail message subjects, sender metadata, attachment
  metadata, and user-requested attachment contents

Data-use declarations:

- Data is used only for the extension's single purpose.
- Data is not sold or transferred for unrelated purposes.
- Data is not used for advertising or creditworthiness.
- Humans are not allowed to read user data.
- Gmail data is transmitted only between the extension and Google's Gmail API
  over HTTPS.
- The extension does not use remote code.

## Required URLs

- Homepage: `https://<github-user-or-org>.github.io/<repository>/`
- Privacy policy:
  `https://<github-user-or-org>.github.io/<repository>/privacy/`
- Support: `https://github.com/<github-user-or-org>/<repository>/issues`

## Graphic assets

- Store icon: `public/icons/icon-128.png`
- Screenshot 1: search filters and attachment results, 1280×800
- Screenshot 2: individual and bulk Trash controls, 1280×800
- Screenshot 3: selective Undo dialog, 1280×800
- Small promotional tile: create from the approved logo if requested by the
  dashboard
- Marquee promotional tile: optional
- Promotional video: add only if requested or useful
