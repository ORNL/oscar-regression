import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  assessSopRuntimeExtension,
  buildDefaultValidSopPack,
  buildValidCustomSopPack,
  buildXssSopPack,
  extractSopDispositionCodes,
  extractSopOrganizationName,
  extractSopScenarioIds,
  extractSopSource,
  isV439Release,
  MALFORMED_SOP_JSON_PAYLOAD,
  SOP_CANARY_ORGANIZATION_NAME,
  SOP_EXTENSION_ENDPOINTS,
  SOP_REQUIRED_DISPOSITION_CODES,
  SOP_REQUIRED_SCENARIO_IDS,
  validateSopDocument,
  type SopRuntimeExtensionObservation,
} from "../src/sop-extension.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function makeDefaultSopResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source: "default",
    ...buildDefaultValidSopPack("OSCAR Default Standard Operating Procedure"),
    ...overrides,
  };
}

function makeCustomSopResponse(
  organizationName: string = SOP_CANARY_ORGANIZATION_NAME,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source: "custom",
    ...buildDefaultValidSopPack(organizationName),
    ...overrides,
  };
}

function makeHappySopObservation(
  overrides: Partial<SopRuntimeExtensionObservation> = {},
): SopRuntimeExtensionObservation {
  const defaultBody = makeDefaultSopResponse();
  const customBody = makeCustomSopResponse();
  return {
    initialGet: {status: 200, body: defaultBody},
    templateGet: {status: 200, body: buildDefaultValidSopPack("Your Organization Name")},
    malformedJsonPostStatus: 400,
    xssPayloadPostStatus: 400,
    postInvalidGet: {status: 200, body: defaultBody},
    expectedCustomOrganizationName: SOP_CANARY_ORGANIZATION_NAME,
    customUploadPost: {status: 200, body: customBody},
    afterCustomUploadGet: {status: 200, body: customBody},
    resetOrDeleteResponse: {status: 200, body: defaultBody},
    afterResetGet: {status: 200, body: defaultBody},
    ui: {
      extensionsNavStatus: 200,
      extensionsSopTabVisible: true,
      extensionsSopPanelVisible: true,
      helpDialogOpened: true,
      helpSopViewerVisible: true,
      newPageErrors: 0,
    },
    ...overrides,
  };
}

test("isV439Release gates Organization SOP Extension cleanly at >= 4.3.9", () => {
  assert.equal(isV439Release("4.3.0"), false);
  assert.equal(isV439Release("4.3.8"), false);
  assert.equal(isV439Release("4.3.9-rc.1"), true);
  assert.equal(isV439Release("4.3.9"), true);
  assert.equal(isV439Release("4.4.0"), true);
});

test("assessSopRuntimeExtension passes on complete v4.3.9 default -> invalid 400 -> custom -> DELETE restore -> UI lifecycle", () => {
  const result = assessSopRuntimeExtension(makeHappySopObservation());
  assert.equal(result.passed, true, result.failures.join(" | "));
  assert.equal(result.initialGetOk, true);
  assert.equal(result.templateOk, true);
  assert.equal(result.invalidRejectionOk, true);
  assert.equal(result.customUploadOk, true);
  assert.equal(result.resetRestoreOk, true);
  assert.equal(result.uiOk, true);
  assert.equal(result.initialSource, "default");
  assert.equal(result.scenarioCount, SOP_REQUIRED_SCENARIO_IDS.length);
  assert.equal(result.dispositionCodeCount, SOP_REQUIRED_DISPOSITION_CODES.length);
  assert.equal(result.customOrganizationName, SOP_CANARY_ORGANIZATION_NAME);
  assert.equal(result.restoredSource, "default");
  assert.deepEqual(result.failures, []);

  // Also accepts HTTP 204 No Content on DELETE /sensorhub/oscar/extensions/sop
  const res204 = assessSopRuntimeExtension(
    makeHappySopObservation({resetOrDeleteResponse: {status: 204, body: null}}),
  );
  assert.equal(res204.passed, true, res204.failures.join(" | "));
});

