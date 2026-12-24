// Preloaded, zero-cloud interactive Ownora Helper chatbot.
// Local-first helper in the visitor's browser (your resume stays on your PC) with direct download, model sizing,
// FAQ answers, Contact navigation, and Buy Me a Coffee support.

const COFFEE_URL = 'https://buymeacoffee.com/pganeshkrik';
const GITHUB_URL = 'https://github.com/ganeshkrishnareddy/ownora';
const WIN_EXE = 'https://github.com/ganeshkrishnareddy/ownora/releases/download/v0.2.2/Ownora.Setup.0.2.2.exe';
const SRC_ZIP = 'https://github.com/ganeshkrishnareddy/ownora/archive/refs/tags/v0.2.2.zip';

const KB = [
  {
    keys: ['download', 'install', 'exe', 'zip', 'get', 'setup'],
    text: 'Grab Ownora right here — free, no account, zero ads:',
    downloads: true,
  },
  {
    keys: ['coffee', 'donate', 'support', 'tip', 'sponsor', 'help creator'],
    text: 'Ownora is 100% free with no ads or subscriptions. If it helps you prepare or land an offer, you can support the creator with a coffee:',
    coffee: true,
  },
  {
    keys: ['hide', 'screen', 'share', 'zoom', 'meet', 'teams', 'slack', 'whatsapp', 'obs', 'record', 'capture', 'screenshot'],
    text: 'On Windows 10 (2004+)/11 and macOS, Ownora enables OS-level capture protection by default (`WDA_EXCLUDEFROMCAPTURE` / `NSWindowSharingNone`) so it is excluded from Zoom, Google Meet, Microsoft Teams, Slack, WhatsApp Desktop, OBS, and screenshot tools. Note: Electron does not expose capture exclusion on Linux, and it cannot block external cameras.',
    links: [{ label: 'Privacy Shield', href: 'index.html#privacy-shield' }],
  },
  {
    keys: ['model', 'ram', 'gpu', 'laptop', 'ollama', 'slow', 'gemma', 'qwen', '8gb', '16gb', 'cpu'],
    text: 'Pick a model matching your laptop (Ownora’s setup wizard detects this automatically!):',
    models: true,
  },
  {
    keys: ['filler', 'opener', 'fast', 'latency', 'wait', 'pause', '200'],
    text: 'The moment you ask a question, Ownora displays 2–3 natural pause-fillers in under 200 ms (click any chip to copy) while your full resume-backed answer streams right underneath.',
    links: [{ label: 'Try Answer demo', href: 'index.html#try' }],
  },
  {
    keys: ['mac', 'macos', 'linux', 'ubuntu', 'windows', 'os'],
    text: 'Windows gets everything (installer, call audio loopback, capture hide, tray). macOS runs from source with capture hide, Dock hide, and menu-bar tray. Linux runs from source with tray, taskbar hide (WM-dependent), and Mini-HUD — note Linux lacks an Electron screen-capture exclusion API.',
    links: [{ label: 'Install steps', href: 'index.html#install' }],
  },
  {
    keys: ['resume', 'pdf', 'docx', 'ats', 'import'],
    text: 'Import PDF, DOCX, TXT, or MD resumes directly on your machine with zero cloud uploads. Ownora checks your 0–100 ATS score, missing keywords, and section checklist completely offline.',
    links: [{ label: 'Try ATS demo', href: 'index.html#try' }],
  },
  {
    keys: ['vision', 'code', 'coding', 'image', 'ocr', 'problem'],
    text: 'Press Ctrl/⌘+Alt+C (or click Capture code) to drag-select a coding problem on screen — or paste/upload a screenshot — and analyze it locally with `qwen2.5vl:3b` or `gemma4`.',
  },
  {
    keys: ['mock', 'timer', 'rubric', 'export', 'csv', 'markdown', 'history'],
    text: 'Mock Interview v2 includes 5 formats, a live mm:ss timer, visual Overall / Structure / Clarity / Impact bars out of 10, follow-up probing questions, and one-click Markdown or CSV export.',
  },
  {
    keys: ['hotkey', 'shortcut', 'snap', 'mini', 'hud', 'click', 'tray', 'taskbar'],
    text: 'Default shortcuts: Answer `Ctrl/⌘+Shift+A` · Show/Hide `Ctrl/⌘+Shift+H` · Mini-HUD `Ctrl/⌘+Shift+M` · Click-through `Ctrl/⌘+Shift+X` · Capture code `Ctrl/⌘+Alt+C` · Snap corners `Ctrl/⌘+Alt+Arrows`. All customizable in Settings!',
  },
  {
    keys: ['privacy', 'data', 'safe', 'security', 'cloud', 'telemetry', 'cookie', 'legal', 'terms'],
    text: 'Zero accounts, zero ads, zero telemetry, zero cloud uploads. Everything stays in your local Ownora folder on disk.',
    links: [
      { label: 'Privacy Policy', href: 'privacy.html' },
      { label: 'Security', href: 'security.html' },
      { label: 'Terms', href: 'terms.html' },
    ],
  },
  {
    keys: ['price', 'cost', 'free', 'compare', 'parakeet', 'lazy', 'hammer', 'beyz', 'sidekick', 'interviewbee'],
    text: 'Ownora is $0 forever — compare it with paid cloud subscriptions ($25–$80/mo) and calculate your savings here:',
    links: [{ label: 'Compare platforms', href: 'index.html#compare' }],
  },
  {
    keys: ['contact', 'email', 'bug', 'issue', 'report', 'creator'],
    text: 'Need help, spotted a bug, or want to suggest a feature? Visit our Contact page to draft an email straight to us.',
    links: [{ label: 'Open Contact page', href: 'contact.html' }],
  },
];

