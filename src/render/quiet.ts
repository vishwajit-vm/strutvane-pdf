/**
 * Silence the console in the render worker. Imported **first** by `worker.ts`, so it runs before
 * react-pdf loads.
 *
 * Why: react-pdf prints some warnings with `console.*` (a dropped image, a missing glyph), and a
 * worker's console output goes to the app's stdout, outside the framework's redacting logger.
 * Silencing it here, rather than piping the worker's stdio and discarding it, also lets an idle
 * worker stay unreferenced: piped stdio keeps the process alive.
 *
 * Listed in package.json `strutvane.allowConsole`: it is the one file that touches the console.
 *
 * @module
 */
const silent = (): void => undefined

for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const)
  console[method] = silent
