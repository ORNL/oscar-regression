import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import test from "node:test";

const REPO_ROOT = resolve(import.meta.dirname, "..");

test("v4.6.5 training-sandbox scenario honors WebRelay mastery gate and Mystery Triage neutral selects", () => {
  const sandboxSrc = readFileSync(join(REPO_ROOT, "src/scenarios/sandbox-webrelay-federation.ts"), "utf8");

  // Lab S.4 (adm-5) mastery gate: opens WebRelay dialog and pulses gamma coil if staging alone didn't auto-verify
  assert.match(sandboxSrc, /training-inject-stage_webrelay_demo/);
  assert.match(sandboxSrc, /webrelay-open-header-btn/);
  assert.match(sandboxSrc, /webrelay-btn-pulse-gamma/);
  assert.match(sandboxSrc, /\/webrelay\/control/);

  // Lab 1.4 (op-2) Mystery Triage: selects code + secondary dropdowns and awaits transit-settle button enablement
  assert.match(sandboxSrc, /training-mystery-code-select/);
  assert.match(sandboxSrc, /training-mystery-secondary-select/);
  assert.match(sandboxSrc, /training-mystery-grade-btn/);
  assert.match(sandboxSrc, /!btn\.disabled/);
});
