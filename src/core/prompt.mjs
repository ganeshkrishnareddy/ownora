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

function contextBlock(resume, jobDescription) {
  const parts = [];
  parts.push(`CANDIDATE RESUME:\n${trim(resume, 6000) || '(not provided)'}`);
  if (jobDescription && String(jobDescription).trim()) {
    parts.push(`TARGET JOB DESCRIPTION:\n${trim(jobDescription, 2500)}`);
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
  return (
    `${contextBlock(resume, jobDescription)}\n\n` +
    `TRANSCRIPT SO FAR (the last question is what you must answer):\n${trim(transcript, 2000) || '(no transcript)'}\n\n` +
    'Write the candidate\'s answer to the last question.'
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

function buildMockQuestionMessages({ resume, role, asked }) {
  const label = ROLE_LABELS[role] || ROLE_LABELS.behavioural;
  const askedList = (asked || []).map((q, i) => `${i + 1}. ${q}`).join('\n') || '(none)';
  return [
    {
      role: 'system',
      content:
        `You are a friendly but realistic interviewer running a ${label} mock interview. ` +
        'Ask exactly one question at a time. Output only the question, one or two short sentences. ' +
        'No numbering, no intro, no extra text. Use the candidate resume when it is available. Never repeat an earlier question.',
    },
    {
      role: 'user',
      content:
        `RESUME:\n${trim(resume, 3000) || '(not provided)'}\n\n` +
        `INTERVIEW TYPE: ${label}\n\nALREADY ASKED:\n${askedList}\n\nAsk the next question.`,
    },
  ];
}

function buildMockFeedbackMessages({ role, question, answer }) {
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
        'Model answer: a short stronger answer in one or two sentences\n' +
        'Follow-up: <one short probing question>',
    },
    {
      role: 'user',
      content: `INTERVIEW TYPE: ${label}\nQUESTION: ${question}\nCANDIDATE ANSWER: ${answer}\n\nGive the feedback in the exact labeled format.`,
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
      return buildMockQuestionMessages({ resume, role: params.role, asked: params.asked });
    case 'mock_feedback':
      return buildMockFeedbackMessages({ role: params.role, question: params.question, answer: params.answer });
    case 'mock_followup':
      return buildMockFollowupMessages({ role: params.role, question: params.question, answer: params.answer });
    default:
      throw new Error(`Unknown task: ${task}`);
  }
}
