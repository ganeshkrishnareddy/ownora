import { analyzeAts } from './assets/ats.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

document.documentElement.classList.add('js');

/* ---------- Header shadow + mobile menu ---------- */

const header = $('#siteHeader');
const setHeader = () => header.classList.toggle('isScrolled', window.scrollY > 6);
setHeader();
window.addEventListener('scroll', setHeader, { passive: true });

const menuBtn = $('#menuBtn');
const siteNav = $('#siteNav');
if (menuBtn && siteNav) {
  const toggleMenu = (open) => {
    siteNav.classList.toggle('isOpen', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  menuBtn.addEventListener('click', () => toggleMenu(!siteNav.classList.contains('isOpen')));
  siteNav.addEventListener('click', (e) => {
    if (e.target.closest('a')) toggleMenu(false);
  });
  document.addEventListener('click', (e) => {
    if (!siteNav.contains(e.target) && !menuBtn.contains(e.target)) toggleMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleMenu(false);
  });
}

/* ---------- Reveal on scroll ---------- */

const revealTargets = $$('.sectionHead, .card, .chapter, .demoShell, .installBox, .faq details, .ctaRow, .downloadCard, .tourSticky');
revealTargets.forEach((el, i) => {
  el.classList.add('reveal');
  el.style.transitionDelay = `${Math.min(i % 5, 4) * 45}ms`;
});
if (reduceMotion || !('IntersectionObserver' in window)) {
  revealTargets.forEach((el) => el.classList.add('isIn'));
} else {
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('isIn');
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -50px' });
  revealTargets.forEach((el) => io.observe(el));
}

/* ---------- Tour ---------- */

const tour = {
  image: $('#tourImage'),
  caption: $('#tourCaption'),
  count: $('#tourCount'),
  windowName: $('#tourWindowName'),
  dots: $('#tourDots'),
  chapters: $$('#tourChapters .chapter'),
  active: 0,
};

function setTourChapter(index) {
  const chapter = tour.chapters[index];
  if (!chapter || index === tour.active && tour.image.getAttribute('src') === chapter.dataset.image) {
    // still update active state
  }
  tour.active = index;

  tour.chapters.forEach((c, i) => {
    c.classList.toggle('isActive', i === index);
  });

  if (tour.dots) {
    [...tour.dots.querySelectorAll('button')].forEach((btn, i) => {
      btn.classList.toggle('isOn', i === index);
      btn.setAttribute('aria-current', i === index ? 'true' : 'false');
    });
  }

  const apply = () => {
    tour.image.src = chapter.dataset.image;
    tour.image.alt = chapter.dataset.alt;
    if (tour.caption) tour.caption.textContent = chapter.dataset.caption;
    if (tour.count) tour.count.textContent = `${String(index + 1).padStart(2, '0')} / ${String(tour.chapters.length).padStart(2, '0')}`;
    if (tour.windowName) tour.windowName.textContent = chapter.dataset.window;
    tour.image.classList.remove('isFading');
  };

  if (reduceMotion) {
    apply();
  } else {
    tour.image.classList.add('isFading');
    setTimeout(apply, 150);
  }
}

if (tour.chapters.length) {
  if (!reduceMotion) {
    const style = document.createElement('style');
    style.textContent = '#tourImage{transition:opacity .16s ease;} #tourImage.isFading{opacity:.25;}';
    document.head.appendChild(style);
  }
  tour.chapters[0].classList.add('isActive');
  setTourChapter(0);

  if ('IntersectionObserver' in window && !reduceMotion) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const index = Number(entry.target.dataset.chapter);
          if (!Number.isNaN(index)) setTourChapter(index);
        }
      }
    }, { rootMargin: '-46% 0px -46% 0px', threshold: 0 });
    tour.chapters.forEach((c) => io.observe(c));
  }

  if (tour.dots) {
    [...tour.dots.querySelectorAll('button')].forEach((btn, i) => {
      btn.addEventListener('click', () => {
        const chapter = tour.chapters[i];
        if (chapter) {
          chapter.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
          setTourChapter(i);
        }
      });
    });
  }
}

