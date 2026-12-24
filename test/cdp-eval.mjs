// Debug helper: run one JS expression inside the running Ownora page.
// Usage: node test/cdp-eval.mjs "expression"   (app must run with --remote-debugging-port=9222)
// Set OWNORA_CDP_PORT to use another debug port.

const expr = process.argv[2];
if (!expr) {
  console.error('Give a JS expression.');
  process.exit(1);
}
const port = process.env.OWNORA_CDP_PORT || '9222';
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});
const result = await new Promise((resolve, reject) => {
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id !== 1) return;
    if (msg.result?.exceptionDetails) reject(new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text));
    else resolve(msg.result?.result?.value);
  });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
});
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
ws.close();
