# Changelog

## 0.5.0-beta.19

- Restore the settings list's scroll position and keyboard focus when returning from quotes or reading preferences. Keep separate scroll positions for collection notebooks and series review.
- Distinguish folder scanning from full-library search in the sidebar.
- Present backup export and restore as separate actions with progress feedback and room to wrap in small windows.

## 0.5.0-beta.18

- Lower the native window minimum from 960×640 to 480×360, allowing compact reading windows.
- Limit enlarged interfaces to a usable logical viewport as a window shrinks, restoring the requested zoom when space returns. Keep zoom-out and Ctrl+0 immediately usable.
- Add native Electron regressions for minimum window constraints, small-window menus and settings, navigation and returning to the library, and restoring zoom.
- Compact short-window panel headers and narrow library navigation; let tall shelf filters scroll in short windows so books remain clickable.

## 0.5.0-beta.17

- Rebuild reading tool menus with icons, separate descriptions, measured height and bounded placement; ignore unrelated hidden-library scroll events.
- Adapt TXT and EPUB columns to the actual reading width and font size while preserving the user's column preference and anchored reflow.
- Extend keyboard interface zoom to approximately 50–300%, retaining Ctrl+0 reset.
- Keep compact toolbars usable at narrow widths and show one readable sidebar at a time on compact layouts, restoring both workspaces when space returns.

## 0.5.0-beta.16

- Merge highlights and notes into one annotation view with a thought filter; keep quote collections separate.
- Replace repeated central editing dialogs with source-adjacent thought, collection and bookmark editors. Preserve in-session drafts across navigation and protect cancel, target changes and returning to the library.
- Add collection display choices and an excerpt preview, plus direct highlight recoloring without opening a writing form.
- Correct toolbar selection state, compact action menus, and mutually exclusive deletion confirmation with keyboard focus handling.
- Delete legacy annotation groups atomically while preserving collected quotes. Resolve legacy versions consistently by the latest edit so cleared thoughts do not reappear.
- Prevent offscreen panels from making the reading shell scroll sideways when a field receives focus.

## 0.5.0-beta.15

- Rebuild the reading workspace with independent navigation and appearance sidebars, retained tab positions, and bounded image thumbnails.
- Split appearance into common, layout, fonts and advanced pages; replace native dropdowns with themed, searchable keyboard-accessible popovers.
- Give highlights, personal notes and collected quotes distinct workflows. Update the same anchored annotation instead of creating duplicates, preserve legacy notes in exports, and keep curated quote metadata on repeated collection.
- Apply theme changes without a pagination transaction, with short reduced-motion-aware transitions and unchanged reading anchors.
- Normalize EPUB documents missing a head without shifting existing body CFI indices; rebuild old caches so reader styles can be applied reliably.
- Correct TXT selection offsets for element boundaries so whole-paragraph highlights remain visible and clickable.

## 0.5.0-beta.14

- Connect full-library text search to navigation, show index readiness and retry preparation, and open results at their source chapter.
- Preview EPUB footnotes through Foliate's footnote handler, with keyboard dismissal and navigation to the source.
- Enumerate system fonts, import local font assets, separate CJK and Latin choices, and include assets in library snapshots.
- Add publisher typography mode and independent font, color and spacing overrides, plus named reading presets.
- Add selection lookup, local JSON dictionary import and explicitly requested online English definitions.
- Track active reading time with idempotent session saves and optional remaining-time estimates.
- Add adjustable automatic scrolling for TXT and EPUB, pausing on manual interaction, focus loss and panel changes.

## 0.5.0-beta.13

- Add a library-colored reading theme for TXT, EPUB, controls and native title bars.
- Expand typography choices with CJK font categories, font weight, alignment, word spacing, live preview, numeric inputs and a typography reset.
- Normalize wheel pagination across TXT and EPUB and filter touchpad momentum while preserving zoom and nested scrolling.
- Compare current reader capabilities with Readest, Foliate and KOReader and record the remaining feature priorities.

## 0.5.0-beta.12

