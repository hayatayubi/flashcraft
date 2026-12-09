# Flashcraft

A flashcard app for macOS. Make decks, add cards and study them with spaced repetition. It runs on your Mac with no account and no internet connection.

## What it does

- Decks and cards, with folders (and folders inside folders) to keep a course together, e.g. Microbio → Presentation 1–9
- Revision mixes: study a whole folder at once, or tick the decks you want and they're shuffled together
- Study sessions with spaced repetition (rate each card again, hard, medium or easy). Cards you get wrong come back later in the session.
- Type your answer if you like. Small spelling slips count as "almost", with the difference highlighted.
- Right-click a misspelt word while writing cards to see spelling suggestions
- Each card has a mastery level from New to Mastered, and every deck and folder shows how much of it you've mastered
- A daily goal, a study streak, and a short summary after each session showing which cards moved up
- Optional pictures on cards
- Five accent colours: Blossom, Tide, Sprout, Ember and Graphite. Your choice is remembered.
- Your decks stay on your Mac in `~/Library/Application Support/Flashcraft/`, and updates keep them

## Install

1. Download **[Flashcraft.dmg](https://github.com/hayatayubi/flashcraft/releases/latest)**.
2. Open it and drag Flashcraft into Applications.

The app is signed and notarised, and it's a universal build, so it runs on Apple Silicon and Intel Macs.

## Updates

From version 1.3.0, Flashcraft checks for new versions when it opens and every few hours. A new version downloads in the background, then Flashcraft asks whether to restart now or install it the next time you quit. You can also choose **Flashcraft → Check for Updates…**. Older versions don't have this, so anyone on 1.2 or earlier needs to download 1.3.0 once by hand.

## Running from source

```bash
npm install
npm run electron:dev
```

This builds the Vite frontend and starts Electron.

## Building the Mac app

```bash
npm run dist:mac
```

That writes these files to `release/`:

- `Flashcraft.dmg`, the download for new users
- `Flashcraft-<version>-mac.zip` and `latest-mac.yml`, which the built-in updater uses

It's a universal build signed with the "Developer ID Application: Hayat Butt (8F3LX4N5DM)" certificate, and both the app and the DMG are notarised and stapled. Notarisation uses the `focuslist-notary` keychain profile (override with `APPLE_KEYCHAIN_PROFILE=...`).

To release, create a GitHub release tagged `v<version>` and attach all three files plus the `.blockmap` files. The updater reads the latest release, so all of them need to be there.

## Project layout

- `src/`: React frontend (Vite and TypeScript)
- `server/`: small Express server that stores decks as JSON. It's bundled into the Electron app.
- `electron/`: Electron main process. It starts the server, opens the window and checks for updates.
- `scripts/`: the DMG notarisation step
- `design/`: HTML mock-ups of the interface
- `build/`: the icon source (`icon.svg`) and `render-icons.mjs` to regenerate the icon set
- `public/`: static assets

## Changing the icon

1. Edit `build/icon.svg`
2. Run `node build/render-icons.mjs && iconutil -c icns build/icon.iconset -o build/icon.icns`
3. Run `npm run dist:mac`

If macOS keeps showing the old icon, run `killall Dock && killall Finder`.
