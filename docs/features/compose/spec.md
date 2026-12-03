# Compose (phone app)

## Purpose

Writing a post from the phone. The web composer can attach an image; the
phone app could not, so a picture could only be shared by pasting a link
someone else had already uploaded.

## Behaviour

- The Compose screen opens from the ✎ button on the timeline and on every
  profile, or from a post's Quote. The ✎ button shows only when you are
  signed in with a key.
- It has the text, an optional content warning with a reason, and, when
  quoting, the quoted post with a ✕ to drop it.
- **Add image** opens the system photo picker, limited to images. One image
  per post; picking again replaces it.
- The picked image shows as a thumbnail with a ✕ to remove it.
- On **Post**, the image is uploaded first, to the same host and in the same
  way as on the web (`nostrcheck.me`, NIP-96 with a NIP-98 authorisation
  signed by your key). The button shows progress while it uploads and posts.
- The post's text is the words, then the image's URL, each on its own line,
  then the quoted post: the same layout the web composer writes.
- A post may be only an image, with no words.
- If the upload or every relay fails, the screen stays open with the words and
  the image still there, and says what failed. Nothing is posted without its
  image.

## Acceptance

- COMPOSE-1: A note with words, a quote, or an image can be posted; with none
  of them, Post is disabled.
- COMPOSE-2: When no relay accepts the post, the screen stays open with
  everything that was entered, and names the relays and their reasons.
- COMPOSE-3: A content warning, when switched on, is written as a NIP-36 tag
  with the reason given, the same tags the web writes.
- COMPOSE-4: Add image opens the photo picker for images only; the picked
  image is shown as a thumbnail and can be removed before posting.
- COMPOSE-5: Posting with an image uploads it with a NIP-98 authorisation for
  the upload URL and `POST`, signed by the session's key, and the published
  note's content is the words, a blank line, then the image URL; with a quote,
  the quote follows as on the web.
- COMPOSE-6: When the upload fails, nothing is published, and the words and
  the image stay on the screen with the reason shown.
- COMPOSE-7: Signed in with a key, the ✎ button is on the timeline right
  after the app opens, without first visiting another screen.
- COMPOSE-8: Signed in with a key, the ✎ button is on every profile screen,
  your own and other people's, and opens a new note.

## Not doing

- More than one image, and video: the web composer takes one image too.
- Taking a photo with the camera: the photo picker covers it once the photo
  is taken.
- Choosing a media server: the web has none to choose either.
- `imeta` tags: the web composer does not write them; both start together if
  that changes.
- Cropping or resizing before upload.

## Open

- None.
