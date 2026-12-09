import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  assessSopRuntimeExtension,
  buildDefaultValidSopPack,
  buildTrainingFlowCustomSopPack,
  buildValidCustomSopPack,
  buildXssSopPack,
  buildXssTrainingFlowSopPack,
  extractSopDispositionCodes,
  extractSopOrganizationName,
  extractSopScenarioIds,
  extractSopSiteFeatures,
  extractSopSource,
  extractSopTrainingFlow,
  isV439Release,
  MALFORMED_SOP_JSON_PAYLOAD,
  SOP_CANARY_HIDDEN_LAB_IDS,
  SOP_CANARY_ORGANIZATION_NAME,
  SOP_CANARY_PROMOTED_LAB_IDS,
  SOP_CANARY_SITE_NOTE_LAB_ID,
  SOP_CANARY_SITE_NOTE_TEXT,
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

test("extractSopTrainingFlow reads trainingFlow from top-level, pack, sop, and activePack envelopes", () => {
  const sampleFlow = {
    autoHideDisabledFeatures: true,
    hiddenLabIds: [" op-5 ", "op-5", "", 42],
    promotedSpecialtyLabIds: ["op-4", " op-4 "],
    siteNotesByLabId: {
      " op-2 ": "  Secondary Bay 2 hold note  ",
      "op-3": "   ",
    },
  };
  const expected = {
    autoHideDisabledFeatures: true,
    hiddenLabIds: ["op-5"],
    promotedSpecialtyLabIds: ["op-4"],
    siteNotesByLabId: {"op-2": "Secondary Bay 2 hold note"},
  };

  assert.deepEqual(extractSopTrainingFlow({source: "default", trainingFlow: sampleFlow}), expected);
  assert.deepEqual(extractSopTrainingFlow({source: "default", pack: {trainingFlow: sampleFlow}}), expected);
  assert.deepEqual(extractSopTrainingFlow({sop: {trainingFlow: sampleFlow}}), expected);
  assert.deepEqual(extractSopTrainingFlow({activePack: {trainingFlow: sampleFlow}}), expected);
  assert.deepEqual(extractSopTrainingFlow({trainingFlow: {autoHideDisabledFeatures: false}}), {
    autoHideDisabledFeatures: false,
    hiddenLabIds: [],
    promotedSpecialtyLabIds: [],
    siteNotesByLabId: {},
  });
  assert.equal(extractSopTrainingFlow({source: "default"}), null);
  assert.equal(extractSopTrainingFlow({source: "default", trainingFlow: null}), null);
  assert.equal(extractSopTrainingFlow(null), null);
});

test("extractSopSiteFeatures reads siteFeatures.cargoUffEnabled across top-level and nested envelopes", () => {
  assert.deepEqual(extractSopSiteFeatures({source: "default", siteFeatures: {cargoUffEnabled: true}}), {
    cargoUffEnabled: true,
  });
  assert.deepEqual(extractSopSiteFeatures({source: "default", siteFeatures: {cargoUffEnabled: false}}), {
    cargoUffEnabled: false,
  });
  assert.deepEqual(extractSopSiteFeatures({pack: {siteFeatures: {cargoUffEnabled: true}}}), {
    cargoUffEnabled: true,
  });
  assert.deepEqual(extractSopSiteFeatures({sop: {siteFeatures: {cargoUffEnabled: false}}}), {
    cargoUffEnabled: false,
  });
  assert.deepEqual(extractSopSiteFeatures({activePack: {siteFeatures: {}}}), {
    cargoUffEnabled: null,
  });
  assert.equal(extractSopSiteFeatures({source: "default"}), null);
  assert.equal(extractSopSiteFeatures(null), null);
});

test("buildTrainingFlowCustomSopPack and buildXssTrainingFlowSopPack build valid and adversarial trainingFlow packs", () => {
  const template = {
    source: "default",
    customActive: false,
    loadedAt: "2026-12-08T00:00:00Z",
    sha256: "b".repeat(64),
    siteFeatures: {cargoUffEnabled: false},
    ...buildDefaultValidSopPack("Template Org"),
    customSiteBanner: "Preserve Template Banner",
  };
  const custom = buildTrainingFlowCustomSopPack(template, "Custom Flow Port");
  assert.equal(custom.organizationName, "Custom Flow Port");
  assert.equal(custom.customSiteBanner, "Preserve Template Banner");
  assert.equal("source" in custom, false);
  assert.equal("siteFeatures" in custom, false);
  assert.deepEqual(extractSopTrainingFlow(custom), {
    autoHideDisabledFeatures: true,
    hiddenLabIds: ["op-5"],
    promotedSpecialtyLabIds: ["op-4"],
    siteNotesByLabId: {
      "op-2": "Regression Site Note: Divert gamma alarms over 500 cps to Secondary Bay 2.",
    },
  });
  assert.deepEqual(validateSopDocument(custom, "customTrainingFlow"), []);

  const xssFlowPack = buildXssTrainingFlowSopPack(template);
  assert.doesNotMatch(String(xssFlowPack.organizationName), /<script/i);
  const xssFlow = extractSopTrainingFlow(xssFlowPack);
  assert.ok(xssFlow !== null);
  assert.match(xssFlow.siteNotesByLabId["op-2"] ?? "", /<script>alert\("xss"\)<\/script>/i);
  const validationErrors = validateSopDocument(xssFlowPack, "xssFlowPack");
  assert.ok(validationErrors.some((e) => e.includes("<script>")));
});

