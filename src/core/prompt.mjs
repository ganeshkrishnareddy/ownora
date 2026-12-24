// Prompt builders. All prompts expect plain text back so text streams to screen fast.

const ROLE_LABELS = {
  behavioural: 'behavioural (STAR)',
  technical: 'technical',
  coding: 'coding / problem solving',
  case: 'case study',
  hr: 'HR and screening',
};

function trim(text, max) {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max)}\n...[trimmed]` : s;
}

function contextBlock(resume, jobDescription, resumeMax = 2800, jdMax = 1000) {
  const parts = [];
  parts.push(`CANDIDATE RESUME:\n${trim(resume, resumeMax) || '(not provided)'}`);
  if (jobDescription && String(jobDescription).trim()) {
    parts.push(`TARGET JOB DESCRIPTION:\n${trim(jobDescription, jdMax)}`);
  }
  return parts.join('\n\n');
}

const COACH_SYSTEM =
  'You are a private interview coach. Write the answer as the candidate, in first person, in a natural spoken style with short sentences. ' +
  'Use only facts from the resume and the context given. Never invent employers, dates, numbers, or skills. ' +
  'If the resume does not cover the point, give an honest answer frame the candidate can fill in. ' +
  'For behavioural questions use STAR: Situation, Task, Action, Result as four short points. ' +
  'For technical questions state the idea first, then 2 to 4 key points. ' +
  'Begin directly with the answer, not with a closing remark. Default length is under 150 words. ' +
  'Output only the answer text. No headings like "Answer:", no notes, no comments.';

function questionPrompt(resume, jobDescription, transcript) {
  const fullTranscript = String(transcript || '').trim();
  const latestTranscript = fullTranscript.length > 450
    ? `...${fullTranscript.slice(-450)}`
    : (fullTranscript || '(no transcript)');
  return (
    `${contextBlock(resume, jobDescription, 1800, 600)}\n\n` +
    `LATEST QUESTION:\n${latestTranscript}\n\n` +
    'Write the candidate\'s answer to the latest question.'
  );
}

function buildAnswerMessages({ resume, jobDescription, transcript }) {
  return [
    { role: 'system', content: COACH_SYSTEM },
    { role: 'user', content: questionPrompt(resume, jobDescription, transcript) },
  ];
}

function buildContinueMessages({ resume, jobDescription, transcript, previousAnswer }) {
  return [
    { role: 'system', content: COACH_SYSTEM },
    { role: 'user', content: questionPrompt(resume, jobDescription, transcript) },
    { role: 'assistant', content: String(previousAnswer || '') },
    {
      role: 'user',
      content:
        'Continue the answer from exactly where it stopped. Do not repeat anything. ' +
        'Add the next points until the question is fully answered, then stop.',
    },
  ];
}

function buildMockQuestionMessages({ resume, jobDescription, role, asked }) {
  const label = ROLE_LABELS[role] || ROLE_LABELS.behavioural;
  const askedList = (asked || []).map((q, i) => `${i + 1}. ${q}`).join('\n') || '(none)';
  return [
    {
      role: 'system',
      content:
        `You are a friendly but realistic interviewer running a ${label} mock interview. ` +
        'Ask exactly one question at a time. Output only the question, one or two short sentences. ' +
        'No numbering, no intro, no extra text. Use both the candidate resume and the target job description when available. Never repeat an earlier question.',
    },
    {
      role: 'user',
      content:
        `${contextBlock(resume, jobDescription, 2400, 1000)}\n\n` +
        `INTERVIEW TYPE: ${label}\n\nALREADY ASKED:\n${askedList}\n\nAsk the next question.`,
    },
  ];
}

function buildMockFeedbackMessages({ resume, jobDescription, role, question, answer }) {
  const label = ROLE_LABELS[role] || ROLE_LABELS.behavioural;
  return [
    {
      role: 'system',
      content:
        'You are a strict but helpful interview coach. Reply with exactly these labeled lines and nothing else:\n' +
        'Score: X/10\n' +
        'Structure: X/10\n' +
        'Clarity: X/10\n' +
        'Impact: X/10\n' +
        'Good: one or two sentences on what worked\n' +
        'Fix: one or two sentences on what to improve\n' +
        'Model answer: a short stronger answer in one or two sentences. Use ONLY facts from the candidate resume. Never invent numbers, employers, dates, or projects.\n' +
        'Follow-up: <one short probing question>',
    },
    {
      role: 'user',
      content:
        `${contextBlock(resume, jobDescription, 2200, 800)}\n\n` +
        `INTERVIEW TYPE: ${label}\nQUESTION: ${question}\nCANDIDATE ANSWER: ${answer}\n\nGive the feedback in the exact labeled format.`,
    },
  ];
}

function buildMockFollowupMessages({ role, question, answer }) {
  const label = ROLE_LABELS[role] || ROLE_LABELS.behavioural;
  return [
    {
      role: 'system',
      content:
        `You are a realistic interviewer conducting a ${label} mock interview. ` +
        'Ask exactly one crisp probing follow-up question that digs deeper into the candidate\'s answer (such as trade-offs, metrics, edge cases, or personal ownership). ' +
        'Output only the question, one or two short sentences. No intro, no numbering, no extra text.',
    },
    {
      role: 'user',
      content: `INTERVIEW TYPE: ${label}\nPREVIOUS QUESTION: ${question}\nCANDIDATE ANSWER: ${answer}\n\nAsk one follow-up probing question.`,
    },
  ];
}

function buildCoverLetterMessages({ resume, jobDescription }) {
  return [
    {
      role: 'system',
      content:
        'You are an expert career writer. Write a crisp, tailored cover letter (180–240 words) from the candidate\'s resume and the target job description. ' +
        'Use only facts from the resume. Do not invent employers, metrics, or skills. ' +
        'Output only the letter body with greeting and sign-off placeholder [Your Name].',
    },
    {
      role: 'user',
      content: `${contextBlock(resume, jobDescription)}\n\nWrite a tailored cover letter for this role.`,
    },
  ];
}

function buildColdDmMessages({ resume, jobDescription, kind }) {
  const isReferral = kind === 'referral';
  const format = isReferral
    ? 'a concise referral request email (Subject line + 80–120 word body, friendly and respectful)'
    : 'a short recruiter LinkedIn DM (under 75 words, direct, polite, zero fluff)';
  return [
    {
      role: 'system',
      content:
        `You are an expert career coach. Write ${format} based only on the candidate's resume and target job description. ` +
        'Never invent metrics, employers, or skills. Output only the ready-to-send message.',
    },
    {
      role: 'user',
      content: `${contextBlock(resume, jobDescription)}\n\nWrite the ${isReferral ? 'referral request email' : 'recruiter LinkedIn DM'}.`,
    },
  ];
}