/* ---------- Generic tab helper ---------- */

function bindTabs(buttons, panels, panelFor) {
  buttons.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      buttons.forEach((other, j) => {
        const on = j === i;
        other.classList.toggle('isOn', on);
        other.setAttribute('aria-selected', String(on));
        other.tabIndex = on ? 0 : -1;
      });
      panels.forEach((panel) => {
        const on = panel.id === panelFor(btn);
        panel.hidden = !on;
        panel.classList.toggle('isOn', on);
      });
    });
    btn.addEventListener('keydown', (e) => {
      const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      let next = i;
      if (e.key === 'ArrowRight') next = (i + 1) % buttons.length;
      if (e.key === 'ArrowLeft') next = (i - 1 + buttons.length) % buttons.length;
      if (e.key === 'Home') next = 0;
      if (e.key === 'End') next = buttons.length - 1;
      buttons[next].click();
      buttons[next].focus();
    });
  });
}

bindTabs($$('.demoTab'), $$('.demoPanel'), (btn) => `demo-${btn.dataset.demo}`);
bindTabs($$('.osTab'), $$('.osPanel'), (btn) => `os-${btn.dataset.os}`);

/* ---------- ATS demo (real logic, in your browser) ---------- */

const atsOut = $('#atsOut');
const btnAts = $('#btnAtsDemo');

function chip(text, kind) {
  const span = document.createElement('span');
  span.className = `chip ${kind || ''}`.trim();
  span.textContent = text;
  return span;
}

function renderAts(result) {
  atsOut.textContent = '';
  const box = document.createElement('div');
  box.className = 'atsResult';

  const top = document.createElement('div');
  top.className = 'atsTop';
  const dial = document.createElement('div');
  dial.className = 'scoreDial';
  dial.style.background = `conic-gradient(var(--green) ${result.score}%, #e9e1d0 0)`;
  const b = document.createElement('b');
  b.textContent = String(result.score);
  const small = document.createElement('small');
  small.textContent = '/ 100';
  dial.append(b, small);
  const summary = document.createElement('div');
  const head = document.createElement('h3');
  head.textContent = `ATS match score: ${result.score} / 100`;
  const sub = document.createElement('p');
  sub.textContent = `Keyword cover ${result.coverage}% · ${result.wordCount} words · ${result.numberCount} numbers or metrics`;
  summary.append(head, sub);
  top.append(dial, summary);
  box.appendChild(top);

  if (result.missing.length) {
    const label = document.createElement('p');
    label.className = 'atsLabel';
    label.textContent = 'Missing keywords from the job post';
    const chips = document.createElement('div');
    chips.className = 'chips';
    result.missing.forEach((term) => chips.appendChild(chip(term, 'miss')));
    box.append(label, chips);
  }

  if (result.matched.length) {
    const label = document.createElement('p');
    label.className = 'atsLabel';
    label.textContent = 'Keywords you already match';
    const chips = document.createElement('div');
    chips.className = 'chips';
    result.matched.slice(0, 14).forEach((term) => chips.appendChild(chip(term, 'ok')));
    box.append(label, chips);
  }

  const tipsLabel = document.createElement('p');
  tipsLabel.className = 'atsLabel';
  tipsLabel.textContent = 'Tips';
  const tips = document.createElement('ul');
  tips.className = 'atsTips';
  result.tips.forEach((text) => {
    const li = document.createElement('li');
    li.textContent = text;
    tips.appendChild(li);
  });
  box.append(tipsLabel, tips);
  atsOut.appendChild(box);
}

function runAtsDemo() {
  const resume = $('#demoResume').value;
  const jd = $('#demoJd').value;
  renderAts(analyzeAts(resume, jd));
}

if (btnAts) btnAts.addEventListener('click', runAtsDemo);
runAtsDemo();

/* ---------- Answer demo (instant fillers + sample text) ---------- */

