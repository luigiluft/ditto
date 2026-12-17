import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// True when the module was started directly (`node script.mjs`), also through a symlink or
// a Windows junction: both sides are compared after resolving to the real path.
export function isMain(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(importMetaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

// Run main, report the error in one line and exit 1. Playwright closes its browser when the
// Node process exits, so a failed run never leaves Chromium behind.
export function runMain(name, main) {
  main().catch((error) => {
    console.error(`${name} failed: ${error.message}`);
    process.exit(1);
  });
}
