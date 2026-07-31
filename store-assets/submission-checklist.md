# Chrome publication checklist

## Package

- [x] Confirm the final product name: Mail Attachment Lens.
- [ ] Run `npm test`, `npm run typecheck`, and `npm run zip`.
- [ ] Inspect the ZIP and confirm `manifest.json` is at its root.
- [ ] Confirm the manifest contains the production OAuth client ID.
- [ ] Load the exact production output and complete the release smoke test.

## Chrome Web Store

- [ ] Register or select the Chrome Web Store developer account.
- [ ] Create the item and upload the ZIP.
- [ ] Confirm the assigned Chrome Web Store item ID.
- [ ] If the store ID differs from the OAuth client's Item ID, create or update
      the Chrome Extension OAuth client for the store ID, rebuild, and upload a
      higher extension version before review.
- [ ] Paste the copy from `listing.md`.
- [ ] Upload the 128×128 icon.
- [ ] Upload at least one real 1280×800 screenshot from a test mailbox.
- [ ] Complete the Privacy practices declarations from `listing.md`.
- [ ] Add the public privacy-policy URL.
- [ ] Choose visibility and regions under Distribution.
- [ ] Select deferred publishing when submitting for review.

## Google OAuth

- [ ] Publish OAuth branding with the same app name used by the extension.
- [ ] Add a publicly accessible homepage, privacy policy, and support email.
- [ ] Keep the homepage and privacy policy on the same verified domain.
- [ ] Declare only `https://www.googleapis.com/auth/gmail.modify`.
- [ ] Submit the restricted-scope justification from `listing.md`.
- [ ] Record a review video showing authorization, search, attachment download,
      move to Trash, selective Undo, and that Gmail data stays in the browser.
- [ ] Submit restricted-scope verification after branding is published.
- [ ] State clearly that the extension has no developer-operated backend; this
      affects whether a third-party security assessment is required.

## Required owner decisions

- [x] Host the homepage and privacy policy with GitHub Pages.
- [ ] Support email or support URL
- [ ] Public, unlisted, or private initial distribution