const answerFillers = [
  [
    'Good question — let me walk through the exact problem I tackled.',
    'Sure, one clear example from my last role comes to mind right away.',
    'I broke that down into root cause, fix, and measurable result.',
  ],
  [
    'What excites me most here is how closely this matches my recent work.',
    'There are two main reasons this role stood out to me.',
    'I have been looking to bring my backend reliability experience to a team like yours.',
  ],
  [
    'That is a fair question — I try to solve disagreements around shared goals first.',
    'Sure, I remember a project where we differed on the rollout approach.',
    'I focused on aligning on the facts before making a technical call.',
  ],
];

const answerSamples = [
  'I once found that our billing API failed under heavy load, and customers saw errors at the worst time. I broke the problem into two parts: the slow database calls and the retry logic. I added error logging, safe retries, and a Redis cache, then tested it with a load test. Errors fell by 30 percent in two months, and response time dropped from 800 ms to 250 ms. The lesson I took is to measure before you change anything.',
  'I want this job because the work is the kind I do well: building reliable backend services and making APIs faster for real users. I also want to learn from a team that cares about quality and mentoring. On my last project I cut processing errors by 30 percent, and I want to bring that care to your platform.',
  'At TCS I worked with three engineers and a product owner on a billing service. We disagreed about a risky rewrite. I wrote down the facts we still needed, we split the work, and we shipped in smaller steps. We finished two weeks early, and the team kept the same review habit. I learned that clear goals and small steps fix more than long meetings.',
];

const demoAnswerText = $('#demoAnswerText');
const demoQuestion = $('#demoQuestion');
const demoFillerPreview = $('#demoFillerPreview');
const demoFillerChips = $('#demoFillerChips');
const btnAnswerDemo = $('#btnAnswerDemo');
const btnAnswerReset = $('#btnAnswerReset');
const answerMeta = $('#answerMeta');
let answerTyping = null;
let answerDelayTimer = null;

async function copyTextSafe(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function renderFillerChips(index) {
  if (!demoFillerPreview || !demoFillerChips) return;
  const fillers = answerFillers[index] || answerFillers[0];
  demoFillerChips.textContent = '';
  fillers.forEach((line) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fillerChip';
    btn.textContent = line;
    btn.title = 'Click to copy this opening line';
    btn.addEventListener('click', async () => {
      const ok = await copyTextSafe(line);
      if (!ok) return;
      btn.classList.add('isCopied');
      btn.textContent = `Copied: ${line}`;
      setTimeout(() => {
        btn.classList.remove('isCopied');
        btn.textContent = line;
      }, 1200);
    });
    demoFillerChips.appendChild(btn);
  });
  demoFillerPreview.hidden = false;
}

function clearAnswerDemo() {
  if (answerDelayTimer) {
    clearTimeout(answerDelayTimer);
    answerDelayTimer = null;
  }
  if (answerTyping) {
    answerTyping.cancel();
    answerTyping = null;
  }
  if (btnAnswerDemo) btnAnswerDemo.disabled = false;
  if (answerMeta) answerMeta.textContent = 'sample · fixed text';
  if (demoFillerPreview) demoFillerPreview.hidden = true;
  if (demoFillerChips) demoFillerChips.textContent = '';
  if (demoAnswerText) {
    demoAnswerText.textContent = '';
    const p = document.createElement('span');
    p.className = 'placeholder';
    p.textContent = 'Press “Show answer” to see instant opening lines and the streamed answer.';
    demoAnswerText.appendChild(p);
  }
}

function typeInto(el, text, speed, done) {
  let i = 0;
  let timer = null;
  const step = () => {
    i = Math.min(text.length, i + 3);
    el.textContent = text.slice(0, i);
    if (i >= text.length) {
      if (done) done();
      return;
    }
    timer = setTimeout(step, speed);
  };
  el.textContent = '';
  if (reduceMotion) {
    el.textContent = text;
    if (done) done();
    return { cancel() {} };
  }
  step();
  return { cancel() { clearTimeout(timer); } };
}

