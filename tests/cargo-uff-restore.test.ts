import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCargoUffRestorePayload,
  validateCargoUffInitialIndexingContract,
} from "../src/scenarios.js";

test("buildCargoUffRestorePayload returns undefined when Cargo UFF was disabled prior to regression", () => {
  assert.equal(buildCargoUffRestorePayload(undefined, {}), undefined);
  assert.equal(buildCargoUffRestorePayload({enabled: false, sourceType: "smb"}, {cargoUffSmbShare: "\\\\nas.port.local\\oscar-uff"}), undefined);
});

test("buildCargoUffRestorePayload reconstructs SMB save-config payload with env password fallback", () => {
  const payload = buildCargoUffRestorePayload(
    {
      enabled: true,
      sourceType: "smb",
      shareUrl: "\\\\nas.port.local\\oscar-uff",
      subPath: "smb-date-archive",
      domain: "WORKGROUP",
      username: "nii_reader",
      correlationWindowMinutes: 45,
      allowFuzzyOcrMatch: true,
    },
    {
      cargoUffSmbPassword: "synthetic-test-secret",
    },
  );
  assert.deepEqual(payload, {
    action: "save-config",
    enabled: true,
    sourceType: "smb",
    shareUrl: "\\\\nas.port.local\\oscar-uff",
    subPath: "smb-date-archive",
    domain: "WORKGROUP",
    username: "nii_reader",
    password: "synthetic-test-secret",
    correlationWindowMinutes: 45,
    allowFuzzyOcrMatch: true,
  });
});

test("buildCargoUffRestorePayload reconstructs local directory save-config payload", () => {
  const payload = buildCargoUffRestorePayload(
    {
      enabled: true,
      sourceType: "local",
      localPath: "/srv/oscar/uff-drop",
      correlationWindowMinutes: 30,
      allowFuzzyOcrMatch: false,
    },
    {},
  );
  assert.deepEqual(payload, {
    action: "save-config",
    enabled: true,
    sourceType: "local",
    localPath: "/srv/oscar/uff-drop",
    correlationWindowMinutes: 30,
    allowFuzzyOcrMatch: false,
  });
});

test("validateCargoUffInitialIndexingContract enforces boolean initialIndexing and false whenever indexedCount > 0", () => {
  // Background refresh after archives already indexed -> initialIndexing MUST be false
  const bgRefresh = validateCargoUffInitialIndexingContract({
    enabled: true,
    indexedCount: 12000,
    indexing: true,
    initialIndexing: false,
  });
  assert.equal(bgRefresh.valid, true);
  assert.equal(bgRefresh.indexedCount, 12000);
  assert.equal(bgRefresh.initialIndexing, false);

  // Wrapped /extensions/status payload when disabled still requires fields when requireFieldsWhenDisabled=true
  const wrappedDisabled = validateCargoUffInitialIndexingContract(
    {uff: {enabled: false, indexedCount: 0, indexing: false, initialIndexing: false}},
    {requireFieldsWhenDisabled: true},
  );
  assert.equal(wrappedDisabled.valid, true);
  assert.equal(wrappedDisabled.initialIndexing, false);

  // Minimal /extensions/uff/active disabled payload passes when requireFieldsWhenDisabled is false
  const minimalDisabled = validateCargoUffInitialIndexingContract({enabled: false});
  assert.equal(minimalDisabled.valid, true);
  assert.equal(minimalDisabled.enabled, false);

  // Initial cold indexing (indexing=true, indexedCount=0) -> initialIndexing=true is valid
  const coldIndexing = validateCargoUffInitialIndexingContract({
    enabled: true,
    indexedCount: 0,
    indexing: true,
    initialIndexing: true,
  });
  assert.equal(coldIndexing.valid, true);
  assert.equal(coldIndexing.initialIndexing, true);

  // Fail cases: initialIndexing=true when indexedCount > 0
  const staleBannerLeak = validateCargoUffInitialIndexingContract({
    enabled: true,
    indexedCount: 42,
    indexing: true,
    initialIndexing: true,
  });
  assert.equal(staleBannerLeak.valid, false);
  assert.ok(staleBannerLeak.reason?.includes("must be false"));

  // Fail cases: missing initialIndexing, non-boolean indexing, or inconsistent false during cold indexing
  assert.equal(
    validateCargoUffInitialIndexingContract({enabled: true, indexedCount: 5, indexing: false}).valid,
    false,
  );
  assert.equal(
    validateCargoUffInitialIndexingContract({enabled: true, indexedCount: 0, indexing: true, initialIndexing: false}).valid,
    false,
  );
  assert.equal(
    validateCargoUffInitialIndexingContract({enabled: true, indexedCount: 0, indexing: false, initialIndexing: true}).valid,
    false,
  );
  assert.equal(validateCargoUffInitialIndexingContract(null).valid, false);
});