test("SOP extractors support both array and map representations for scenarios and dispositionGuidance codes 1-11", () => {
  const mapShaped = {
    source: "default",
    organizationName: "Map Shaped Org",
    scenarios: Object.fromEntries(
      SOP_REQUIRED_SCENARIO_IDS.map((id) => [id, {title: `Scenario ${id}`, steps: ["Step 1"]}]),
    ),
    dispositionGuidance: SOP_REQUIRED_DISPOSITION_CODES.map((code) => ({
      code: Number(code),
      label: `Code ${code}`,
      guidance: `Guidance for code ${code}`,
    })),
  };

  assert.equal(extractSopSource(mapShaped), "default");
  assert.equal(extractSopOrganizationName(mapShaped), "Map Shaped Org");
  assert.deepEqual(extractSopScenarioIds(mapShaped), [...SOP_REQUIRED_SCENARIO_IDS].sort());
  assert.deepEqual(extractSopDispositionCodes(mapShaped), [...SOP_REQUIRED_DISPOSITION_CODES]);
  assert.deepEqual(validateSopDocument(mapShaped, "mapShaped", {expectedSource: "default"}), []);
});

test("assessSopRuntimeExtension catches missing required triage scenarios or missing dispositionGuidance codes", () => {
  const missingScenarioAndCode = makeDefaultSopResponse({
    triageScenarios: (buildDefaultValidSopPack().triageScenarios as Array<{id: string}>).filter(
      (s) => s.id !== "neutron-snm" && s.id !== "ups-power-loss",
    ),
    dispositionGuidance: Object.fromEntries(
      Object.entries(buildDefaultValidSopPack().dispositionGuidance as Record<string, string>).filter(
        ([k]) => k !== "1" && k !== "11",
      ),
    ),
  });

  const result = assessSopRuntimeExtension(
    makeHappySopObservation({
      initialGet: {status: 200, body: missingScenarioAndCode},
      postInvalidGet: {status: 200, body: missingScenarioAndCode},
    }),
  );
  assert.equal(result.passed, false);
  assert.equal(result.initialGetOk, false);
  assert.ok(result.failures.some((f) => f.includes("neutron-snm") && f.includes("ups-power-loss")));
  assert.ok(result.failures.some((f) => f.includes("missing dispositionGuidance codes: 1, 11")));
});

test("assessSopRuntimeExtension catches accepted malformed JSON, accepted <script> XSS, or silent mutation", () => {
  assert.throws(() => JSON.parse(MALFORMED_SOP_JSON_PAYLOAD));
  const xssPack = buildXssSopPack(buildDefaultValidSopPack("Template Org"));
  assert.match(String(xssPack.organizationName), /<script>/i);

  const acceptedInvalid = assessSopRuntimeExtension(
    makeHappySopObservation({
      malformedJsonPostStatus: 200,
      xssPayloadPostStatus: 200,
      postInvalidGet: {status: 200, body: makeCustomSopResponse("Mutated By Invalid Request")},
    }),
  );
  assert.equal(acceptedInvalid.passed, false);
  assert.equal(acceptedInvalid.invalidRejectionOk, false);
  assert.ok(acceptedInvalid.failures.some((f) => f.includes("malformed JSON") && f.includes("HTTP 200")));
  assert.ok(acceptedInvalid.failures.some((f) => f.includes("XSS <script>") && f.includes("HTTP 200")));
  assert.ok(acceptedInvalid.failures.some((f) => f.includes("mutated source")));
  assert.ok(acceptedInvalid.failures.some((f) => f.includes("mutated organizationName")));
});