if (btnAnswerDemo) {
  btnAnswerDemo.addEventListener('click', () => {
    if (answerDelayTimer) {
      clearTimeout(answerDelayTimer);
      answerDelayTimer = null;
    }
    if (answerTyping) {
      answerTyping.cancel();
      answerTyping = null;
    }
    const index = Number(demoQuestion ? demoQuestion.value : 0) || 0;
    const text = answerSamples[index];

    // Instant opening lines appear synchronously before the simulated model stream begins
    renderFillerChips(index);
    if (answerMeta) answerMeta.textContent = 'instant fillers · <200 ms';
    if (demoAnswerText) {
      demoAnswerText.textContent = '';
      const waiting = document.createElement('span');
      waiting.className = 'placeholder';
      waiting.textContent = 'Local model generating full answer…';
      demoAnswerText.appendChild(waiting);
    }

    btnAnswerDemo.disabled = true;
    const startStream = () => {
      answerDelayTimer = null;
      if (answerMeta) answerMeta.textContent = reduceMotion ? 'sample · fixed text' : 'sample · streaming';
      answerTyping = typeInto(demoAnswerText, text, 14, () => {
        answerTyping = null;
        if (answerMeta) answerMeta.textContent = 'sample · fixed text';
        btnAnswerDemo.disabled = false;
      });
    };

    if (reduceMotion) {
      startStream();
    } else {
      answerDelayTimer = setTimeout(startStream, 380);
    }
  });
}

if (btnAnswerReset) btnAnswerReset.addEventListener('click', clearAnswerDemo);
if (demoQuestion) demoQuestion.addEventListener('change', clearAnswerDemo);

/* ---------- Call audio demo (simulation) ---------- */

const call = {
  running: false,
  timers: [],
  typing: null,
  question: 'Tell me about a time you had to deal with a difficult teammate.',
  answer: 'On a project at TCS, one teammate often missed our agreed updates. At first I was frustrated. I asked to talk one to one and found out the workload was not split well. We divided the tasks by our strengths, set a short daily check-in, and wrote down what each of us owned. We finished on time, and the tension went away. Since then I always check that the workload is fair before I judge a teammate.',
  latest: '',
};

const callEls = {
  wave: $('#callWave'),
  line: $('#callLine'),
  status: $('#callStatus'),
  transcript: $('#callTranscript'),
  answer: $('#callAnswer'),
  recent: $('#callRecent'),
  start: $('#btnCallDemo'),
  reset: $('#btnCallReset'),
};

function clearCallTimers() {
  call.timers.forEach((t) => clearTimeout(t));
  call.timers = [];
  if (call.typing) {
    call.typing.cancel();
    call.typing = null;
  }
}

function callLater(fn, ms) {
  call.timers.push(setTimeout(fn, ms));
}

function addRecentRow(text) {
  call.latest = text;
  callEls.recent.textContent = '';
  const row = document.createElement('div');
  row.className = 'recentItem';
  const p = document.createElement('p');
  p.textContent = text;
  const btns = document.createElement('div');
  btns.className = 'miniBtns';
  const fix = document.createElement('button');
  fix.type = 'button';
  fix.className = 'miniBtn';
  fix.textContent = 'Fix';
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'miniBtn';
  again.textContent = 'Try again';
  btns.append(fix, again);
  row.append(p, btns);
  callEls.recent.appendChild(row);

  fix.addEventListener('click', () => {
    row.textContent = '';
    const col = document.createElement('div');
    col.className = 'recent-col';
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.value = call.latest;
    ta.setAttribute('aria-label', 'Fix the captured question');
    const acts = document.createElement('div');
    acts.className = 'miniBtns';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'miniBtn';
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'miniBtn';
    cancel.textContent = 'Cancel';
    acts.append(save, cancel);
    col.append(ta, acts);
    row.appendChild(col);
    ta.focus();

    cancel.addEventListener('click', () => {
      callEls.recent.textContent = '';
      addRecentRow(call.latest);
    });
    save.addEventListener('click', () => {
      const fixed = ta.value.trim() || call.latest;
      const current = callEls.transcript.textContent;
      callEls.transcript.textContent = current.replace(call.latest, fixed);
      call.latest = fixed;
      callEls.recent.textContent = '';
      addRecentRow(fixed);
      if (callEls.status) callEls.status.textContent = 'transcript updated';
    });
  });

  again.addEventListener('click', () => {
    again.disabled = true;
    again.textContent = 'Reading...';
    if (callEls.status) callEls.status.textContent = 'reading again…';
    callLater(() => {
      callEls.recent.textContent = '';
      addRecentRow(call.latest);
      if (callEls.status) callEls.status.textContent = 'heard again';
    }, 900);
  });
}

