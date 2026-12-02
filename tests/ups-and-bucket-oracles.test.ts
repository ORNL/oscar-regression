import test from "node:test";
import assert from "node:assert/strict";
import {
  assessNodeFormHttpsState,
  isReleaseAtLeast,
  selectTopOcrContainerCandidate,
  validateUpsStatusPayload,
} from "../src/storage-oracles.js";

test("isReleaseAtLeast compares semantic release versions accurately", () => {
  assert.equal(isReleaseAtLeast("4.0.4", 4, 0, 4), true);
  assert.equal(isReleaseAtLeast("4.0.4-rc.1", 4, 0, 4), true);
  assert.equal(isReleaseAtLeast("4.1.0", 4, 0, 4), true);
  assert.equal(isReleaseAtLeast("5.0.0", 4, 0, 4), true);
  assert.equal(isReleaseAtLeast("4.0.3", 4, 0, 4), false);
  assert.equal(isReleaseAtLeast("3.12.9", 4, 0, 4), false);
  assert.equal(isReleaseAtLeast("dev", 4, 0, 4), false);
});

test("validateUpsStatusPayload accepts valid unconfigured and configured UPS states", () => {
  assert.deepEqual(
    validateUpsStatusPayload({configured: false, available: false, stale: false, status: "UNCONFIGURED"}),
    {valid: true, configured: false, status: "UNCONFIGURED"},
  );
  for (const status of ["ONLINE", "ON_BATTERY", "LOW_BATTERY", "SHUTTING_DOWN", "COMMS_LOST", "STALE"]) {
    assert.deepEqual(
      validateUpsStatusPayload({configured: true, available: true, stale: status === "STALE", status}),
      {valid: true, configured: true, status},
    );
  }
});

test("validateUpsStatusPayload rejects malformed or inconsistent UPS payloads", () => {
  assert.equal(validateUpsStatusPayload(null).valid, false);
  assert.equal(validateUpsStatusPayload([]).valid, false);
  assert.equal(validateUpsStatusPayload({configured: false, status: "ONLINE"}).valid, false);
  assert.equal(validateUpsStatusPayload({configured: true, status: "ONLINE"}).valid, false);
  assert.equal(validateUpsStatusPayload({configured: true, available: true, status: "UNKNOWN"}).valid, false);
});

test("assessNodeFormHttpsState enforces HTTPS-only notice on 4.0.4+ while supporting legacy <=4.0.3 checkbox", () => {
  assert.deepEqual(
    assessNodeFormHttpsState({
      httpsNoticeVisible: true,
      legacyCheckboxVisible: false,
      legacyCheckboxChecked: false,
      expectedRelease: "4.0.4",
    }),
    {valid: true, mode: "enforced-https"},
  );
  assert.deepEqual(
    assessNodeFormHttpsState({
      httpsNoticeVisible: false,
      legacyCheckboxVisible: true,
      legacyCheckboxChecked: true,
      expectedRelease: "4.0.4",
    }),
    {valid: false, mode: "invalid"},
  );
  assert.deepEqual(
    assessNodeFormHttpsState({
      httpsNoticeVisible: true,
      legacyCheckboxVisible: true,
      legacyCheckboxChecked: true,
      expectedRelease: "4.0.4",
    }),
    {valid: false, mode: "invalid"},
  );
  assert.deepEqual(
    assessNodeFormHttpsState({
      httpsNoticeVisible: false,
      legacyCheckboxVisible: true,
      legacyCheckboxChecked: true,
      expectedRelease: "4.0.3",
    }),
    {valid: true, mode: "legacy-checkbox"},
  );
  assert.deepEqual(
    assessNodeFormHttpsState({
      httpsNoticeVisible: false,
      legacyCheckboxVisible: true,
      legacyCheckboxChecked: false,
      expectedRelease: "4.0.3",
    }),
    {valid: false, mode: "invalid"},
  );
});

test("selectTopOcrContainerCandidate prefers highest-confidence and highest-readCount checksum-valid container", () => {
  const candidates = [
    {idType: "plate", normalizedValue: "EPT12", checksumValid: false, confidence: 0.99, readCount: 5},
    {idType: "container", normalizedValue: "TLLU8185437", checksumValid: true, confidence: 0.82, readCount: 2},
    {idType: "container", normalizedValue: "CMAU0803861", checksumValid: true, confidence: 0.94, readCount: 4},
    {idType: "container", normalizedValue: "BAD00000000", checksumValid: false, confidence: 0.99, readCount: 10},
  ];
  const top = selectTopOcrContainerCandidate(candidates, v => v === "TLLU8185437" || v === "CMAU0803861");
  assert.equal(top?.normalizedValue, "CMAU0803861");
  const tie = selectTopOcrContainerCandidate(
    [
      {idType: "container", normalizedValue: "TLLU8185437", checksumValid: true, confidence: 0.91, readCount: 1},
      {idType: "container", normalizedValue: "CMAU0803861", checksumValid: true, confidence: 0.91, readCount: 3},
    ],
    () => true,
  );
  assert.equal(tie?.normalizedValue, "CMAU0803861");
});
