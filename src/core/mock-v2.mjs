// Mock interview v2 helpers: rubric parsing and Markdown / RFC-4180 CSV session exports.

function parseScoreField(text, pattern) {
  const m = String(text || '').match(pattern);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return Math.min(10, Math.max(0, Math.round(n * 10) / 10));
}

function cleanFollowUp(raw) {
  return String(raw || '')
    .trim()
    .replace(/^\*+|\*+$/g, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

function scoreRegex(label) {
  return new RegExp(
    `(?:^|\\n)\\s*(?:[-*]\\s*)?\\*{0,2}${label}\\*{0,2}\\s*[:\\-]\\s*\\*{0,2}\\s*(\\d+(?:\\.\\d+)?)\\s*(?:\\/\\s*10)?`,
    'i',
  );
}

export function parseFeedbackRubric(text) {
  const src = String(text || '');
  const score = parseScoreField(src, scoreRegex('(?:overall\\s+)?score'));
  const structure = parseScoreField(src, scoreRegex('structure'));
  const clarity = parseScoreField(src, scoreRegex('clarity'));
  const impact = parseScoreField(src, scoreRegex('impact'));

  const followMatch = src.match(
    /(?:^|\n)\s*(?:[-*]\s*)?\*{0,2}follow[\s-]?up(?:\s+question)?\*{0,2}\s*[:\-]\s*\*{0,2}\s*(.+)/i,
  );
  const followUp = followMatch ? cleanFollowUp(followMatch[1]) : '';

  return { score, structure, clarity, impact, followUp };
}

function normalizeSessions(sessions) {
  if (!sessions) return [];
  return Array.isArray(sessions) ? sessions.filter(Boolean) : [sessions];
}

function formatDate(iso) {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function formatScoreValue(val) {
  return typeof val === 'number' && Number.isFinite(val) ? `${val}/10` : '—';
}

function average(nums) {
  const valid = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (!valid.length) return null;
  return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10;
}

function turnRubric(turn) {
  const parsed = parseFeedbackRubric(turn?.feedback || '');
  return {
    score: typeof turn?.score === 'number' ? turn.score : parsed.score,
    structure: typeof turn?.structure === 'number' ? turn.structure : parsed.structure,
    clarity: typeof turn?.clarity === 'number' ? turn.clarity : parsed.clarity,
    impact: typeof turn?.impact === 'number' ? turn.impact : parsed.impact,
    followUp: turn?.followUp || parsed.followUp || '',
  };
}

export function formatSessionsMarkdown(sessions) {
  const list = normalizeSessions(sessions);
  const lines = ['# Ownora Interview Sessions', ''];

  if (!list.length) {
    lines.push('_No sessions recorded._');
    return lines.join('\n') + '\n';
  }

  for (const s of list) {
    const type = s.type || (Array.isArray(s.turns) ? 'mock' : 'live');
    const title = s.title || (type === 'mock' ? 'Mock Interview' : 'Live Session');
    const dateStr = formatDate(s.date);
    const turns = Array.isArray(s.turns) ? s.turns : [];

    lines.push(`## ${title}`);
    lines.push('');
    lines.push(`- **Type:** ${type}`);
    lines.push(`- **Date:** ${dateStr}`);

    if (turns.length) {
      const rubrics = turns.map(turnRubric);
      const avgOverall = average(rubrics.map((r) => r.score));
      const avgStructure = average(rubrics.map((r) => r.structure));
      const avgClarity = average(rubrics.map((r) => r.clarity));
      const avgImpact = average(rubrics.map((r) => r.impact));

      if (avgOverall !== null || avgStructure !== null || avgClarity !== null || avgImpact !== null) {
        lines.push(`- **Rubric Average:** Overall ${formatScoreValue(avgOverall)} | Structure ${formatScoreValue(avgStructure)} | Clarity ${formatScoreValue(avgClarity)} | Impact ${formatScoreValue(avgImpact)}`);
      }
      lines.push('');

      turns.forEach((t, idx) => {
        const r = rubrics[idx];
        lines.push(`### Q${idx + 1}: ${String(t.question || '').trim() || '(no question)'}`);
        lines.push('');
        if (t.answer) {
          lines.push(`**Your answer:** ${String(t.answer).trim()}`);
          lines.push('');
        }
        if (r.score !== null || r.structure !== null || r.clarity !== null || r.impact !== null) {
          lines.push(`**Scores:** Overall ${formatScoreValue(r.score)} · Structure ${formatScoreValue(r.structure)} · Clarity ${formatScoreValue(r.clarity)} · Impact ${formatScoreValue(r.impact)}`);
          lines.push('');
        }
        if (t.feedback) {
          lines.push('**Feedback:**');
          lines.push('');
          lines.push(String(t.feedback).trim());
          lines.push('');
        }
      });
    } else {
      lines.push('');
      if (s.question) {
        lines.push(`**Question:** ${String(s.question).trim()}`);
        lines.push('');
      }
      if (s.answer) {
        lines.push(`**Answer:** ${String(s.answer).trim()}`);
        lines.push('');
      }
      if (s.feedback) {
        lines.push(`**Feedback:** ${String(s.feedback).trim()}`);
        lines.push('');
      }
    }

    lines.push('---');
    lines.push('');
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_HEADERS = [
  'date',
  'type',
  'title',
  'overall_score',
  'structure',
  'clarity',
  'impact',
  'question',
  'answer',
  'feedback',
];

export function formatSessionsCsv(sessions) {
  const list = normalizeSessions(sessions);
  const rows = [CSV_HEADERS.join(',')];

  for (const s of list) {
    const type = s.type || (Array.isArray(s.turns) ? 'mock' : 'live');
    const title = s.title || (type === 'mock' ? 'Mock Interview' : 'Live Session');
    const date = s.date || '';
    const turns = Array.isArray(s.turns) ? s.turns : [];

    if (turns.length) {
      for (const t of turns) {
        const r = turnRubric(t);
        rows.push([
          date,
          type,
          title,
          r.score ?? '',
          r.structure ?? '',
          r.clarity ?? '',
          r.impact ?? '',
          t.question || '',
          t.answer || '',
          t.feedback || '',
        ].map(csvEscape).join(','));
      }
    } else {
      const r = parseFeedbackRubric(s.feedback || '');
      const fallbackScore = s.score && s.score !== '—' && Number.isFinite(Number(s.score)) ? Number(s.score) : '';
      rows.push([
        date,
        type,
        title,
        r.score ?? fallbackScore,
        r.structure ?? '',
        r.clarity ?? '',
        r.impact ?? '',
        s.question || '',
        s.answer || '',
        s.feedback || '',
      ].map(csvEscape).join(','));
    }
  }

  return rows.join('\r\n') + '\r\n';
}