function resetCallDemo() {
  clearCallTimers();
  call.running = false;
  call.latest = '';
  if (callEls.wave) callEls.wave.classList.remove('isOn');
  if (callEls.line) callEls.line.textContent = '“…”';
  if (callEls.status) callEls.status.textContent = 'not listening';
  if (callEls.answer) {
    callEls.answer.textContent = '';
    const p = document.createElement('span');
    p.className = 'placeholder';
    p.textContent = 'Starts after a question lands.';
    callEls.answer.appendChild(p);
  }
  if (callEls.transcript) {
    callEls.transcript.textContent = '';
    const t = document.createElement('span');
    t.className = 'placeholder';
    t.textContent = "The interviewer's question appears here.";
    callEls.transcript.appendChild(t);
  }
  if (callEls.recent) {
    callEls.recent.textContent = '';
    const r = document.createElement('p');
    r.className = 'placeholder small';
    r.textContent = 'Captured questions show here with Fix and Try again.';
    callEls.recent.appendChild(r);
  }
  if (callEls.start) {
    callEls.start.disabled = false;
    callEls.start.textContent = 'Start the demo';
  }
}

if (callEls.start) {
  callEls.start.addEventListener('click', () => {
    if (call.running) return;
    resetCallDemo();
    call.running = true;
    callEls.start.disabled = true;
    callEls.start.textContent = 'Listening...';
    if (callEls.status) callEls.status.textContent = 'listening';
    if (callEls.wave) callEls.wave.classList.add('isOn');

    callLater(() => {
      if (callEls.line) callEls.line.textContent = `“${call.question}”`;
      if (callEls.status) callEls.status.textContent = `heard: “${call.question}”`;
    }, 1100);

    callLater(() => {
      if (callEls.transcript) callEls.transcript.textContent = call.question;
      addRecentRow(call.question);
      if (callEls.status) callEls.status.textContent = 'answering…';
    }, 1700);

    callLater(() => {
      call.typing = typeInto(callEls.answer, call.answer, 14, () => {
        call.typing = null;
        if (callEls.wave) callEls.wave.classList.remove('isOn');
        if (callEls.status) callEls.status.textContent = 'answer ready';
        if (callEls.start) {
          callEls.start.disabled = false;
          callEls.start.textContent = 'Run the demo again';
        }
        call.running = false;
      });
    }, 2300);
  });
}

if (callEls.reset) callEls.reset.addEventListener('click', resetCallDemo);

/* ---------- Privacy Shield & Corner Snap playground ---------- */

const viewLocal = $('#viewLocal');
const viewShared = $('#viewShared');
const shieldBadge = $('#shieldBadge');
const mockOwnora = $('#mockOwnora');
const snapMiniBtn = $('#snapMiniBtn');
const snapClickBtn = $('#snapClickBtn');

function setSharePreview(shared) {
  if (!mockOwnora || !viewLocal || !viewShared || !shieldBadge) return;
  viewLocal.classList.toggle('isActive', !shared);
  viewShared.classList.toggle('isActive', shared);
  viewLocal.setAttribute('aria-selected', String(!shared));
  viewShared.setAttribute('aria-selected', String(shared));
  mockOwnora.classList.toggle('isSharedHidden', shared);
  shieldBadge.classList.toggle('isHidden', shared);
  shieldBadge.textContent = shared
    ? 'Screen share view · Ownora excluded'
    : 'Local view · Visible to you';
}

if (viewLocal && viewShared) {
  viewLocal.addEventListener('click', () => setSharePreview(false));
  viewShared.addEventListener('click', () => setSharePreview(true));
}