test("assessSopRuntimeExtension catches custom upload source/organizationName mismatch and incomplete DELETE reset residue", () => {
  const customNotActive = assessSopRuntimeExtension(
    makeHappySopObservation({
      afterCustomUploadGet: {
        status: 200,
        body: makeDefaultSopResponse({organizationName: "Wrong Org"}),
      },
      afterResetGet: {
        status: 200,
        body: makeCustomSopResponse(SOP_CANARY_ORGANIZATION_NAME),
      },
    }),
  );
  assert.equal(customNotActive.passed, false);
  assert.equal(customNotActive.customUploadOk, false);
  assert.equal(customNotActive.resetRestoreOk, false);
  assert.ok(customNotActive.failures.some((f) => f.includes('customSop.source=default (expected "custom")')));
  assert.ok(customNotActive.failures.some((f) => f.includes("customSop.organizationName")));
  assert.ok(customNotActive.failures.some((f) => f.includes('restoredSop.source=custom (expected "default")')));
  assert.ok(customNotActive.failures.some((f) => f.includes("still reflects custom regression organizationName")));
});

test("assessSopRuntimeExtension preserves pre-existing custom site SOP without mutating it", () => {
  const siteCustom = makeCustomSopResponse("Pre-Existing Port Customs SOP");
  const obs = makeHappySopObservation({
    initialGet: {status: 200, body: siteCustom},
    postInvalidGet: {status: 200, body: siteCustom},
    preservedPreExistingCustom: true,
  });
  delete obs.customUploadPost;
  delete obs.afterCustomUploadGet;
  delete obs.resetOrDeleteResponse;
  delete obs.afterResetGet;

  const result = assessSopRuntimeExtension(obs);
  assert.equal(result.passed, true, result.failures.join(" | "));
  assert.equal(result.initialSource, "custom");
  assert.ok(result.summary.includes("lifecycle=preserved-custom"));
});

test("assessSopRuntimeExtension fails closed when /extensions SOP tab or Help (?) Triage Playbook & Org SOP viewer is missing", () => {
  const missingUi = assessSopRuntimeExtension(
    makeHappySopObservation({
      ui: {
        extensionsNavStatus: 200,
        extensionsSopTabVisible: false,
        extensionsSopPanelVisible: false,
        helpDialogOpened: true,
        helpSopViewerVisible: false,
        newPageErrors: 1,
      },
    }),
  );
  assert.equal(missingUi.passed, false);
  assert.equal(missingUi.uiOk, false);
  assert.ok(missingUi.failures.some((f) => f.includes("Organization SOP tab")));
  assert.ok(missingUi.failures.some((f) => f.includes("SOP tab panel")));
  assert.ok(missingUi.failures.some((f) => f.includes("Triage Playbook & Org SOP viewer")));
  assert.ok(missingUi.failures.some((f) => f.includes("raised 1 page error(s)")));
});

test("buildValidCustomSopPack clones downloaded template fields cleanly while stripping response-only status metadata", () => {
  const template = {
    source: "default",
    customActive: false,
    loadedAt: "2026-12-08T00:00:00Z",
    sha256: "a".repeat(64),
    ...buildDefaultValidSopPack("Template Org"),
    customSiteBanner: "Preserve Extra Template Fields",
  };
  const custom = buildValidCustomSopPack(template, "Custom Port Alpha");
  assert.equal(custom.organizationName, "Custom Port Alpha");
  assert.equal(custom.customSiteBanner, "Preserve Extra Template Fields");
  assert.equal("source" in custom, false);
  assert.equal("customActive" in custom, false);
  assert.equal("loadedAt" in custom, false);
  assert.equal("sha256" in custom, false);
});

test("runtime-extensions scenario wires SOP extension endpoints, cleanup, and UI checks cleanly", () => {
  const src = readFileSync(join(REPO_ROOT, "src/scenarios/extensions-and-uff.ts"), "utf8");
  assert.match(src, /SOP_EXTENSION_ENDPOINTS/);
  assert.match(src, /assessSopRuntimeExtension/);
  assert.match(src, /MALFORMED_SOP_JSON_PAYLOAD/);
  assert.match(src, /buildXssSopPack/);
  assert.match(src, /buildValidCustomSopPack/);
  assert.match(src, /navbar-help-button/);
  assert.match(src, /\/extensions\?tab=sop/);
  assert.equal(SOP_EXTENSION_ENDPOINTS.active, "/sensorhub/oscar/extensions/sop");
  assert.equal(SOP_EXTENSION_ENDPOINTS.template, "/sensorhub/oscar/extensions/sop/template");
});
