// Instant conversational pause-fillers / opening lines (synchronous, <5 ms).
// Shown immediately before the local LLM finishes generating the full answer.

const FILLERS = {
  behavioural: [
    'That is a great question — let me think of a concrete example.',
    'Sure, a situation that comes straight to mind is from a recent project.',
    'Let me walk you through the context, what I did, and how it turned out.',
  ],
  technical: [
    'Good question — I would start with the core trade-off and build out from there.',
    'Let me break that down into the high-level approach and the key details.',
    'The main idea here is keeping it reliable and simple before scaling it out.',
  ],
  coding: [
    'Let me quickly double-check the edge cases and talk through a brute-force baseline first.',
    'I would start by clarifying the input constraints, then optimize the time and space complexity.',
    'One clean way to frame this is picking the right data structure first, then tracing an example.',
  ],
  hr: [
    'Happy to share my thoughts on that — it is something I have thought carefully about.',
    'That is a fair question; let me be straightforward about what matters most to me.',
    'I appreciate you asking — let me give you a concise, honest answer.',
  ],
  general: [
    'That is a great question — let me organize my thoughts briefly.',
    'Sure, let me give you the short version first and then add the key detail.',
    'Let me frame this around what I have seen work best in practice.',
  ],
};

const BEHAVIOURAL_RE = /\b(tell me about a time|give (?:me )?an example|time when you|describe a situation|conflict|disagree|disagreed|mistake|failure|failed|proud of|challenge|challenged|difficult (?:coworker|colleague|client|stakeholder|manager)|led a team|mentored|tight deadline|under pressure|star method|behavioural|behavioral)\b/i;
const CODING_RE = /\b(algorithm|big[\s-]?o|time complexity|space complexity|binary tree|linked list|hash\s?map|dynamic programming|recursion|recursive|two pointer|sliding window|backtrack|graph|bfs|dfs|dijkstra|shortest path|leetcode|write a function|implement|sort(?:ing)?|heap|trie|stack|queue|subarray|substring|palindrome|optimize)\b/i;
const HR_RE = /\b(salary|compensation|expected pay|pay expectation|ctc|notice period|why do you want|why this company|why us|why are you leaving|leaving your current|strengths?|weaknesses?|five years|5 years|relocate|culture fit|motivation|joining date|availability|other offers|tell me about yourself)\b/i;
const TECHNICAL_RE = /\b(architecture|system design|scale|scalab|latency|throughput|database|sql|nosql|postgres|mongo|index(?:ing)?|cache|caching|redis|kafka|message queue|microservice|monolith|api|rest|graphql|grpc|oauth|jwt|auth|docker|kubernetes|aws|cloud|ci\/cd|trade[\s-]?off|distributed|consistency|load balanc|websocket|concurrency|deadlock|memory leak|thread|async|event loop|react|node\.?js|typescript|python|java)\b/i;

function detectIntent(question, role) {
  const q = String(question || '').trim();
  const r = String(role || '').trim().toLowerCase();

  if (q) {
    if (BEHAVIOURAL_RE.test(q)) return 'behavioural';
    if (CODING_RE.test(q)) return 'coding';
    if (HR_RE.test(q)) return 'hr';
    if (TECHNICAL_RE.test(q)) return 'technical';
  }

  if (r.includes('behav')) return 'behavioural';
  if (r.includes('cod') || r.includes('algo')) return 'coding';
  if (r.includes('hr') || r.includes('screen')) return 'hr';
  if (r.includes('tech') || r.includes('case')) return 'technical';

  return 'general';
}

export function getFillers(question = '', role = '') {
  const intent = detectIntent(question, role);
  return [...FILLERS[intent]];
}