$$('.snapBtn[data-snap]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!mockOwnora) return;
    $$('.snapBtn[data-snap]').forEach((b) => b.classList.toggle('isActive', b === btn));
    mockOwnora.classList.remove('pos-top-left', 'pos-top-center', 'pos-top-right', 'pos-bottom-right');
    mockOwnora.classList.add(`pos-${btn.dataset.snap}`);
    setSharePreview(false);
  });
});

if (snapMiniBtn && mockOwnora) {
  snapMiniBtn.addEventListener('click', () => {
    const on = mockOwnora.classList.toggle('isMini');
    snapMiniBtn.classList.toggle('isActive', on);
    setSharePreview(false);
  });
}

if (snapClickBtn && mockOwnora) {
  snapClickBtn.addEventListener('click', () => {
    const on = mockOwnora.classList.toggle('isClickThrough');
    snapClickBtn.classList.toggle('isActive', on);
    setSharePreview(false);
  });
}

/* ---------- Annual savings calculator ---------- */

const calcPlan = $('#calcPlan');
const calcMonths = $('#calcMonths');
const calcMonthsLabel = $('#calcMonthsLabel');
const calcResult = $('#calcResult');

function updateSavings() {
  if (!calcPlan || !calcMonths || !calcResult) return;
  const price = Number(calcPlan.value) || 49;
  const months = Number(calcMonths.value) || 6;
  const label = `${months} month${months === 1 ? '' : 's'}`;
  if (calcMonthsLabel) calcMonthsLabel.textContent = label;
  calcResult.textContent = `$${(price * months).toLocaleString('en-US')}`;
  const raceLabel = $('#raceMonthsLabel');
  if (raceLabel) raceLabel.textContent = label;
  const maxCost = 80 * months;
  $$('#cmpRace .raceRow').forEach((row) => {
    const rate = Number(row.dataset.rate) || 0;
    const isFixed = row.dataset.fixed === 'true';
    const total = isFixed ? rate : Math.round(rate * months);
    const valEl = row.querySelector('.raceVal');
    const barEl = row.querySelector('.raceBar');
    if (valEl) valEl.textContent = rate === 0 ? '$0' : isFixed ? `$${total} one-time` : `$${total.toLocaleString('en-US')}`;
    if (barEl && rate > 0) barEl.style.width = `${Math.max(8, Math.round((total / maxCost) * 100))}%`;
  });
}

if (calcPlan && calcMonths) {
  calcPlan.addEventListener('change', updateSavings);
  calcMonths.addEventListener('input', updateSavings);
  updateSavings();
}

/* ---------- Feature Story scroll reveal & filler switcher ---------- */

const storySteps = $$('.storyStep');
const storyLinks = $$('.storyNav a');
if (storySteps.length && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('isVisible');
        const id = `#${entry.target.id}`;
        storyLinks.forEach((a) => a.classList.toggle('isActive', a.getAttribute('href') === id));
      }
    });
  }, { threshold: 0.2 });
  storySteps.forEach((s) => io.observe(s));
} else {
  storySteps.forEach((s) => s.classList.add('isVisible'));
}

const STORY_FILLERS = {
  behavioural: [
    '“That’s a great question — let me walk through a real example.”',
    '“Sure, I ran into something very similar on a recent project.”',
    '“Good one — here’s the situation and how I approached it.”',
  ],
  technical: [
    '“Good question — let me break that down step by step.”',
    '“I like to start with the core trade-off here before diving deep.”',
    '“Let me outline the architecture first, then cover edge cases.”',
  ],
  coding: [
    '“Let me clarify the constraints first, then talk through the brute force.”',
    '“Good problem — I’m seeing a clean way to optimize this with extra space.”',
    '“Let me trace a small example out loud before writing the solution.”',
  ],
  hr: [
    '“That’s a fair question — here’s how I think about it honestly.”',
    '“Great question — looking at my recent work, a few things stand out.”',
    '“I’m glad you asked — that aligns closely with what I’m looking for next.”',
  ],
};

