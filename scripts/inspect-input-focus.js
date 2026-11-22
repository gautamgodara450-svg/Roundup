// Read-only diagnostics for a Metro-connected app. Never prints typed text.
// Usage: node scripts/inspect-input-focus.js
const WebSocket = require('ws');
const expression = `(() => {
  const modules = globalThis.__r?.getModules?.();
  const entries = modules ? [...modules.values()] : [];
  const exported = suffix => {
    const module = entries.find(value => value.verboseName?.replace(/\\\\/g, '/').endsWith(suffix));
    const value = module?.publicModule?.exports;
    return value?.default ?? value;
  };
  const state = exported('/TextInputState.js');
  const keyboard = exported('/Keyboard.js');
  const navigation = exported('/navigationContainerRef.ts');
  const input = state?.currentlyFocusedInput?.();
  const fields = [];
  if (${process.argv.includes('--fields')}) {
    for (const [index, ref] of (globalThis.__roundupInputHandles ?? []).entries()) {
      const field = { index, measured: false, focused: ref.current?.isFocused?.() };
      fields.push(field);
      ref.current?.measureInWindow?.((x, y, width, height) => Object.assign(field, { x, y, width, height, measured: true }));
    }
    const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    for (const id of hook?.renderers?.keys?.() ?? []) {
      for (const root of hook.getFiberRoots?.(id) ?? []) {
        const pending = [root.current];
        while (pending.length) {
          const fiber = pending.pop();
          if (!fiber) continue;
          const label = fiber.memoizedProps?.accessibilityLabel;
          if (['Name', 'Username', 'Bio', 'Search people'].includes(label) && fiber.stateNode?.measureInWindow) {
            const field = { label, measured: false };
            fields.push(field);
              fiber.stateNode.measureInWindow((x, y, width, height) => {
                Object.assign(field, { x, y, width, height, measured: true, focused: fiber.stateNode.isFocused?.() });
              });
          }
          if (fiber.sibling) pending.push(fiber.sibling);
          if (fiber.child) pending.push(fiber.child);
        }
      }
    }
  }
  const result = { stateAvailable: !!state, keyboardVisible: keyboard?.isVisible?.(),
    route: navigation?.navigationRef?.getCurrentRoute?.()?.name,
    hasFocusedInput: !!input,
    focusedInput: input?.currentProps?.accessibilityLabel ?? null,
    nativeTag: input?._nativeTag ?? null };
  globalThis.__roundupInputDiagnostics = { ...result, fields };
  return result;
})()`;

async function main() {
  const targets = await (await fetch('http://127.0.0.1:8081/json/list')).json();
  const target = targets.find(value => value.appId === 'com.roundup.app');
  if (!target) throw new Error('No Metro-connected Roundup runtime.');
  const socket = new WebSocket(target.webSocketDebuggerUrl, { origin: 'http://localhost:8081' });
  socket.on('unexpected-response', (_request, response) => {
    console.error(`Debugger handshake HTTP ${response.statusCode}`);
    response.resume();
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { socket.close(); reject(new Error('Runtime inspection timed out.')); }, 8_000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true },
    })));
    socket.addEventListener('error', event => { clearTimeout(timeout); reject(new Error(`Debugger connection failed: ${event.message || 'WebSocket handshake error'}`)); });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id === 1 && process.argv.includes('--fields') && !message.error && !message.result?.exceptionDetails) {
        setTimeout(() => socket.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: {
          expression: 'globalThis.__roundupInputDiagnostics', returnByValue: true,
        } })), 300);
        return;
      }
      if (message.id !== (process.argv.includes('--fields') ? 2 : 1)) return;
      clearTimeout(timeout);
      socket.close();
      if (message.error || message.result?.exceptionDetails) reject(new Error('Read-only focus inspection failed.'));
      else { console.log(JSON.stringify(message.result?.result?.value)); resolve(); }
    });
  });
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