const QUICK_CHIPS = [
  { label: 'Download Free', query: 'download' },
  { label: 'Screen-share hide?', query: 'screen share' },
  { label: 'Best model for my PC', query: 'model ram' },
  { label: 'Instant fillers', query: 'filler' },
  { label: 'Contact', query: 'contact' },
  { label: '☕ Support', query: 'coffee' },
];

function matchReply(raw) {
  const q = String(raw || '').toLowerCase();
  if (!q.trim()) return KB[0];
  let best = null;
  let bestScore = 0;
  for (const item of KB) {
    let score = 0;
    for (const k of item.keys) {
      if (q.includes(k)) score += k.length;
    }
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best || {
    text: 'I can help with downloads, screen-share protection, model sizing (RAM/GPU), instant fillers, PDF/DOCX import, hotkeys, privacy, contact, or supporting the creator. Pick a quick button below!',
    downloads: false,
    links: [
      { label: 'Browse Story FAQ', href: 'index.html#faq' },
      { label: 'Contact page', href: 'contact.html' },
    ],
  };
}

function createBotUi() {
  if (document.getElementById('ownoraBotRoot')) return;

  const root = document.createElement('div');
  root.id = 'ownoraBotRoot';
  root.className = 'botRoot';

  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.id = 'botLauncher';
  launcher.className = 'botLauncher';
  launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', 'botPanel');
  launcher.setAttribute('aria-label', 'Open Ownora Helper & direct downloads');
  launcher.innerHTML = `
    <svg class="botFabSvg" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="botGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#136a4f"/>
          <stop offset="1" stop-color="#0a3e2f"/>
        </linearGradient>
      </defs>
      <path d="M12 10h40a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8H28l-12 9v-9h-4a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8z" fill="url(#botGrad)"/>
      <path d="M 27 20 A 10 10 0 1 0 27 40" fill="none" stroke="#f8f4ea" stroke-width="4.2" stroke-linecap="round"/>
      <rect class="botBar b1" x="39" y="26" width="3" height="8" rx="1.5" fill="#9be8c4"/>
      <rect class="botBar b2" x="44" y="22" width="3" height="16" rx="1.5" fill="#9be8c4"/>
      <rect class="botBar b3" x="49" y="28" width="3" height="6" rx="1.5" fill="#9be8c4"/>
    </svg>
    <span class="botPulse" aria-hidden="true"></span>
    <span class="botLauncherTip">Ask Ownora · Free download</span>
  `;

  const panel = document.createElement('section');
  panel.id = 'botPanel';
  panel.className = 'botPanel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Ownora Helper Chat');
  panel.innerHTML = `
    <div class="botHead">
      <div class="botBrand">
        <span class="botAvatar" aria-hidden="true">
          <svg viewBox="0 0 64 64"><rect width="64" height="64" rx="17" fill="#0f5a43"/><path d="M 30 18 A 14 14 0 1 0 30 46" fill="none" stroke="#f8f4ea" stroke-width="5" stroke-linecap="round"/><rect x="44" y="28" width="3" height="8" rx="1.5" fill="#9be8c4"/><rect x="49" y="24" width="3" height="16" rx="1.5" fill="#9be8c4"/><rect x="54" y="30" width="3" height="6" rx="1.5" fill="#9be8c4"/></svg>
        </span>
        <div>
          <b>Ownora Helper</b>
          <small>Local guide · Instant · Zero cloud</small>
        </div>
      </div>
      <div class="botHeadBtns">
        <a class="botCoffeeMini" href="${COFFEE_URL}" target="_blank" rel="noopener" title="Buy me a coffee">☕</a>
        <button type="button" class="botClose" id="botClose" aria-label="Close chat">&times;</button>
      </div>
    </div>
    <div class="botMessages" id="botMessages" aria-live="polite"></div>
    <div class="botQuick" id="botQuick"></div>
    <form class="botForm" id="botForm">
      <input type="text" id="botInput" placeholder="Ask about downloads, RAM, hide, hotkeys..." autocomplete="off">
      <button type="submit" aria-label="Send message">→</button>
    </form>
  `;

  root.append(panel, launcher);
  document.body.appendChild(root);

  const msgs = panel.querySelector('#botMessages');
  const quick = panel.querySelector('#botQuick');
  const form = panel.querySelector('#botForm');
  const input = panel.querySelector('#botInput');
  const closeBtn = panel.querySelector('#botClose');

  function scrollDown() {
    msgs.scrollTop = msgs.scrollHeight;
  }

  function appendUser(text) {
    const el = document.createElement('div');
    el.className = 'botMsg isUser';
    el.textContent = text;
    msgs.appendChild(el);
    scrollDown();
  }

  function triggerDownloadPopupIfPresent() {
    const modal = document.getElementById('coffeeModal');
    if (modal) {
      setTimeout(() => {
        modal.hidden = false;
        document.body.style.overflow = 'hidden';
      }, 350);
    }
  }

  function appendBot(reply) {
    const el = document.createElement('div');
    el.className = 'botMsg isBot';
    const p = document.createElement('p');
    p.textContent = reply.text;
    el.appendChild(p);

    if (reply.downloads) {
      const box = document.createElement('div');
      box.className = 'botActions';
      const exe = document.createElement('a');
      exe.href = WIN_EXE;
      exe.download = '';
      exe.className = 'botBtnPrimary';
      exe.textContent = '⬇ Windows (.exe · 116 MB)';
      exe.addEventListener('click', triggerDownloadPopupIfPresent);
      const zip = document.createElement('a');
      zip.href = SRC_ZIP;
      zip.download = '';
      zip.className = 'botBtnGhost';
      zip.textContent = '⬇ Source zip (Win / macOS / Linux)';
      zip.addEventListener('click', triggerDownloadPopupIfPresent);
      const gh = document.createElement('a');
      gh.href = GITHUB_URL;
      gh.target = '_blank';
      gh.rel = 'noopener';
      gh.className = 'botBtnGhost';
      gh.textContent = '⭐ Star Ownora on GitHub';
      box.append(exe, zip, gh);
      el.appendChild(box);
    }

    if (reply.models) {
      const box = document.createElement('div');
      box.className = 'botModels';
      [
        ['< 10 GB RAM', 'gemma4:e2b (fast CPU)'],
        ['10–19 GB RAM', 'qwen3.5:4b (recommended)'],
        ['20+ GB / GPU', 'qwen3.5:9b (best quality)'],
        ['Coding vision', 'qwen2.5vl:3b'],
      ].forEach(([ram, mod]) => {
        const row = document.createElement('div');
        row.innerHTML = `<b>${ram}</b><span>${mod}</span>`;
        box.appendChild(row);
      });
      el.appendChild(box);
    }

    if (reply.coffee) {
      const box = document.createElement('div');
      box.className = 'botActions';
      const a = document.createElement('a');
      a.href = COFFEE_URL;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'botBtnCoffee';
      a.textContent = '☕ Buy me a coffee';
      box.appendChild(a);
      el.appendChild(box);
    }

    if (reply.links && reply.links.length) {
      const row = document.createElement('div');
      row.className = 'botLinks';
      reply.links.forEach((l) => {
        const a = document.createElement('a');
        a.href = l.href;
        a.textContent = `${l.label} →`;
        row.appendChild(a);
      });
      el.appendChild(row);
    }

    msgs.appendChild(el);
    scrollDown();
  }

  function ask(label, query) {
    appendUser(label);
    const typing = document.createElement('div');
    typing.className = 'botMsg isBot isTyping';
    typing.innerHTML = '<i></i><i></i><i></i>';
    msgs.appendChild(typing);
    scrollDown();
    setTimeout(() => {
      typing.remove();
      appendBot(matchReply(query));
    }, 180);
  }

  // Preload starter chips and greeting immediately so opening feels instant.
  QUICK_CHIPS.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'botChip';
    b.textContent = c.label;
    b.addEventListener('click', () => ask(c.label, c.query));
    quick.appendChild(b);
  });

  appendBot({
    text: 'Hi! I’m the Ownora Helper — preloaded locally right in your browser. Download Ownora, star the repo on GitHub, or ask anything below.',
    downloads: true,
    coffee: true,
  });

  function setOpen(open) {
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    root.classList.toggle('isOpen', open);
    if (open) input.focus();
  }

  launcher.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => setOpen(false));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    ask(val, val);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', createBotUi);
} else {
  createBotUi();
}