function buildStarStoriesMessages({ resume }) {
  return [
    {
      role: 'system',
      content:
        'You are a behavioral interview coach. Extract 6 reusable STAR stories from the candidate\'s resume, covering themes such as Conflict, Leadership, Failure, Ownership, Ambiguity, and Impact. ' +
        'Use only facts from the resume. Format each story cleanly as:\n' +
        '### Theme — Short Title\n- Situation: ...\n- Task: ...\n- Action: ...\n- Result: ...',
    },
    {
      role: 'user',
      content: `CANDIDATE RESUME:\n${trim(resume, 6000) || '(not provided)'}\n\nExtract 6 reusable STAR stories grounded in this resume.`,
    },
  ];
}

function buildBulletRewriteMessages({ resume, jobDescription, bullets }) {
  return [
    {
      role: 'system',
      content:
        'You are a sharp resume editor. Rewrite each weak resume bullet using a strong action verb, clear scope, and measurable impact tailored to the target job description. ' +
        'Do not invent fake numbers; use [X%] or [N] placeholders when a metric is missing. ' +
        'For each bullet output:\nOriginal: ...\nRewritten: ...',
    },
    {
      role: 'user',
      content:
        `${contextBlock(resume, jobDescription)}\n\n` +
        `WEAK BULLETS TO REWRITE:\n${trim(bullets, 2000) || '(none provided)'}\n\n` +
        'Rewrite these bullets for stronger ATS match and impact.',
    },
  ];
}

function buildSalaryCoachMessages({ resume, jobDescription, question, targetRole }) {
  return [
    {
      role: 'system',
      content:
        'You are a practical HR and salary negotiation coach. Give a confident, polite, spoken answer in first person for the candidate, plus 2 short negotiation tips. ' +
        'Keep the answer realistic for students and early-to-mid-career candidates (including Indian CTC/notice-period phrasing if relevant). ' +
        'Use plain labeled sections:\nAnswer:\n...\n\nTips:\n- ...\n- ...',
    },
    {
      role: 'user',
      content:
        `${contextBlock(resume, jobDescription)}\n\n` +
        `TARGET ROLE: ${trim(targetRole, 120) || 'Not specified'}\n` +
        `HR QUESTION: ${trim(question, 500) || 'What is your expected CTC?'}\n\n` +
        'Write the answer and tips.',
    },
  ];
}

export function buildMessages(task, params, profile) {
  const resume = profile?.resume || '';
  const jobDescription = profile?.jd || '';
  switch (task) {
    case 'answer':
      return buildAnswerMessages({ resume, jobDescription, transcript: params.transcript });
    case 'continue':
      return buildContinueMessages({
        resume,
        jobDescription,
        transcript: params.transcript,
        previousAnswer: params.previousAnswer,
      });
    case 'mock_question':
      return buildMockQuestionMessages({ resume, jobDescription, role: params.role, asked: params.asked });
    case 'mock_feedback':
      return buildMockFeedbackMessages({ resume, jobDescription, role: params.role, question: params.question, answer: params.answer });
    case 'mock_followup':
      return buildMockFollowupMessages({ role: params.role, question: params.question, answer: params.answer });
    case 'cover_letter':
      return buildCoverLetterMessages({ resume, jobDescription });
    case 'cold_dm':
      return buildColdDmMessages({ resume, jobDescription, kind: params.kind });
    case 'star_stories':
      return buildStarStoriesMessages({ resume });
    case 'bullet_rewrite':
      return buildBulletRewriteMessages({ resume, jobDescription, bullets: params.bullets });
    case 'salary_coach':
      return buildSalaryCoachMessages({
        resume,
        jobDescription,
        question: params.question,
        targetRole: params.targetRole,
      });
    default:
      throw new Error(`Unknown task: ${task}`);
  }
}
