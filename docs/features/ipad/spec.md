# iPad (phone app)

## Purpose

nox on an iPad today is the iPhone app blown up: `supportsTablet` is off, so
iPadOS runs it in a phone-sized window scaled to fill the screen, in portrait
only. Text is large and soft, a keyboard cover forces you to turn the iPad,
and Split View is not offered. This makes the same app a real iPad app,
without turning it into a different one.

## Behaviour

nox stays one column: a timeline is read top to bottom, one post after
another, on an iPad as on a phone. What changes is that the column has a
readable width, the system chrome is the iPad's own, and the app follows the
iPad's orientation and window size.

- **One column, readable width.** Timelines, threads, profiles, search
  results, notifications and messages are drawn in a column at most 640pt
  wide, centred. The space either side is the screen's background, not
  panels. Lines of text stay about as long as on a phone.
- **Native tab bar.** The four tabs (Home, Search, Messages, Alerts) are the
  platform's own tab bar, which iPadOS draws at the top of the screen. The
  account button stays at the right of the header.
- **Same navigation.** A post, a profile or a hashtag opens by pushing a
  screen, as on the phone. No list beside a detail.
- **Sheets.** The list of who reacted, a half-height sheet on the phone,
  opens as the iPad's centred form sheet, which the system does by itself.
  Compose is pushed like any screen, as on the phone, with its fields in the
  column.
- **Every orientation, every window size.** On iPad the app turns with the
  device and works in Split View and Slide Over. When its window is phone
  width (Slide Over, a third of the screen), it looks exactly like the phone
  app, because it is the same layout below 640pt.
- **Hardware keyboard.** In Compose, ⌘↩ posts, the same as tapping Post.
- **Pictures.** An image in a post is no wider than the column. The full-
  screen viewer fills the screen, as on the phone.
- iPhones stay portrait only. Android is unchanged; a tablet gets the same
  640pt column as a side effect, and nothing else.

### Wireframes

iPad, landscape, Home tab (also the shape of every list screen):

```
+--------------------------------------------------------------------------+
|                    [ Home ]  Search  Messages  Alerts            IPAD-2  |
|  Home                                                   (account) IPAD-2 |
|                                                                          |
|                +----------- column, max 640pt ----------+         IPAD-1 |
|                | avatar  Name  @nip05            12:04  |                |
|                | post text, wrapped at the column width |                |
|                | [image, no wider than the column]      |         IPAD-6 |
|                | reply  repost  like  react  zap  ...   |                |
|                |----------------------------------------|                |
|                | avatar  Name  @nip05            12:01  |                |
|                | ...                                    |                |
|                +----------------------------------------+                |
|                                                     (✎ new note) IPAD-1 |
+--------------------------------------------------------------------------+
```

iPad, a post opened from Home (pushed, not beside the list):

```
+--------------------------------------------------------------------------+
|  < Home                       Thread                              IPAD-3 |
|                +----------------------------------------+         IPAD-1 |
|                | the post                               |                |
|                | replies, threaded                      |                |
|                +----------------------------------------+                |
+--------------------------------------------------------------------------+
```

iPad, Compose (pushed):

```
+--------------------------------------------------------------------------+
|  < Home                      New note                       Post  IPAD-3 |
|                +----------------------------------------+         IPAD-1 |
|                | text                                   |                |
|                | [Add image]                            |                |
|                +----------------------------------------+                |
|                                    (⌘↩ posts, no visible hint)   IPAD-7 |
+--------------------------------------------------------------------------+
```

iPad, who reacted (a sheet on the phone):

```
+--------------------------------------------------------------------------+
|            +----------------------------------------------+       IPAD-4 |
|            | Reactions                                    |              |
|            | avatar  Name   ♥                             |              |
|            +----------------------------------------------+              |
|     (the screen behind, dimmed)                                          |
+--------------------------------------------------------------------------+
```

iPad, nox in Slide Over or a narrow Split View window: the phone layout,
unchanged (IPAD-5).

## Acceptance

- IPAD-1: On an iPad, in either orientation, the timeline, thread, profile,
  search, notifications, messages, chat and compose screens draw their
  content in one centred column no wider than 640pt; the ✎ button sits at the column's
  bottom-right corner, not the screen's.
- IPAD-2: On an iPad the tabs are the system tab bar, at the top on iPadOS 18
  and later, with the same four tabs and the account button in the header.
- IPAD-3: Opening a post, profile or hashtag on an iPad pushes a screen with
  a back button, the same as on an iPhone; no screen shows a list and a
  detail side by side.
- IPAD-4: The list of who reacted, a sheet on the iPhone, appears as the
  system's centred form sheet on the iPad, and can be dismissed the system's
  way.
- IPAD-5: The app supports all four orientations on iPad and runs in Split
  View and Slide Over; in a window narrower than 640pt it is laid out exactly
  as on an iPhone. iPhones remain portrait only.
- IPAD-6: An image or video in a post is never wider than the column.
- IPAD-7: With a hardware keyboard, ⌘↩ in Compose posts the note when Post is
  enabled, and does nothing when it is not.
- IPAD-8: The App Store build declares iPad support (`supportsTablet: true`)
  and ships iPad screenshots; the iPhone screens and behaviour are unchanged.

## Not doing

- Two or more columns: a list beside a detail, a deck of timelines, a
  sidebar of tabs. nox is one fast column (product direction); a wide screen
  gets a comfortable column, not more of them.
- A sidebar in place of the tab bar: four tabs fit a tab bar, and iPadOS's
  own tab bar is what other iPad apps use.
- Mac Catalyst or "Designed for iPad" on the Mac: the Mac has the desktop app.
- Keyboard shortcuts beyond ⌘↩ (j/k to move, r to reply): later, if asked.
- Pointer hover effects: the system's default highlight on buttons is enough.
- Android tablet layouts beyond the column width.

## Open

- Column width: 640pt, or wider (720pt) for images? 640pt keeps lines near
  phone length.
- Should the iPad build go out with the next TestFlight, or only once someone
  has used it on an iPad for a few days?
- App Store: iPad screenshots (13-inch) are required once `supportsTablet` is
  on. Who takes them, and on which device or simulator?
