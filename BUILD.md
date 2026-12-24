# Building Ownora installers

Ownora is an Electron app. Version 0.2.1. There is no code signing set up yet.

## What this PC can build

This PC runs Windows 11 with Node.js 22.

- Windows installer (NSIS, x64): done. Run `npm run dist:win`. Output: `dist/Ownora Setup 0.2.1.exe` (about 116 MB). The unpacked app is in `dist/win-unpacked/`.
- Unpacked app for quick testing: `npm run pack`, then run `dist/win-unpacked/Ownora.exe`.

## What needs a Mac

- macOS builds (DMG and ZIP, x64 and arm64). Electron cannot build for macOS on Windows. You need a Mac, or a CI runner on macOS.
- Apple code signing and notarization. Without them, macOS users see a "cannot be opened" warning. You need an Apple Developer account and a signing certificate.

## What needs Linux (or CI)

- Linux builds (AppImage and DEB, x64). This PC has WSL, but Node.js is not installed in it, so the build cannot run here today. Install Node.js in WSL, or use a Linux CI runner, then run `npm run dist:linux`.
- A Linux icon and category are already set in `electron-builder.yml`.

## Continuous integration

macOS and Linux installers are built in GitHub Actions, because this PC can only build Windows.

- Workflow file: `.github/workflows/build-mac-linux.yml`.
- Runs on `workflow_dispatch` (manual) and on pushes of tags starting with `v`.
- Jobs: `build-macos` on `macos-latest`, `build-linux` on `ubuntu-latest`.
- Artifacts are uploaded as `ownora-macos` and `ownora-linux`.
- Code signing is optional. Add the listed secrets to enable signing and notarization. With no secrets, the build is unsigned.

## Commands

| Command | What it does |
| --- | --- |
| `npm run pack` | Build an unpacked app for testing. |
| `npm run dist:win` | Build the Windows NSIS installer. |
| `npm run dist:mac` | Build macOS DMG and ZIP. Needs macOS. |
| `npm run dist:linux` | Build Linux AppImage and DEB. Needs Linux. |
| `npm run dist` | Build for the current operating system. |

## Files

- `electron-builder.yml` holds the build settings, targets, icons and installer options.
- `build/icon.png` is the 1024x1024 source icon.
- `build/icon.ico` is the Windows icon.
- `build/` is the build resources folder.

## Before a public release

1. Add a code signing certificate for Windows. Unsigned installers trigger SmartScreen warnings.
2. Add Apple signing and notarization for macOS.
3. Decide on an auto-update server, or ship manual updates only.
4. Set the app version in `package.json` before each release. The installer file name uses it.
5. Add a license file if you want a clear legal text. Today the app is marked `"license": "UNLICENSED"`.

## Notes

- The app has no runtime dependencies, so the installer size is mostly Electron itself.
- The tray icon (`renderer/tray.png`) is bundled inside `asar` automatically on Windows, macOS, and Linux via `renderer/**/*` in `electron-builder.yml`.
- Call audio capture is Windows only; OS-level screen-share capture protection (`setContentProtection`) works on Windows 10 (2004+)/11 and macOS (not exposed by Electron on Linux).
- Taskbar/Dock hiding (`skipTaskbar` + `app.dock.hide()` on macOS) and the system tray icon work across Windows, macOS, and Linux (Linux taskbar hide depends on the window manager).
- The installer is not signed, so Windows SmartScreen may warn on first run.