const storyFillerChips = $('#storyFillerChips');
$$('.fCat').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.fCat').forEach((b) => b.classList.toggle('isActive', b === btn));
    const lines = STORY_FILLERS[btn.dataset.fcat] || STORY_FILLERS.behavioural;
    if (!storyFillerChips) return;
    storyFillerChips.textContent = '';
    lines.forEach((line) => {
      const span = document.createElement('span');
      span.textContent = line;
      storyFillerChips.appendChild(span);
    });
  });
});

/* ---------- Hero rotating instant opener + post-download Coffee modal ---------- */

const heroLiveOpener = $('#heroLiveOpener');
if (heroLiveOpener && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const HERO_OPENERS = [
    '“That’s a great question — let me walk through a real example.”',
    '“Good question — let me break that down step by step.”',
    '“Let me clarify the constraints first, then outline a clean approach.”',
    '“Sure, I ran into something very similar on a recent project.”',
  ];
  let idx = 0;
  setInterval(() => {
    idx = (idx + 1) % HERO_OPENERS.length;
    heroLiveOpener.style.opacity = '0';
    setTimeout(() => {
      heroLiveOpener.textContent = HERO_OPENERS[idx];
      heroLiveOpener.style.opacity = '1';
    }, 260);
  }, 3400);
}

const coffeeModal = $('#coffeeModal');
const coffeeModalClose = $('#coffeeModalClose');
const coffeeModalLater = $('#coffeeModalLater');
const coffeeModalGo = $('#coffeeModalGo');

function openCoffeeModal() {
  if (!coffeeModal) return;
  coffeeModal.hidden = false;
  document.body.style.overflow = 'hidden';
  if (coffeeModalGo) coffeeModalGo.focus();
}

function closeCoffeeModal() {
  if (!coffeeModal || coffeeModal.hidden) return;
  coffeeModal.hidden = true;
  document.body.style.overflow = '';
}

document.querySelectorAll('a[download]').forEach((link) => {
  link.addEventListener('click', () => {
    // Let the download start natively, then show the thank-you popup.
    setTimeout(openCoffeeModal, 350);
  });
});

