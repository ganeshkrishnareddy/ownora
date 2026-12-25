<div align="center">

<img src="site/assets/logo.svg" alt="Ownora logo" width="84" height="84" />

# Ownora

**Your private, local-first AI interview helper — zero cloud, zero subscriptions, zero ads.**

Built in India for global candidates. Your resume stays on your PC — powered by Ollama or any OpenAI-compatible local server.

[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0f5a43?style=flat-square)](#cross-platform-support)
[![Price](https://img.shields.io/badge/price-Free%20%240%20Forever-136a4f?style=flat-square)](#why-ownora)
[![Privacy](https://img.shields.io/badge/cloud%20uploads-Zero-0a3e2f?style=flat-square)](#privacy--security)
[![Website](https://img.shields.io/badge/website-ownora.online-0f5a43?style=flat-square)](https://ownora.online)
[![Support](https://img.shields.io/badge/Buy%20me%20a%20coffee-Support-ffdd00?style=flat-square&logo=buymeacoffee&logoColor=17201a)](https://buymeacoffee.com/pganeshkrik)

[Website](https://ownora.online) · [Download Windows (.exe)](https://github.com/ganeshkrishnareddy/ownora/releases/download/v0.2.2/Ownora.Setup.0.2.2.exe) · [Watch Demo Video](https://ownora.online/assets/ownora-demo.mp4) · [Report a Bug](https://github.com/ganeshkrishnareddy/ownora/issues) · [⭐ Star this Repo](https://github.com/ganeshkrishnareddy/ownora)


<a href="https://www.producthunt.com/products/ownora?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-ownora" target="_blank" rel="noopener noreferrer"><img alt="Ownora - Free AI mock interviews that run on your own computer | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1382333&amp;theme=light&amp;t=1798205112545"></a>

<br />

<img src="site/assets/screenshots/coach.png" alt="Ownora Coach tab with green logo, Share-hide ON, Mini-HUD toggle, instant filler openers, and resume-backed answer" width="380" />

</div>

---

## Why Ownora?

Most AI interview assistants charge **$25–$80/month** or credit packs and upload your resume, audio, and screen to remote servers. **Ownora flips that model:**

| Capability | Ownora (Local) | Typical Paid Cloud Tools |
| --- | --- | --- |
| **Price** | **$0 forever** | $25–$80 / mo or credits |
| **Account / Sign-in** | **None required** | Email & billing required |
| **Where data lives** | **Your disk only** | Remote cloud servers |
| **Instant `<200 ms` filler openers** | **Included** | Rarely offered |
| **Offline PDF / DOCX resume & ATS** | **Unlimited** | Often capped by credits |
| **Local coding screenshot vision** | **Included** | Paid tier only |
| **Screen-share capture protection** | **Windows & macOS built in** | Often paid tier only |
| **Ads & telemetry** | **Zero** | Varies by vendor |

> **If Ownora helps you prepare or land an offer, please consider giving this repo a ⭐ star and sharing it with a friend.**

---

## Key Features

- **One-click Model Setup Wizard** — detects RAM, CPU, and GPU automatically, recommends `gemma4:e2b`, `qwen3.5:4b`, or `qwen3.5:9b`, guides Ollama install (`winget` on Windows, download page on macOS/Linux), and pulls models with live progress and Cancel.
- **Instant Filler / Opening Lines (`<200 ms`)** — displays 2–3 natural, click-to-copy pause-fillers tailored to question intent (behavioural, technical, coding, HR) right as you trigger Answer while the local LLM streams behind them.
- **Coach + Keep Going** — type, speak via mic, or capture Windows call audio; streams first-person answers grounded in your resume and job post; **Keep going** appends without repeating.
- **Local Coding Screenshot Helper (Vision)** — press `Ctrl/⌘+Alt+C` to drag-select a coding problem region, or upload/paste a screenshot, and stream analysis via local vision models (`qwen2.5vl:3b`, `gemma4`).
- **PDF / DOCX / TXT / MD Resume Import & ATS Checker** — pure-Node local parser (zero cloud uploads, zero extra npm deps) with smart warnings for scanned/encrypted PDFs and a deterministic 0–100 ATS match score.
- **Mock Interview v2** — 5 formats (`behavioural`, `technical`, `coding`, `case`, `hr`), live `mm:ss` timer, spoken questions + **Replay voice**, visual `Overall / Structure / Clarity / Impact` rubric bars (`/10`), one-click **Ask follow-up**, and **Markdown / RFC-4180 CSV export**.
- **System Audio Capture (Windows)** — loopback audio capture from Meet, Zoom, Teams, Slack, or any desktop call (no video recorded), silence detection, `Low / Normal / High` sensitivity, and last 5 captured questions with **Fix** and **Try again**.
- **Frameless Overlay, Tray & Capture Protection** — draggable frameless header, system tray icon (hidden from taskbar/Dock by default), compact **Mini-HUD** (`Ctrl/⌘+Shift+M`), **Click-through** (`Ctrl/⌘+Shift+X`), corner snapping (`Ctrl/⌘+Alt+Arrows`), always-on-top, opacity slider (`40%–100%`), and OS-level capture protection (`WDA_EXCLUDEFROMCAPTURE` on Windows, `NSWindowSharingNone` on macOS).
- **Auto-start Local Services** — automatically starts local `ollama serve` (with `OLLAMA_KEEP_ALIVE=30m`) and `faster-whisper-server` on app open and before requests.

---

## Cross-Platform Support

| Feature | Windows 10 (2004+)/11 | macOS | Linux |
| --- | :---: | :---: | :---: |
| Local AI, ATS, PDF/DOCX import, Mock v2, History | ✅ | ✅ | ✅ |
| Frameless header, opacity, always-on-top | ✅ | ✅ | ✅ *(compositor needed for opacity)* |
| System tray icon & `Ctrl/⌘+Shift+H` toggle | ✅ | ✅ | ✅ |
| Hide icon from taskbar / Dock | ✅ (`skipTaskbar`) | ✅ (`app.dock.hide()`) | ⚠️ Best effort *(WM-dependent)* |
| Screen-share capture protection | ✅ (`WDA_EXCLUDEFROMCAPTURE`) | ✅ (`NSWindowSharingNone`) | ❌ *(not exposed by Electron)* |
| System call audio loopback | ✅ | ❌ *(use Start mic)* | ❌ *(use Start mic)* |

> **Limits:** OS capture protection cannot hide from an external camera or some hardware capture devices. Always follow the rules and policies of any employer, interview, or platform you use.

---

## Quick Start

### Option 1 — Windows Installer
Download `Ownora.Setup.0.2.2.exe` from [ownora.online](https://ownora.online/#install) or [GitHub Releases v0.2.2](https://github.com/ganeshkrishnareddy/ownora/releases/tag/v0.2.2). and run it. *(Currently unsigned, so Windows SmartScreen may show a warning on first launch.)*

### Option 2 — Run from Source (Windows, macOS, Linux)

```bash
git clone https://github.com/ganeshkrishnareddy/ownora.git
cd ownora
npm install
npm start
```

Requires **Node.js 22+**.

---

## Local AI Models (Free & Offline)

Open **Settings → Model setup wizard → Detect my hardware**, or install manually:

### Ollama (recommended)

```bash
ollama pull qwen2.5:1.5b  # Default · ultra-fast CPU (recommended for live answers)
ollama pull qwen3.5:4b    # 10–19 GB RAM (balanced quality, stronger mock feedback)
ollama pull gemma4:e2b    # Light · <10 GB RAM / CPU-only
ollama pull qwen3.5:9b    # Quality · 20+ GB RAM or 8 GB+ NVIDIA GPU
ollama pull qwen2.5vl:3b  # Optional · Coding screenshot vision
```

### llama.cpp / LM Studio (OpenAI-compatible)

```bash
llama-server -m gemma-4-E2B-Q4_K_M.gguf --port 8080 -c 8192
```

In Ownora **Settings**, choose **OpenAI-compatible** and set URL to `http://127.0.0.1:8080/v1`.

### Optional Local Speech-to-Text (`faster-whisper-server`)

```bash
pip install faster-whisper-server "av<19"
faster-whisper-server base.en --host 127.0.0.1 --port 8000
```

Set **Local speech-to-text URL** to `http://127.0.0.1:8000/v1` and model to `whisper-1`.

---

## Default Keyboard Shortcuts

All shortcuts can be customized in **Settings**:

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Ask for answer | `Ctrl+Shift+A` | `⌘+Shift+A` |
| Show / Hide window | `Ctrl+Shift+H` | `⌘+Shift+H` |
| Toggle Mini-HUD | `Ctrl+Shift+M` | `⌘+Shift+M` |
| Toggle Click-through | `Ctrl+Shift+X` | `⌘+Shift+X` |
| Capture coding screenshot | `Ctrl+Alt+C` | `⌘+Alt+C` |
| Snap to corners | `Ctrl+Alt+Arrows` | `⌘+Alt+Arrows` |

---

## Verification & Scripts

```bash
npm run check         # Syntax checks + 17 unit tests (mock servers)
npm run e2e           # Live UI E2E test (requires debug port + Ollama)
npm run e2e:audio     # Windows system audio loopback E2E test
npm run e2e:share     # Win32 capture protection, tray, taskbar & layout QA
npm run dist:win      # Build Windows NSIS installer
npm run dist:mac      # Build macOS DMG/ZIP (run on macOS / CI)
npm run dist:linux    # Build Linux AppImage/DEB (run on Linux / CI)
```

See [BUILD.md](BUILD.md) for packaging and GitHub Actions CI details.

---

## Project Layout

```text
main.js                       Electron main process (window, tray, hotkeys, IPC, capture)
preload.cjs                   Safe contextBridge API (window.ownora.*)
renderer/                     Desktop UI (index.html, styles.css, app.js, tray.png)
src/core/
  llm.mjs                     Streaming client for Ollama & OpenAI-compatible servers
  setup.mjs                   Hardware detection, model tiers, install guide & pull client
  fillers.mjs                 Instant (<200 ms) intent-aware pause-filler generator
  resume-import.mjs           Pure-Node PDF/DOCX/TXT/MD text extractor
  vision.mjs                  Local vision model streaming helper
  mock-v2.mjs                 Rubric parser + Markdown & RFC-4180 CSV exporters
  ats.mjs                     Deterministic offline ATS scorer
  prompt.mjs                  Prompt builders (coach, keep going, mock v2, follow-up)
  stt.mjs                     Speech-to-text URL normalization
  services.mjs                Auto-start manager for local Ollama & Whisper servers
  store.mjs                   Local JSON persistence
site/                         Static landing page, legal suite & preloaded chatbot
test/                         Unit & E2E QA suites
```

---

## Privacy & Security

- **Zero cloud backend:** no accounts, no analytics, no telemetry, no ads.
- **Sandboxed renderer:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP.
- **Local data locations:**
  - Windows: `%APPDATA%\Ownora`
  - macOS: `~/Library/Application Support/Ownora`
  - Linux: `~/.config/Ownora`
  - Delete that folder anytime to erase all data permanently.

Full policies: [Privacy Policy](https://ownora.online/privacy.html) · [Security](https://ownora.online/security.html) · [Terms](https://ownora.online/terms.html) · [Disclaimer](https://ownora.online/disclaimer.html)

---

## Support Ownora

Ownora is free and open to inspect. If it helped you prep or land an offer:

- **⭐ [Star this repository](https://github.com/ganeshkrishnareddy/ownora)** so more job seekers find it.
- **☕ [Buy me a coffee](https://buymeacoffee.com/pganeshkrik)** to support ongoing Windows, macOS, and Linux updates.

---

<div align="center">
  <sub>Built with care in India for candidates everywhere · <a href="https://ownora.online">ownora.online</a></sub>
</div>
