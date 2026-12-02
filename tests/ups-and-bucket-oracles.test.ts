import test from "node:test";
import assert from "node:assert/strict";
import {isReleaseAtLeast, validateUpsStatusPayload} from "../src/storage-oracles.js";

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
