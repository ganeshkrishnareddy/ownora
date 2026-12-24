// Temporary probe: run the real e2e file and print what reaches the page.
import { execFileSync } from 'node:child_process';

const src = process.argv[2];
const out = process.argv[3];
const run = async (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' });

// 1. Extract the callTranscribe line from the real file.
const lines = src.split('\n');
const fnLine = lines.find((l) => l.includes('const callTranscribe ='));
console.log('LINE:', JSON.stringify(fnLine));

// 2. Append a probe that calls the real expression.
const code = [
  src,
  '',
  'try {',
  '  const tr = await cdp.eval(callTranscribe(' + JSON.stringify(process.argv[4] || 'QUUX') + '));',
  '  console.log("PROBE RESULT:", JSON.stringify(String(tr).slice(0, 120)));',
  '} catch (e) {',
  '  console.log("PROBE ERR:", e.message);',
  '}',
].join('\n');
fs.writeFileSync(out, code);
console.log('written', out);
