// @ts-check
"use strict";

/**
 * The foreground watcher's own utility process (foregroundWatch.cjs, watchForegroundOffMain): runs the native
 * watcher here (the PowerShell script where that is missing), off the main process, and passes each change on. Ends
 * with the app; the script ends itself once this process is gone.
 */
const { watchForeground } = require("./foregroundWatch.cjs");

const port = process.parentPort;
// The native watcher's path comes from the main process (argv[2]); without one, the PowerShell script.
if (port) watchForeground((name, at) => port.postMessage({ name, at }), process.argv[2] || null);
