// Local ATS (applicant tracking system) resume check. Same code as the app.
// No network, no model needed.

const STOP = new Set(
  ('a an the and or but if then than so of to in on at for with by from as is are was were be been being ' +
    'this that these those it its i you your we our they their he she his her them me my mine will would can ' +
    'could should shall may might do does did done have has had not no yes just about into over under again ' +
    'more most some such only own same too very also there here what which who whom when where why how all any ' +
    'both each few other our us out up down off per within across through while who what role job team work ' +
    'working looking experience years year strong good ability able help will you\'ll we\'re').split(/\s+/),
);

function tokens(text) {
  return String(text || '').toLowerCase().match(/[a-z][a-z0-9+#]*/g) || [];
}

function extractTerms(text) {
  const toks = tokens(text);
  const counts = new Map();
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    if (w.length < 2 || STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
    const next = toks[i + 1];
    if (next && next.length >= 2 && !STOP.has(next)) {
      const bg = `${w} ${next}`;
      counts.set(bg, (counts.get(bg) || 0) + 1);
    }
  }
  return counts;
}

export function analyzeAts(resume, jobDescription) {
  const resumeText = String(resume || '');
  const jdText = String(jobDescription || '');
  const lowerResume = resumeText.toLowerCase();
  const resumeToks = new Set(tokens(resumeText));
  const jdCounts = extractTerms(jdText);
  const wordCount = tokens(resumeText).length;

  const entries = [...jdCounts.entries()]
    .filter(([term, count]) => (term.includes(' ') ? count >= 2 : true))
    .map(([term, count]) => ({ term, weight: term.includes(' ') ? count * 1.5 : count }))
    .sort((a, b) => b.weight - a.weight);

  let totalWeight = 0;
  let matchedWeight = 0;
  const matched = [];
  const missing = [];
  for (const { term, weight } of entries) {
    totalWeight += weight;
    const hit = term.includes(' ') ? lowerResume.includes(term) : resumeToks.has(term);
    if (hit) {
      matchedWeight += weight;
      matched.push(term);
    } else {
      missing.push(term);
    }
  }
  const coverage = totalWeight ? matchedWeight / totalWeight : 0;

  const sections = {
    summary: /\b(summary|objective|profile|about me)\b/i.test(resumeText),
    experience: /\b(experience|employment|work history|professional background)\b/i.test(resumeText),
    skills: /\b(skills|technologies|tech stack|competencies|tools)\b/i.test(resumeText),
    education: /\b(education|degree|university|college|b\.?tech|bachelor|master|mba)\b/i.test(resumeText),
    projects: /\b(projects?|portfolio)\b/i.test(resumeText),
  };
  const sectionCount = Object.values(sections).filter(Boolean).length;

  const numberCount = (resumeText.match(/\b\d+(?:\.\d+)?\s?(?:%|percent|x|k|m|bn|million|billion|\+)?/gi) || []).length;
  const impact = Math.min(1, numberCount / 6);
  const hasEmail = /[\w.+-]+@[\w-]+\.[\w.-]+/.test(resumeText);
  const hasPhone = /(?:\+?\d[\d\s().-]{7,}\d)/.test(resumeText);
  const contact = (hasEmail ? 0.6 : 0) + (hasPhone ? 0.4 : 0);
  const lengthScore = wordCount >= 250 && wordCount <= 900 ? 1 : wordCount >= 150 && wordCount <= 1100 ? 0.6 : 0.3;

  const score = Math.round(60 * coverage + 15 * (sectionCount / 5) + 10 * impact + 10 * lengthScore + 5 * contact);

  const tips = [];
  if (!jdText.trim()) tips.push('Paste the job description too. The keyword match needs it.');
  if (coverage < 0.6 && jdText.trim()) {
    tips.push('Add the missing keywords from the job description, but only where they are true for you. Use the same words the employer uses.');
  }
  if (!sections.skills) tips.push('Add a Skills section with the exact tools and languages from the job post.');
  if (!sections.experience) tips.push('Add a Work Experience section with job title, company, dates, and results.');
  if (sections.experience && numberCount < 4) {
    tips.push('Add numbers to your bullets: %, time saved, users, revenue, speed, or team size. Recruiters look for results.');
  }
  if (wordCount > 900) tips.push('Your resume is long. Keep it to 1 to 2 pages of tightly focused points.');
  if (wordCount > 0 && wordCount < 150) tips.push('Your resume is short. Add more detail about your work and projects.');
  if (!hasEmail || !hasPhone) tips.push('Add a clear email address and phone number at the top.');
  if (!tips.length) tips.push('Good keyword match. Keep the resume in plain text, one column, and no tables or images.');

  return {
    score: Math.max(0, Math.min(100, score)),
    coverage: Math.round(coverage * 100),
    matched: matched.slice(0, 40),
    missing: [...new Set(missing)].slice(0, 14),
    sections,
    wordCount,
    numberCount,
    tips,
  };
}