- Keep an original-recycling ledger in SQLite and commit completion with book deletion. Preserve recovery protection after failed commits and restrict reads when recovery records cannot be trusted.
- Wait for EPUB document and location readiness with cancellation and a bounded timeout. Surface initial opening errors on the bookshelf so opening can be retried.
- Validate CFI anchors independently of fixed-layout relocation events.
- Clear stale scan actions after refresh failures and provide a reload action.
- Budget SQLite snapshot, restore and rollback paths together, including journal sidecars. Keep deep-profile rollback copies directly in the profile.

## 0.5.0-beta.11

- Recover interrupted original-file recycling and commit library removal only for the verified source.
- Respect declared XHTML media types and resolve EPUB paths with reserved characters consistently.
- Preserve fixed-layout EPUB positions after appearance changes and remove trailing TXT pages after deep-page resize.
- Restore nested library profiles and preserve text input and row selection across asynchronous refreshes.
- Reflect EPUB preparation status at the right entry points and make display covers keyboard-accessible.

## 0.5.0-beta.10

- Verify original file identity before recycling and preserve current reading progress when old sessions finish late.
- Validate backup schema and publication identities before restoring. Clear legacy EPUB completion placeholders.
- Preserve EPUB text, chapter links and reading position across document variants.
- Reflow TXT pagination on window height changes and improve navigation and quote matching.
- Keep scans, imports and indexes consistent across large libraries, cancellations and source changes.
- Relink moved TXT sources, refresh collection membership and keep long reading notes on JSON import.

## 0.5.0-beta.9

- Preserve TXT front matter and recover reading positions using the surrounding text. Ask readers to confirm uncertain matches.
- Compute TXT progress by chapter length and store completion separately from the current reading position.
- Browse reading notes across the books in a collection and return to earlier passages after successive jumps.
- Look up selected names and phrases in notes, highlights and quotes from the current book and its collections.
- Show EPUB illustrations in reading order and offer separate jumps for repeated appearances.
- Run library backup export and restore preparation outside the desktop UI process.

## 0.5.0-beta.8

- Center the home progress star and simplify the quick-command button.
- Remove the display covers' dark edging and animate light along the existing orbits.

## 0.5.0-beta.7

- Restore the shelf's constellation heading and align the management, display, and result controls in its sticky header.

## 0.5.0-beta.6

- Replace the book cover ribbon with a glow that respects reduced motion, and keep shelf filters visible while scrolling.
- Add a keyboard-friendly EPUB image viewer with fit, original size, zoom, and links back to referenced illustrations in the text.
- Reveal the current chapter in the contents and use the EPUB engine's proportional seek for accurate progress jumps.

## 0.5.0-beta.5

- Prefill the Windows installer with the previous installation or the local copy linked from an existing Aetherbound shortcut.

## 0.5.0-beta.4

- Use native modal layering and a shared dark palette for book details, quick commands, and other library dialogs.
- Move import progress and results into compact notifications that preserve error recovery.
- Restore the sidebar's light sweep, and keep navigation reachable at small window sizes and high zoom.
- Match the Windows title bar to the current TXT or EPUB reading page and use silver accents for reading tools.

## 0.5.0-beta.3

- Keep explicit unread and finished changes after closing a retained reader.
- Bind quote navigation to the reader session that opens the source book. Preserve edited book labels across re-decoding, cache rebuild, and recovery.
- Rank exact book matches in the command palette and preserve the selected series volume order.
- Support opening TXT and EPUB from Windows and appending saved quotes to Obsidian with a source backlink.

## 0.5.0-beta.2

- Keep the reader, panels, native scrollbars, and EPUB margins consistent when switching to night mode or a book-specific theme.
- Use one window content height to prevent outer scrolling and clipped panels.
- Exercise rapid theme/flow changes, panel reopening, and window resizing for both TXT and EPUB in isolated profiles.

## 0.5.0-beta.1

First public Windows preview.

- TXT and EPUB reading with bookmarks, highlights, notes, quotations, book search, and EPUB image directory.
- Library import, folder scanning, duplicate review, collections, and series organization.
- Night-sky library interface with adjustable crystal collection colors and motion controls.
- Offline x64 Windows installer and ZIP package. Uninstall keeps the user's library profile.

The preview installer is currently unsigned and updates are installed manually. No book files or personal library are included in the release.