if (coffeeModalClose) coffeeModalClose.addEventListener('click', closeCoffeeModal);
if (coffeeModalLater) coffeeModalLater.addEventListener('click', closeCoffeeModal);
if (coffeeModal) {
  coffeeModal.addEventListener('click', (e) => {
    if (e.target === coffeeModal) closeCoffeeModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeCoffeeModal();
});

/* ---------- Animated Story-Mode FAQ ---------- */

const FAQ_DATA = [
  {
    tag: 'Chapter 01 · Pricing',
    q: 'Is Ownora really free forever?',
    a: 'Yes. There is no account, no subscription, no credit pack, and no ad. The download includes the desktop app and full source. Open-weight models and local speech tools are free and run on your own machine.',
    cta: { label: 'Download Free →', href: '#install' },
  },
  {
    tag: 'Chapter 02 · Offline',
    q: 'Do I need internet to use it?',
    a: 'You only need internet for the first download of the app, your chosen local model, and the optional speech model. After that, answers, PDF/DOCX resume import, coding screenshot analysis, mock interviews, and ATS checks run offline.',
    cta: { label: 'See install steps →', href: '#install' },
  },
  {
    tag: 'Chapter 03 · Platforms',
    q: 'Does it work on macOS and Linux?',
    a: 'Yes for local AI answers, instant openers, PDF/DOCX import, coding vision, mic input, mock interview v2, ATS check, Mini-HUD, click-through, custom hotkeys, system tray, taskbar/Dock hiding (best effort on Linux WMs), opacity, and always-on-top. Capture protection is Windows & macOS only; call audio loopback is Windows only.',
    cta: { label: 'Compare OS support →', href: '#privacy-shield' },
  },
  {
    tag: 'Chapter 04 · Privacy',
    q: 'Where does my data go?',
    a: 'Nowhere. Your resume, job description, screenshots, transcripts, answers, and exported history stay in a local folder on your own computer. Ownora sends zero telemetry and makes no cloud calls unless you configure a remote API URL yourself.',
    cta: { label: 'Read Privacy Policy →', href: 'privacy.html' },
  },
  {
    tag: 'Chapter 05 · Capture Shield',
    q: 'Does Ownora hide during screen sharing?',
    a: 'Yes, on Windows 10 (2004+)/11 (WDA_EXCLUDEFROMCAPTURE) and macOS (NSWindowSharingNone). It is excluded from screen sharing and screenshots in Zoom, Google Meet, Microsoft Teams, Slack, WhatsApp Desktop, and OBS. It is not exposed by Electron on Linux and cannot block external cameras. Always follow your interview rules.',
    cta: { label: 'Try Privacy Shield demo →', href: '#privacy-shield' },
  },
  {
    tag: 'Chapter 06 · Models',
    q: 'Do I need a GPU, and which model should I pick?',
    a: 'No GPU is required. The built-in Model setup wizard checks your RAM, CPU, and GPU and picks gemma4:e2b (<10 GB RAM), qwen3.5:4b (10–19 GB RAM or modest GPU), or qwen3.5:9b (20+ GB RAM or 8 GB+ NVIDIA GPU). Add qwen2.5vl:3b or gemma4 for coding screenshots.',
    cta: { label: 'View setup story →', href: '#story-1' },
  },
  {
    tag: 'Chapter 07 · Controls',
    q: 'Can I shrink, click through, or remap keys?',
    a: 'Yes. Toggle compact Mini-HUD (Ctrl/⌘+Shift+M), pass mouse clicks through with Click-through mode (Ctrl/⌘+Shift+X), hide/show from the tray (Ctrl/⌘+Shift+H), snap to corners (Ctrl/⌘+Alt+Arrows), and remap global hotkeys right inside Settings.',
    cta: { label: 'Try corner snap →', href: '#privacy-shield' },
  },
];

const faqItems = $$('.faqItem');
const faqProgressBar = $('#faqProgressBar');
const faqStageTag = $('#faqStageTag');
const faqCounter = $('#faqCounter');
const faqStageQ = $('#faqStageQ');
const faqStageA = $('#faqStageA');
const faqStageCta = $('#faqStageCta');
const faqPrev = $('#faqPrev');
const faqNext = $('#faqNext');
const faqStage = $('.faqStage');
let faqIdx = 0;

function showFaq(nextIdx) {
  if (!faqStage || !FAQ_DATA.length) return;
  faqIdx = (nextIdx + FAQ_DATA.length) % FAQ_DATA.length;
  const item = FAQ_DATA[faqIdx];
  faqItems.forEach((btn, i) => {
    const active = i === faqIdx;
    btn.classList.toggle('isActive', active);
    btn.setAttribute('aria-selected', String(active));
  });
  faqStage.classList.remove('isSwap');
  void faqStage.offsetWidth;
  faqStage.classList.add('isSwap');
  if (faqProgressBar) faqProgressBar.style.width = `${((faqIdx + 1) / FAQ_DATA.length) * 100}%`;
  if (faqStageTag) faqStageTag.textContent = item.tag;
  if (faqCounter) faqCounter.textContent = `${faqIdx + 1} / ${FAQ_DATA.length}`;
  if (faqStageQ) faqStageQ.textContent = item.q;
  if (faqStageA) faqStageA.textContent = item.a;
  if (faqStageCta) {
    faqStageCta.textContent = item.cta.label;
    faqStageCta.href = item.cta.href;
  }
}

faqItems.forEach((btn) => {
  btn.addEventListener('click', () => showFaq(Number(btn.dataset.faq) || 0));
});
if (faqPrev) faqPrev.addEventListener('click', () => showFaq(faqIdx - 1));
if (faqNext) faqNext.addEventListener('click', () => showFaq(faqIdx + 1));

/* ---------- Copy buttons ---------- */

$$('.copy').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = btn.dataset.copy || '';
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    const old = btn.textContent;
    btn.textContent = ok ? 'Copied' : 'Select the text';
    setTimeout(() => { btn.textContent = old; }, 1400);
  });
});