function makeEmptyTrainingFlow() {
  return {
    autoHideDisabledFeatures: true,
    hiddenLabIds: [] as string[],
    promotedSpecialtyLabIds: [] as string[],
    siteNotesByLabId: {} as Record<string, string>,
  };
}

function makeHappyTrainingFlowObservation(
  overrides: Partial<SopRuntimeExtensionObservation> = {},
): SopRuntimeExtensionObservation {
  const defaultBody = makeDefaultSopResponse({
    trainingFlow: makeEmptyTrainingFlow(),
    siteFeatures: {cargoUffEnabled: false},
  });
  const customBody = {
    source: "custom",
    ...buildTrainingFlowCustomSopPack(defaultBody, SOP_CANARY_ORGANIZATION_NAME),
    siteFeatures: {cargoUffEnabled: false},
  };
  return makeHappySopObservation({
    initialGet: {status: 200, body: defaultBody},
    templateGet: {
      status: 200,
      body: {
        ...buildDefaultValidSopPack("Your Organization Name"),
        trainingFlow: makeEmptyTrainingFlow(),
      },
    },
    xssSiteNotePostStatus: 400,
    postInvalidGet: {status: 200, body: defaultBody},
    expectedHiddenLabIds: SOP_CANARY_HIDDEN_LAB_IDS,
    expectedPromotedLabIds: SOP_CANARY_PROMOTED_LAB_IDS,
    expectedSiteNoteLabId: SOP_CANARY_SITE_NOTE_LAB_ID,
    expectedSiteNoteSubstring: SOP_CANARY_SITE_NOTE_TEXT,
    customUploadPost: {status: 200, body: customBody},
    afterCustomUploadGet: {status: 200, body: customBody},
    resetOrDeleteResponse: {status: 200, body: defaultBody},
    afterResetGet: {status: 200, body: defaultBody},
    ui: {
      extensionsNavStatus: 200,
      extensionsSopTabVisible: true,
      extensionsSopPanelVisible: true,
      trainingFlowEditorVisible: true,
      helpDialogOpened: true,
      helpSopViewerVisible: true,
      newPageErrors: 0,
    },
    ...overrides,
  });
}

test("assessSopRuntimeExtension passes on full SOP + trainingFlow round-trip", () => {
  const result = assessSopRuntimeExtension(makeHappyTrainingFlowObservation());
  assert.equal(result.passed, true, result.failures.join(" | "));
  assert.equal(result.invalidRejectionOk, true);
  assert.equal(result.customUploadOk, true);
  assert.equal(result.resetRestoreOk, true);
  assert.equal(result.uiOk, true);
  assert.deepEqual(result.customTrainingFlow?.hiddenLabIds, ["op-5"]);
  assert.deepEqual(result.customTrainingFlow?.promotedSpecialtyLabIds, ["op-4"]);
  assert.equal(result.customTrainingFlow?.siteNotesByLabId["op-2"], SOP_CANARY_SITE_NOTE_TEXT);
  assert.deepEqual(result.restoredTrainingFlow?.hiddenLabIds, []);
  assert.deepEqual(result.restoredTrainingFlow?.promotedSpecialtyLabIds, []);
  assert.deepEqual(result.restoredTrainingFlow?.siteNotesByLabId, {});
  assert.deepEqual(result.failures, []);
});

test("assessSopRuntimeExtension fails when custom trainingFlow drops hidden op-5, promoted op-4, or op-2 site note", () => {
  const droppedHiddenBody = makeCustomSopResponse(SOP_CANARY_ORGANIZATION_NAME, {
    trainingFlow: {
      autoHideDisabledFeatures: true,
      hiddenLabIds: [],
      promotedSpecialtyLabIds: ["op-4"],
      siteNotesByLabId: {"op-2": SOP_CANARY_SITE_NOTE_TEXT},
    },
  });
  const droppedHidden = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      afterCustomUploadGet: {status: 200, body: droppedHiddenBody},
    }),
  );
  assert.equal(droppedHidden.passed, false);
  assert.equal(droppedHidden.customUploadOk, false);
  assert.ok(droppedHidden.failures.some((f) => f.includes("hiddenLabIds") && f.includes("op-5")));

  const missingPromotedAndNoteBody = makeCustomSopResponse(SOP_CANARY_ORGANIZATION_NAME, {
    trainingFlow: {
      autoHideDisabledFeatures: true,
      hiddenLabIds: ["op-5"],
      promotedSpecialtyLabIds: [],
      siteNotesByLabId: {"op-2": "Unrelated note"},
    },
  });
  const missingPromotedAndNote = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      afterCustomUploadGet: {status: 200, body: missingPromotedAndNoteBody},
    }),
  );
  assert.equal(missingPromotedAndNote.passed, false);
  assert.equal(missingPromotedAndNote.customUploadOk, false);
  assert.ok(missingPromotedAndNote.failures.some((f) => f.includes("promotedSpecialtyLabIds") && f.includes("op-4")));
  assert.ok(missingPromotedAndNote.failures.some((f) => f.includes("siteNotesByLabId") && f.includes("op-2")));
});

