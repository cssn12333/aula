# Changelog

All notable changes to Aula. Versions follow `MAJOR.MINOR.PATCH`; each one is a
[GitHub release](https://github.com/luumlabs/aula/releases) with installers for macOS, Windows and Linux, and installed copies update themselves (except the Linux `.deb`). Release notes in English and Spanish: [`docs/release-notes/`](docs/release-notes).

## [Unreleased]

## [0.2.11] - 2026-12-01

### Performance & Fluidity
- **Smaller bundles, lighter fonts & faster startup** ([#93](https://github.com/luumlabs/aula/pull/93)): cut initial renderer JS by 43.7% (`1,456 KB → 820 KB`), initial CSS by 15.2%, `Message` chunk by 90.9%, and KaTeX fonts by 58.3% (`.woff2` only); lazy-loaded `MathText`, Markdown, 3D scenes and screen-scoped i18n namespaces; trimmed unused browser bundles from `app.asar`; added SWR caching in `useRpc`; deferred non-critical boot work off first paint and eliminated main-thread layout thrashing across desktop and mobile.
- **Zero-dial immutable asset cache on iOS & Android** ([#92](https://github.com/luumlabs/aula/pull/92)): added a persistent 64 MiB on-disk LRU cache for immutable `/assets/*` bundles in `LoopbackForwarder` (iOS) and `native/tsnet/client` (Android) so cold launches and port rotations load the UI without re-dialing over Tailscale.

### Fixed & Hardened
- **Security, data integrity, reliability & Docker shutdown** ([#91](https://github.com/luumlabs/aula/pull/91)): hardened IPC/network/file-access boundaries, added atomic `.bak` recovery and file locks for devices/stores, centralized clean process shutdown, added renderer `ErrorBoundary`, and fixed `aula-server` `SIGTERM` exit handling so `Xvfb` is not killed prematurely.
- **Native iOS, Android & Go `tsnet` stability** ([#92](https://github.com/luumlabs/aula/pull/92)): reduced upstream `IdleConnTimeout` to 45 s (eliminating stale-socket `502` on `POST /rpc`), rejected tagged self-nodes, fixed Windows graceful shutdown & log rotation fallback, added `NWPathMonitor` / `NetworkCallback` handoffs, `WKDownloadDelegate` / `ACTION_CREATE_DOCUMENT` exports, and WebView crash recovery (`webViewWebContentProcessDidTerminate` / `onRenderProcessGone`) with 3-in-30 s cap.
- **Accessibility, multi-host i18n, Windows figure-export cleanup & CI** ([#97](https://github.com/luumlabs/aula/pull/97)): upgraded keyboard navigation, ARIA attributes, focus trapping (`LivePanel`, `Lightbox`), WCAG 1.4.4 pinch-to-zoom, and reduced-motion / `motion-full` overrides; added full Linux desktop host copy alongside Mac, Windows and Server; consolidated duplicated `repairJSON` implementations onto `@engine/base/jsonRepair`; enabled TypeScript `noUnusedLocals` & `noUnusedParameters`; raised Windows isolated figure-session cleanup reserve from 1 s to 4 s; hardened GitHub Actions workflows and updated documentation.

## [0.2.10] - 2026-11-30

### New
- **Model & reasoning picker for every AI provider on desktop and mobile** ([#90](https://github.com/luumlabs/aula/pull/90), [#89](https://github.com/luumlabs/aula/issues/89)): **Settings → Your AI** now exposes model and reasoning selectors across CLI subscriptions (`codex-cli` including `ultra` effort, `claude-cli` aliases and default reasoning, `opencode-cli`), local engines (`lmstudio`, `ollama`, `aula-local` plus full local catalog management), all API providers (with live refresh including `xai`), and custom OpenAI-compatible services. Switching to a model that does not support the previously saved reasoning effort automatically resets reasoning to automatic.
- **Full LM Studio server integration on desktop and mobile** ([#90](https://github.com/luumlabs/aula/pull/90), [#89](https://github.com/luumlabs/aula/issues/89)): configure custom loopback ports (`1024–65535`) and optional API tokens, start/restart/stop LM Studio locally via `lms` (strictly `127.0.0.1`), keep LM Studio reachable and selectable even when 0 models are currently loaded, remotely load/unload installed models (and auto-load on demand before chatting), browse and download GGUF/MLX models with optional quantization and live progress, and tune optional collapsible load presets (*Low memory*, *Balanced*, *High performance*) and parameters (`contextLength`, `evalBatchSize`, `gpuOffload`, `flashAttention`, `offloadKVCacheToGpu`).
- **Opt-in remote AI management per paired device** ([#90](https://github.com/luumlabs/aula/pull/90), [#89](https://github.com/luumlabs/aula/issues/89)): **Settings → Aula on your devices** now offers an explicit **Manage AI** switch per paired device (off by default, synced live to mobile via `/events`). Authorized mobile devices can manage AI providers (keys remain encrypted on the host), LM Studio ports/downloads, and Aula local models while keeping platforms, devices, data export/reset, and local filesystem actions denied.

## [0.2.9] - 2026-11-28

### New
- **Use Aula on Windows as a private Tailscale host for Android, iPhone and iPad** ([#88](https://github.com/luumlabs/aula/pull/88), ref [#87](https://github.com/luumlabs/aula/issues/87)): the Windows installer now bundles the embedded `aula-tsnet.exe` Tailscale component (x64 and ARM64). Turn on **Settings → Aula on your devices** on your Windows PC, sign in to Tailscale and link your phone or tablet with a 6-digit code to use your existing courses, progress and settings directly (`%APPDATA%\Aula`) — no Docker, no second instance, no data migration, no internet exposure, and isolated from any system Tailscale install (`TS_LOGS_DIR` / `XDG_DATA_HOME`).

### Fixed
- **Delete all data now wipes remote access state (`Remote/`)** ([#88](https://github.com/luumlabs/aula/pull/88)): paired device hashes and local Tailscale state are removed when resetting Aula, while staying excluded from exports.
- **Clean Windows sidecar shutdown on quit** ([#88](https://github.com/luumlabs/aula/pull/88)): `aula-tsnet.exe` is guaranteed to exit during `will-quit` so Windows NSIS updates are not blocked by a file lock.
- **Safe remote upload filenames on Windows NTFS** ([#88](https://github.com/luumlabs/aula/pull/88)): strips trailing dots/spaces and neutralizes Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).
- **Release workflow verification step** ([#88](https://github.com/luumlabs/aula/pull/88)): Step 1 verifies SHA-512 digests across all uploaded feeds before Step 2 enforces Ed25519 update signatures.

## [0.2.8] - 2026-11-26

### New
- **«El umbral y el cuaderno» editorial interface** ([#85](https://github.com/luumlabs/aula/pull/85)): centered serif 4-place top bar (`Today · Aula · Courses · Calendar`, with optional collapsible sidebar in *More sections*), new dedicated **Courses** notebook screen with filters and living course icons, open-paper **Today** threshold header with warm architectural light and live stop-motion `AulaMark`, vertical ink-thread plan timeline with animated course icons, notebook margin rule in **Study**, and calm overhead light in **Chat**.
- **«El umbral» app icon, live stop-motion mark and refined paper palette** ([#82](https://github.com/luumlabs/aula/pull/82)): new hand-brushed arch-and-sun icon across macOS (including Icon Composer `Assets.car` light/dark/tinted), Windows, Linux, iOS/iPadOS and Android, precomputed stop-motion frames in `AulaMark` (4 idle, 6 working), and refined warm cotton-paper light and warm charcoal dark tokens.
- **«Mark and ask» inside chat figures** ([#79](https://github.com/luumlabs/aula/pull/79), [#28](https://github.com/luumlabs/aula/issues/28)): diagrams, drawings, labeled figures, maps and 2D chemical structures rendered inside Chat and Tutor replies now support circling, highlighting and annotating parts to ask follow-up questions in the same conversation, preserving untrusted-content provenance.
- **Automatic diagram direction** ([#78](https://github.com/luumlabs/aula/pull/78), [#28](https://github.com/luumlabs/aula/issues/28)): diagrams now default to `direction: "auto"` when omitted, choosing top-down (`tb`) or left-right (`lr`) from the graph's shape (short linear pipelines and overly wide trees go left-to-right; decision flowcharts, balanced trees and long chains stay top-down). Explicit `"tb"` and `"lr"` directions are always preserved.
- **Named molecule library for 2D chemical structures** ([#77](https://github.com/luumlabs/aula/pull/77), [#28](https://github.com/luumlabs/aula/issues/28)): `structure` blocks and the `chemistry` tool now accept ~100 common textbook molecules by name in English or Spanish (for example `glucose` / `glucosa`, `aspirin`, `caffeine`, `acetic acid`, all 20 amino acids, nucleobases and sugars), including inside mixtures and reactions, as well as a `"molecule"` field alias. Every entry is verified against its SMILES, formula and 2D layout.

### Security
- Updated `i18next` to `26.3.4` ([#76](https://github.com/luumlabs/aula/pull/76)).

## [0.2.7] - 2026-11-25

### New
- **Reorganized study interface** ([#62](https://github.com/luumlabs/aula/pull/62)): a three-group sidebar with focus
  mode, study actions in ⌘K, a Settings index, redesigned Today and day screens, five course tabs with one review queue,
  red-pen mistake marking, the tutor beside each exercise, and a chat that opens with what's next.
- **Phone and tablet polish** ([#64](https://github.com/luumlabs/aula/pull/64)): real touch hit areas, pinch-to-zoom on
  plots, iPad layout while typing, iOS system text size, a fitting calculator, swipe-to-close sheets, native-style Back
  navigation, edge-to-edge Android layout, and a working demo mock exam.
- **Save a chart as PNG** from its desktop export menu. Bar, line, area, pie, scatter and histogram charts keep
  their current layout, axes, values, legends and hover readout, including painted overflow. Entrance animations
  appear complete in the image while the live chart continues normally.
- **On a phone or tablet, Aula asks once before sending anything to a third-party AI**, naming the company that will
  receive it (for example Anthropic for answers and OpenAI for transcribing recordings). Your Mac enforces it too: a
  device that hasn't accepted can't start a chat, a course or an AI routine. It asks again if you switch to another
  company, and a model that runs on your own computer needs no notice.
- **Settings → About links to the privacy policy and to help**, on the computer and on your devices.
- **Short written answers can take several lines** for a list or a few steps
  ([#69](https://github.com/luumlabs/aula/issues/69)). With a keyboard, Shift+Enter starts a new line; pasted text
  keeps its line breaks, and the field grows up to six lines before it scrolls. Enter, or Return on a phone, still
  checks, as before. A wrong answer is crossed out line by line. Number, formula and chemistry answers stay on one line.
- **Settings → About ends with a small *Support Aula* section.** Aula is free and open source, with no ads or
  tracking, and nothing you study reaches us; if you'd like to help, a button opens GitHub Sponsors, and a star on
  GitHub or telling your classmates helps too. On the computer, *Help → Support Aula…* leads there. In the iPhone and
  iPad app it appears only with the United States App Store. It replaces the old *Support Aula ♡* link; nothing else
  in Aula asks for donations.

### Changed
- **From a phone or tablet, Aula's live browser opens only your study platforms and their sign-in pages.** Other
  websites, and pages the assistant opens elsewhere, stay on the computer; the device explains why and offers to go
  back to your platform. Embedded tools (LTI) and single sign-on keep working. On the computer nothing changes.
- **The iPhone, iPad and Android apps link to Tailscale's instructions for deleting your Tailscale account** from
  *Sign out of Tailscale*.

### Fixed
- **Creating a course with ChatGPT no longer stops at "Course plan" with "Code Mode is unavailable"**
  ([#66](https://github.com/luumlabs/aula/issues/66)). Codex needs a companion program next to it
  (`codex-code-mode-host`), and the Codex that Aula downloaded didn't have it. Aula now installs OpenAI's complete,
  verified package, and completes an earlier installation by itself the next time it's used, without asking anything.
  If that piece is ever missing anyway, Aula explains what happened instead of showing Codex's raw error.
- **Code written inside a text gets the same card as a code block** ([#67](https://github.com/luumlabs/aula/issues/67)):
  chat and tutor replies, mock-exam questions and options, flashcards, solutions and lessons now show syntax
  highlighting, a copy button, line numbers from three lines, and long lines scroll inside the card instead of spilling
  out. In an exercise you haven't solved yet, a code block hides its output when it would reveal the answer, while
  keeping errors and tracebacks that are part of the question.
- **Speed unit converter label and missing keyboard shortcuts** ([#60](https://github.com/luumlabs/aula/pull/60),
  [#63](https://github.com/luumlabs/aula/pull/63)).
- **Saving a figure with Enter or Space from its menu keeps the current slide open.**
- **The iPhone and iPad demo no longer shows "Open another Aula"**, which did nothing there.
- **A worked example no longer says "Step 0 of 3" before you open it**: it says how many steps it has.
- **Using the computer's menu, tray or notifications no longer moves your phone or tablet to another screen.** Going
  to Today or Settings, Back and Forward, or opening a notification there now changes only the computer's window.

### Mac signing
- **The Mac `.dmg` download is now signed and notarized by Apple too**, not just the app inside it, so macOS can check
  the download itself before opening it, even offline.

## [0.2.6] - 2026-11-16

### New
- **Save a chemical drawing as SVG or PNG** from its export menu in the desktop app. Molecules and reactions keep
  their drawing style, group or guided-step highlighting, and light or dark paper background. Files contain the full
  drawing, independent of zoom, without controls, atom tooltips or answers hidden in an exercise prompt.
- **Save a vector drawing as PNG** from its desktop export menu. The image keeps the visible step, highlighting,
  hand-drawn strokes, hatching, formulas and course language, including content extending outside the original canvas.
  Drawings inside slides retain their inherited typography and proportions.
  Moving drawings capture the frame currently on screen while their clock and transitions continue. Saving does not
  include controls, annotations or content from hidden steps. Additional figure types, student annotations and sending
  a marked image to the tutor remain on the [figure roadmap](https://github.com/luumlabs/aula/issues/28).
- **Save a complete diagram as PNG**, including flowcharts, concept maps, trees, cycles, layers, pyramids, funnels,
  Venn diagrams and mind maps. The image keeps the current layout, visible construction step, labels, formulas and
  emphasis, and includes the full canvas independently of pan and zoom.

### Fixed
- **Importing scanned PDFs no longer stops because the OCR worker is missing a required file.** Desktop installers
  retain all supported OCR core variants and check their packaged contents before building the installer.
- **Retrying a failed question keeps its saved images and documents**, including questions containing only an image.
  The original question, context and files stay intact, and repeated clicks do not send duplicate questions. If a saved
  attachment is unavailable, Aula explains the problem before starting another response.
- **Diagram construction steps keep future shapes hidden**, including their emphasis rings and Venn cutouts.
- **Running out of credit with Claude Code or OpenCode pauses course creation** with *Resume*, the same as with an API
  key. Before, the course ended as done, with failed topics and no way to resume. A number like «line 402» in an error
  message is no longer mistaken for an out-of-credit error.
- **Resuming a course that was stopped while it was being planned no longer duplicates its topics.**
- **Deleting a course while it's being created is safe:** its AI team stops, no hidden folder is left behind, and a
  new course with the same title doesn't inherit its materials or its run.
- **The *Resume* button on the course-creation screen says why it failed** instead of doing nothing, and both buttons
  wait while a request is in progress.
- **Keys and sessions are never saved unencrypted on macOS or Windows.** If the system keychain isn't available (for
  example, after choosing *Deny*), Aula saves and removes nothing until it is, and the sidebar explains what to do.
- **Rolling back a Mac update that doesn't start is safer:** the watchdog can no longer move the previous copy inside
  the broken one.
- **The tools that build the installers** no longer use a version of minimatch with a published advisory
  (GHSA-g3hv-75wg-m249). It was only used while packaging, never inside Aula.

### Mac signing
- **Aula for Mac is now signed with an Apple Developer ID and notarized by Apple.** A downloaded copy opens without
  *Open Anyway* or right-click → *Open*.
- **The first time 0.2.6 opens after an update, macOS asks once for your Mac password for “Aula Safe Storage”**, the
  keychain item that protects your keys and study-platform sessions. Type it and choose *Always Allow*. If you choose
  *Deny*, nothing is lost: your saved keys stay locked, the sidebar shows *Aula can’t open the keychain*, and *Reopen
  Aula* asks again. Your study-platform sessions wait for the keychain's answer, so they aren't dropped meanwhile.
- **Mac copies on 0.2.0 to 0.2.4 still update:** they install the original 0.2.5 first and then 0.2.6. Every release
  from now on carries the published 0.2.5 Mac update files (`Aula-0.2.5-mac.*` and `latest-mac.yml`), checked against
  a pinned manifest. To install by hand, use `Aula-0.2.6-mac.dmg`.

### Docs
- **A new README** that works as a landing page: what Aula is in one line, a short demo loop, the AI tutor, courses,
  notes and mock exams with screenshots in English and Spanish, and how to help. The long sections moved to
  `docs/FEATURES.md` and `docs/INSTALL.md` (and their Spanish versions), and every old link still works. Installing on
  a Mac no longer needs *Open Anyway*.

### Updating
- Windows and Linux: from 0.2.0 or later, Aula updates itself. macOS: 0.2.5 updates to 0.2.6 directly, and 0.2.0 to
  0.2.4 go through 0.2.5 first. From 0.1.x, install this version by hand once (see 0.2.0 below). Windows is still
  unsigned, so SmartScreen may ask the first time you install it by hand.

## [0.2.5] - 2026-11-14

### Added
- **New figures, adapted from [Sketchy](https://github.com/ddkbs/sketchy)** (MIT, by ddkbs; credited in
  `THIRD_PARTY_NOTICES.md`):
  - Diagram shapes: pyramid, funnel, Venn diagrams with 2 or 3 sets and two-sided mind maps. With `build`, the steps
    build the figure up one part at a time. Each step of a walkthrough circles its parts with a red pen, and ← → and Esc
    move through the steps. Comparisons can mark the key difference and what both sides share, and there is an
    analogy mode («es como»).
  - Molecules drawn from SMILES (the new `structure` block): rings, chains, double and triple bonds, cis/trans,
    functional groups detected and shaded, an expanded style, reactions and guided steps. The chemistry tool can draw
    them too.
  - Drawings that move: ready-made objects (block, pulley, car, flask, sun…), geometry marks (angles with the right-angle
    square, measures, braces, axes), smooth curves, hatching, sliders and a clock that move and turn things, and
    step-by-step constructions.
  - **Mark and ask the tutor:** in lessons and practice, circle or highlight part of a diagram, drawing, labeled
    figure, map or structural formula, add a note and ask; the tutor gets the names of the parts you marked. Labeled
    figures also get a guided tour.
  - Maps colour real countries by name (or by a value per country), frame a named region, draw journeys with arrows,
    keep labels from overlapping, and «Where is…?» can ask for countries. Charts handle long category names, highlight
    the bar or point the lesson is about, and label scatter points.

### Fixed
- **The screen no longer flickers** when the window comes back into view.
- **You can select and copy text** in lessons, exercises and the chat, and right-click it: Copy, Look Up, Translate,
  Search (in a mock exam, only Copy). Answer fields don't offer spelling suggestions.
- **Running out of AI credit or reaching a longer usage limit while a course is being created no longer loses it:**
  creation pauses and can be resumed. The message explains the limit and shows when it renews, if known. You can
  study the topics already written in the meantime.
- **Choose the language of a new course** next to its level (or let Aula pick it from your system languages); the
  default is in Settings → General.
- **The system cursor** option is easier to find (Settings → Appearance, and from ⌘K).
- **Stopping a course at an AI limit cancels its other agents and pending questions**, and waits for them before
  offering resume. The recorded reason remains the original quota, budget or provider failure.
- **Older drawings in chats and slides remain visible**, including legacy line aliases and node-based Venn diagrams.
- **Complex figures use bounded layout work**, keeping long chart labels and large drawings responsive.
- **Marked figure text stays course content when sent to the tutor**, including after a retry or a saved conversation
  is reopened; it cannot authorize tools as if the student had typed it.
- **The iOS demonstration includes the licenses for its bundled code and fonts**, including Sketchy's MIT notice.

### Compatibility
- Existing courses continue to open. Aula 0.2.4 cannot display all the new figures, and saving a course with new
  figure fields in that older version can discard those fields. Keep courses that use the new figures in this version
  or newer; keep a backup before opening them in an older version.

### Updating
- **macOS signing transition:** this release keeps Aula's current signing certificate and prepares the updater for a
  future release signed with an Apple Developer ID certificate. **Aula 0.2.5 is not notarized**; the first manual installation still needs *Open
  Anyway*. Copies running 0.2.0 or later update normally; copies running 0.1.x need one manual installation.

## [0.2.4] - 2026-11-13

### Fixed
- **Signing in to Moodle with your university's Microsoft account no longer gets stuck or loops**
  ([#25](https://github.com/luumlabs/aula/issues/25)). It had several causes, all fixed:
  - When Microsoft asked for a passkey (or a security key, face or fingerprint), the sign-in window waited forever:
    Electron has no passkey window on macOS or Linux. Now that step gives up after a few seconds, Microsoft goes back
    to its list of methods, and the window tells you to choose *Other ways to sign in* (an Authenticator code, a text
    message or your password). On Windows, Windows Hello keeps working.
  - When Moodle asked you to accept its site policy or complete your profile right after signing in, Aula closed the
    window two seconds later, and every new attempt closed it again. Now the window stays open until you finish (Aula
    never accepts anything for you). If a step is still pending later, the platform card says so and *Sign in* takes
    you there.
  - A session check that was already running when you opened the window could start a second sign-in behind your back
    and spoil yours. Checks now stop before the sign-in page, never reach Microsoft, and opening the window cancels them.
  - The window now starts at your Moodle's home page. A Moodle saved with its sign-in page used to open on Moodle's
    *You are already logged in* page and never close.
  - Aula recognises your Moodle when it lives on another address of the same university, moves accounts saved with
    `http://` to `https://`, and no longer takes a Moodle guest session for a signed-in one.
  - An error from Moodle right after signing in no longer asks you to sign in again straight away: Aula checks first.
  - When something stops the sign-in, the window says what: a VPN or proxy that sends Microsoft to a private address
    (Aula keeps blocking those, and now names the host), a university that only lets registered devices in, Microsoft's
    loop protection, a step that wants to open another app, or Moodle sending you back to sign in again and again.

### New
- **Aula as a server.** Run Aula without a window on a computer that is always on (a home server, a NAS, a Linux
  container: `ghcr.io/luumlabs/aula-server`, x64 and ARM64) and use it only from your iPad, iPhone or Android phone. It
  joins **your own** Tailscale network (everyone uses their own account) as `aula-server`. The first device you link
  with the code it prints becomes its owner, and sets up the AI, your platform and more devices from there. What only
  makes sense on the server itself (its files, deleting all data, turning remote access off) stays on the server, with
  `aula-server status` and `aula-server link` in its console. See [docs/SERVER.md](docs/SERVER.md).
- **Aula for Android** (`Aula-0.2.4-android.apk`, Android 8 or later, phones and tablets): the same window to your Aula
  as on the iPad and iPhone. It has Tailscale built in (no Tailscale app needed): sign in with your account and it
  finds your Aula, on your Mac or on your server.

### Security
- A device you remove from *Your devices* is cut off at once, also from live updates. Before, a connection it already
  had open kept receiving them, linking codes included.

### The iPhone and iPad app (`native/ios`, source only; it isn't on the App Store yet)
- It finds every Aula on your Tailscale account (your Mac and your server) and lets you choose; *Open another Aula*
  switches. It only lists Aulas of your own Tailscale user.

### Updating
- From 0.2.0 or later, Aula updates itself. From 0.1.x, install this version by hand once (see 0.2.0 below).

## [0.2.3] - 2026-11-11

### New
- **The arch on Today moves in slow motion under the mouse.** The big ink-and-wash arch in Today's greeting stood
  still. While the mouse is over it, its four sheets (the loose wash, the colour, the light and the ink line) drift
  apart, each at its own depth, following the pointer with a long delay, and the light inside does what that hour's
  light does: the dawn sun grows from the ground, the noon sun and the moon rise, the evening sun sinks. When the mouse
  leaves, it settles back just as slowly. No loops; with *Reduce motion* it stays still, and touch doesn't trigger it.

### The project
- **A new short film** at the top of the README, *Nine days.* (1 min 50 s), painted frame by frame by code
  (`scripts/film`), and a README that says what Aula does at a glance.

### Updating
- From 0.2.0, 0.2.1 or 0.2.2, Aula updates itself. From 0.1.x, install this version by hand once (see 0.2.0 below).

## [0.2.2] - 2026-11-11

### New
- **Settings on your iPad and iPhone.** A linked device can now open Settings with the daily-use part: choose among
  the AIs already set up on the Mac (and their model and reasoning level), appearance, language and reminders, *Aula
  always on* with its quiet hours, and what Aula remembers (add, correct, pause, forget one item). They are the
  settings of the Aula on the Mac: a change made on the device changes Aula everywhere. On the iPad the gear is in
  the sidebar; on the iPhone, at the top of Today. API keys and new services, platforms, devices, privacy and data,
  updates and clearing the whole memory stay on the Mac, and the Mac refuses them if a device asks.
- **The icon follows the system's look.** On macOS 26 or later the app icon has its light, dark and tinted looks
  (before, it stayed light in dark mode). Older macOS, Windows and Linux keep the light icon.

### The iPhone and iPad app (`native/ios`, source only; it isn't on the App Store yet)
- The app icon has its light, dark and tinted looks on the Home Screen.
- For the App Store: the listing in English and Spanish (`docs/app-store/listing.md`), the privacy policy
  (`docs/PRIVACY.md`) and a way to take the screenshots from the demo.

### Updating
- From 0.2.0 or 0.2.1, Aula updates itself. From 0.1.x, install this version by hand once (see 0.2.0 below).

## [0.2.1] - 2026-11-11

### Fixed
- Today: the tools at the bottom are drawn on the same hand-painted tiles, each with its own colour, as on the Tools
  screen (they were grey icons on flat tiles).
- Aula on your phone: on Today, the small arch no longer sits on top of the *Ask Aula* button; it is now next to the
  date.

### The iPhone and iPad app (`native/ios`, source only; it isn't on the App Store yet)
- **Try it without a Mac.** The first screen offers *Try it with an example course*: the real interface with the
  example course, served by the app itself from a recording of the real app. Nothing leaves the device and nothing is
  saved.
- The first screen says where to get Aula for Mac, with a button to send the link to the Mac.
- Ready to be sent to the App Store: privacy manifest, permission texts in English and Spanish. `docs/DEVICES.md`
  says what is left for the owner of the Apple account.
- The interface no longer sits under the time and the battery (it was also blurred there on iPadOS 27), and it
  behaves like an app instead of a web page: no zoom with two fingers or a double tap, no long-press menus on links
  and images, and the text of buttons can't be selected.
- Tried on a real iPad from sign-in to studying.

### Updating
- From 0.2.0, Aula updates itself. From 0.1.x, install this version by hand once (see 0.2.0 below).

## [0.2.0] - 2026-11-11

### New
- **Aula on your iPad and iPhone (from a Mac).** *Settings → Aula on your devices*: use Aula from your own iPad or
  iPhone while your courses, the AI and your data stay on the Mac. Aula carries its own Tailscale component (sign in
  once) and each device is linked once with a 6-digit code. On the device, with the Tailscale app connected, open
  `http://aula-mac` in Safari and add it to the Home Screen. The iPad shows the whole app; the iPhone gets bottom tabs
  (Inbox, Aula, Calendar, Today). A device can never read keys, change settings, export or delete. Off by default.
  The source of a native iPhone and iPad app is in `native/ios` (to build with Xcode; it isn't on the App Store).
- **Aula's browser, live.** When a study platform asks you to sign in again, or you want Aula to look at your work,
  Aula shows its browser inside the app, also on the iPad or iPhone. You take control to sign in or do your assignment,
  hand it to Aula so it reads what is on the page and explains your mistakes, and take it back to finish and submit.
  Aula only reads there: it never fills in, submits or takes a test for you, and it never reads password fields.
- **Recordings as course materials.** Audio and video recordings (a lecture, for example) can be materials of a course
  and attachments in the chat. Aula transcribes them from the subtitles next to the file (`.vtt` / `.srt`) or with the
  transcription service of an API key you have added (Groq, OpenAI or Mistral), and a citation opens the recording at
  the minute where it was said, in a player with the transcript beside it.
- **Courses that show things and teach first.** While a course is written, a lesson that is only text is no longer
  accepted: it needs figures (plots, diagrams, charts, drawings, 3D…), no long runs of paragraphs, and the idea
  explained before the first example or question. Courses about real things, with web search on, get real pictures
  from Wikimedia Commons with their author and license. Lessons on functions of two variables get a 3D graph: the 3D
  block now draws surfaces z = f(x, y), curves, points and vectors on axes. Lessons refer to each other by title, and
  the tutor explains a concept before handing over exercises.
- **Aula gets ahead on its own.** With *Aula always on*, when an exam or an assignment is close Aula prepares a short
  review inside the course, or a guide for the assignment, and leaves it in the Inbox. It never does the assignment.
  *Always on* is now one switch; the rest is under *More options*.
- **A simpler Inbox:** All · Unread · Needs you, with what needs you first.
- **Aula's own drawings and a new icon.** Ink-and-wash drawings painted by code: the arch with the light of the hour
  on Today and on the welcome screen, and study objects on empty screens and in the empty chat. The app icon is drawn
  in the same hand. The drifting light behind the cards is gone; the selected row is a brush pass; slides, tables and
  charts are restyled.

### Fixed
- Google Gemini: an API key that isn't valid is now reported as a problem with the key (Google answers it with a
  generic error). Gemini works with an API key; its help says why there is no sign-in with a Google account.
- Windows: saving no longer fails now and then when another program (an antivirus, another Aula process) has the file
  open for an instant, or when two Aula processes (the app and an AI agent's helper) reach for the same course at once.

### Updating from 0.1.x
- **Install 0.2.0 by hand once.** The keys that signed the 0.1.x updates, and the macOS signing certificate, were lost.
  0.2.0 is signed with new ones, so a 0.1.x copy refuses it as an update ("invalid signature"): download 0.2.0 and
  install it over your copy; courses and settings stay. From 0.2.0 on, updates install themselves again. On macOS the
  system asks once more for access to Aula's saved keys.

### Packaging
- The macOS package includes the Tailscale component for *Aula on your devices* (`scripts/release-local.sh` builds it
  and refuses to continue without it).

## [0.1.3] - 2026-11-03

### New
- Settings → Your AI: your own OpenAI-compatible service (for example Venice) lists its models to choose from, with
  *Update the list of models*, so you no longer type the model's exact name (it's optional when adding the service).
  Venice's models come with their name, context, tools, price and reasoning levels; Aula leaves out models that are
  offline or not for text and turns off the system prompt Venice adds by default.
- A *Reasoning* picker under the model for every AI that publishes its levels (Claude Code, ChatGPT, API keys and your
  own service). *Automatic* sends nothing and lets the service decide.

### Fixed
- A course that is still being created but already has topics no longer looks finished: the sidebar says
  "Being created · you can start", the course shows a banner with the progress and *See progress*, and Today uses the
  same words. They go away when the course is done.

## [0.1.2] - 2026-10-30

### Fixed
- Windows: checking for updates no longer writes an electron-updater warning ("disableWebInstaller is set to false…")
  to Aula's log every time. Aula only publishes the full installer.

### Tests
- Unit and end-to-end tests run in GitHub Actions on Linux and Windows, x64 and arm64, for every change to `main` and every pull request, and a manual
  *Platforms* workflow installs the published Windows and Linux installers and checks that they update themselves.

## [0.1.1] - 2026-10-30

### New
- A sun cursor, the same as in the videos: Aula's sun leaves a short comet tail as it moves and a brick ripple when you
  click, with a ring over anything you can press. Settings → Appearance → Cursor switches back to the system pointer.

### Fixed
- "Create document" greys out the kinds a course can't produce yet (no flashcards, exercises or formulas) and says
  why, instead of failing with "Couldn't prepare the document".
- The reader's Aula panel no longer gets stuck on "Reading the document…" when the answer arrives very fast.
- Page citations in the reader's answers, like (p. 2), are real links again and jump to that page.
- The floating Aula button steps aside when a switch sits half under its edge.

## [0.1.0] - 2026-10-28 (early access)

First public version. Aula is a study app for macOS, Windows and Linux, built with Electron, React and TypeScript, and
released under the AGPL-3.0.

### Courses
- Create a course from a topic, an exam or your own materials: PDF, Word, PowerPoint, Excel, EPUB, web pages,
  Markdown, text and code files, photos of notes (OCR), links or pasted text. Aula can also fetch materials from your
  study platform. Three sizes (Quick, Standard, In depth), a choice of lesson style and 12 course languages.
- Courses are built by a team of agents you can watch: readers, a planner that orders topics by prerequisites and exam
  weight, authors working in parallel, a verifier that solves the checkable exercises again without the answer key, and a referee for disagreements.
- A course that hits a usage limit is saved and can be resumed. One that fails explains why and offers *Try again*.
- *Ask Aula for changes* extends or corrects a course, and changes can be undone.

### Studying
- Lessons step by step, free to explore or just to read, with typeset math and chemistry, graphs with sliders, labeled
  diagrams, 3D molecules and solids, simulations, maps, flowcharts and slides. Lessons can be read aloud.
- Practice with 16 answer types, most of them checked exactly by Aula's own engine (open answers are graded against a
  rubric), with explanations for common mistakes. Language courses check
  accents and spelling. Missed exercises come back on a schedule from a mistakes notebook.
- Flashcards with FSRS spaced repetition, timed mock exams shaped like the real one, and a *Today* plan across all
  courses, ordered by what raises your grade most.

### Chat and tutor
- A chat that knows your courses and calendar, shows each step as it works and asks before changing anything.
- Quizzes and flashcards inside the chat, answers that cite your materials, @mentions, attachments, queued messages and
  *Continue* for answers cut off midway.
- A tutor next to every exercise that gives hints without giving the answer away.

### Study platforms
- Canvas, Moodle, Blackboard, Google Classroom, Brightspace, Schoology, Microsoft Teams, Sakai, itslearning, Open edX
  or any class website, signed in once in Aula's own browser (cookies encrypted on disk). School single sign-on in a
  pop-up window works.
- Read-only: Aula blocks anything that could submit work, start a quiz, delete, pay or log you out, and never types
  your password.

### AI providers
- A Claude (Pro or Max) or ChatGPT (Plus or Pro) subscription, a free model on your computer (the official `llama.cpp`
  server and a verified model, downloaded on demand), Ollama, LM Studio, or an API key from Anthropic, OpenAI, Google
  Gemini, OpenRouter, DeepSeek, Mistral, Groq, xAI, Xiaomi MiMo, OpenCode Zen or any OpenAI-compatible service.
- Daily spending cap for API keys. Works behind a school or company proxy.

### Everything else
- Calendar with month, week and agenda views, events typed in plain words (with repeats), `.ics` subscriptions, import and export, and *Prepare for this exam*.
- 12 tools (calculator, grapher, periodic table, chemistry, 3D molecules, units, Pomodoro timer, statistics,
  matrices, geometry, physics simulations, formulas and constants).
- Statistics, 16 achievements, printable documents (study guide, summary, cheat sheet, flashcards, practice exam,
  slides) as PDF, Word or Markdown, and a reader for PDFs and photos with highlights and notes.
- *Aula always on*: morning summary, platform checks, reminders and a weekly summary in the Inbox, with a daily budget.
- Memory you can see and edit in *Settings → What Aula remembers*, search with Ctrl/⌘ K, and export or delete all your data from
  Settings.
- Interface in English and Spanish, light and dark mode, hand-drawn illustrations and a brush-painted app icon.

### Reliability
- Files are written atomically (temporary file, flush, rename) with a backup copy. A damaged settings, progress,
  memory or course file is read from its backup and set aside instead of being replaced with an empty one.
- PDF reading and OCR run in a background process, and the window reloads itself if the interface crashes.
- Automatic updates on macOS, Windows and the Linux AppImage: Aula checks GitHub releases, downloads in the background, verifies the update's signature
  and SHA-512, and installs when you restart or quit. On macOS it uses its own installer, which checks the new app's
  signature and rolls back if the new version doesn't start. A failed version isn't retried in a loop.

### Security
- Sandboxed, context-isolated renderer with a strict CSP. IPC only answers the app's own page, navigation and new
  windows are locked to the app, and external links open in your browser (http and https only).
- Electron fuses: no `NODE_OPTIONS` or `--inspect`, the app only loads from its integrity-checked archive, and cookies
  are encrypted on disk.
- API keys, platform sessions and private calendar links are encrypted with the system keychain. The app ships with
  no keys inside.
- Course archives are imported with size limits, and course files are only served from their own folders.

### Not yet
Running SQL and JavaScript answers to check them, search by meaning (search is by keywords), dictation, a second
grading opinion for open answers, and interface languages other than English and Spanish.

### Known limitations
- The macOS build isn't notarized and the Windows installer isn't code-signed yet, so the first launch needs *Open
  Anyway* (macOS) or *Run anyway* (Windows).
- The Linux `.deb` doesn't update itself: download the new `.deb` from the releases. The AppImage does update itself.
- On Linux without a keyring (GNOME Keyring or KWallet), keys are stored unencrypted with `0600` permissions, and
  *Settings → About* says so.
- AI-written content can contain mistakes even after it's verified. Check what matters against your teacher's
  materials.

[0.1.3]: https://github.com/luumlabs/aula/releases/tag/v0.1.3
[0.1.2]: https://github.com/luumlabs/aula/releases/tag/v0.1.2
[0.1.1]: https://github.com/luumlabs/aula/releases/tag/v0.1.1
[0.1.0]: https://github.com/luumlabs/aula/releases/tag/v0.1.0