test("assessSopRuntimeExtension fails when XSS trainingFlow site note returns 200 instead of 400", () => {
  const acceptedSiteNoteXss = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      xssSiteNotePostStatus: 200,
      postInvalidGet: {
        status: 200,
        body: makeDefaultSopResponse({
          trainingFlow: {
            autoHideDisabledFeatures: true,
            hiddenLabIds: [],
            promotedSpecialtyLabIds: [],
            siteNotesByLabId: {"op-2": '<script>alert("xss")</script>'},
          },
        }),
      },
    }),
  );
  assert.equal(acceptedSiteNoteXss.passed, false);
  assert.equal(acceptedSiteNoteXss.invalidRejectionOk, false);
  assert.ok(
    acceptedSiteNoteXss.failures.some(
      (f) => f.includes("trainingFlow.siteNotesByLabId") && f.includes("HTTP 200"),
    ),
  );
  assert.ok(acceptedSiteNoteXss.failures.some((f) => f.includes("mutated trainingFlow")));
});

test("assessSopRuntimeExtension fails when DELETE/reset leaves trainingFlow residue or drops trainingFlow", () => {
  const residueAfterReset = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      afterResetGet: {
        status: 200,
        body: makeDefaultSopResponse({
          trainingFlow: {
            autoHideDisabledFeatures: true,
            hiddenLabIds: ["op-5"],
            promotedSpecialtyLabIds: ["op-4"],
            siteNotesByLabId: {"op-2": SOP_CANARY_SITE_NOTE_TEXT},
          },
        }),
      },
    }),
  );
  assert.equal(residueAfterReset.passed, false);
  assert.equal(residueAfterReset.resetRestoreOk, false);
  assert.ok(residueAfterReset.failures.some((f) => f.includes("hiddenLabIds not restored to empty")));
  assert.ok(residueAfterReset.failures.some((f) => f.includes("promotedSpecialtyLabIds not restored to empty")));
  assert.ok(residueAfterReset.failures.some((f) => f.includes("siteNotesByLabId still retains note")));

  const missingAfterReset = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      afterResetGet: {
        status: 200,
        body: makeDefaultSopResponse(),
      },
    }),
  );
  assert.equal(missingAfterReset.passed, false);
  assert.equal(missingAfterReset.resetRestoreOk, false);
  assert.ok(missingAfterReset.failures.some((f) => f.includes("post-reset SOP missing trainingFlow")));
});

test("assessSopRuntimeExtension fails UI check when trainingFlowEditorVisible is explicitly false", () => {
  const missingEditor = assessSopRuntimeExtension(
    makeHappyTrainingFlowObservation({
      ui: {
        extensionsNavStatus: 200,
        extensionsSopTabVisible: true,
        extensionsSopPanelVisible: true,
        trainingFlowEditorVisible: false,
        helpDialogOpened: true,
        helpSopViewerVisible: true,
        newPageErrors: 0,
      },
    }),
  );
  assert.equal(missingEditor.passed, false);
  assert.equal(missingEditor.uiOk, false);
  assert.ok(missingEditor.failures.some((f) => f.includes("sop-training-flow-editor")));
});

test("runtime-extensions scenario wires SOP extension endpoints, trainingFlow probes, cleanup, and UI checks cleanly", () => {
  const src = readFileSync(join(REPO_ROOT, "src/scenarios/extensions-and-uff.ts"), "utf8");
  assert.match(src, /SOP_EXTENSION_ENDPOINTS/);
  assert.match(src, /assessSopRuntimeExtension/);
  assert.match(src, /MALFORMED_SOP_JSON_PAYLOAD/);
  assert.match(src, /buildXssSopPack/);
  assert.match(src, /buildXssTrainingFlowSopPack/);
  assert.match(src, /buildValidCustomSopPack/);
  assert.match(src, /buildTrainingFlowCustomSopPack/);
  assert.match(src, /extractSopTrainingFlow/);
  assert.match(src, /sop-training-flow-editor/);
  assert.match(src, /navbar-help-button/);
  assert.match(src, /\/extensions\?tab=sop/);
  assert.equal(SOP_EXTENSION_ENDPOINTS.active, "/sensorhub/oscar/extensions/sop");
  assert.equal(SOP_EXTENSION_ENDPOINTS.template, "/sensorhub/oscar/extensions/sop/template");
});
