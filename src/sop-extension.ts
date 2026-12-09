/**
 * Pure, unit-testable helpers and assessment oracles for OSCAR v4.3.9+
 * Pluggable Organization SOP Extension (`GET/POST/DELETE /sensorhub/oscar/extensions/sop`,
 * `GET /sensorhub/oscar/extensions/sop/template`, `/extensions` SOP tab, and
 * Help (`?`) Triage Playbook & Organization SOP viewer).
 */

import {isReleaseAtLeast} from "./storage-oracles.js";

export const SOP_EXTENSION_ENDPOINTS = {
  active: "/sensorhub/oscar/extensions/sop",
  template: "/sensorhub/oscar/extensions/sop/template",
  reset: "/sensorhub/oscar/extensions/sop/reset",
} as const;

export const SOP_REQUIRED_SCENARIO_IDS = [
  "neutron-snm",
  "gamma-point-source",
  "norm-and-extended",
  "detector-fault-offline",
  "ups-power-loss",
  "hub-network-offline",
] as const;

export type SopRequiredScenarioId = (typeof SOP_REQUIRED_SCENARIO_IDS)[number];

export const SOP_REQUIRED_DISPOSITION_CODES = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
] as const;

export const SOP_CANARY_ORGANIZATION_NAME = "Regression Port Radiation Authority SOP";

export const SOP_CANARY_HIDDEN_LAB_IDS = ["op-5"] as const;
export const SOP_CANARY_PROMOTED_LAB_IDS = ["op-4"] as const;
export const SOP_CANARY_SITE_NOTE_LAB_ID = "op-2";
export const SOP_CANARY_SITE_NOTE_TEXT =
  "Regression Site Note: Divert gamma alarms over 500 cps to Secondary Bay 2.";

export const MALFORMED_SOP_JSON_PAYLOAD =
  '{"organizationName": "Regression Malformed SOP", "triageScenarios": [';

export const XSS_SCRIPT_PATTERN = /<\s*\/?\s*script\b/i;

export interface SopTrainingFlow {
  autoHideDisabledFeatures: boolean;
  hiddenLabIds: string[];
  promotedSpecialtyLabIds: string[];
  siteNotesByLabId: Record<string, string>;
}

export interface SopSiteFeatures {
  cargoUffEnabled: boolean | null;
}

export interface SopExtHttpObservation {
  status: number;
  body: unknown;
  rawText?: string;
}

export interface SopExtensionUiObservation {
  extensionsNavStatus: number;
  extensionsSopTabVisible: boolean;
  extensionsSopPanelVisible: boolean;
  /** Optional visibility check for /extensions?tab=sop Organization Training Flow editor (`sop-training-flow-editor`) */
  trainingFlowEditorVisible?: boolean;
  helpDialogOpened: boolean;
  helpSopViewerVisible: boolean;
  newPageErrors: number;
}

export interface SopRuntimeExtensionObservation {
  /** Initial GET /sensorhub/oscar/extensions/sop */
  initialGet: SopExtHttpObservation;
  /** GET /sensorhub/oscar/extensions/sop/template */
  templateGet: SopExtHttpObservation;
  /** POST /sensorhub/oscar/extensions/sop with malformed JSON (expected HTTP 400) */
  malformedJsonPostStatus: number;
  /** POST /sensorhub/oscar/extensions/sop with <script> XSS payload (expected HTTP 400) */
  xssPayloadPostStatus: number;
  /** Optional POST /sensorhub/oscar/extensions/sop with <script> XSS in trainingFlow.siteNotesByLabId (expected HTTP 400) */
  xssSiteNotePostStatus?: number;
  /** GET /sensorhub/oscar/extensions/sop immediately after invalid POSTs to confirm zero mutation */
  postInvalidGet: SopExtHttpObservation;
  /**
   * When true, the target already had a custom Organization SOP (`source: "custom"`)
   * before regression started, so upload/delete lifecycle mutation was skipped to preserve site config.
   */
  preservedPreExistingCustom?: boolean;
  /** Expected custom organizationName submitted in valid custom SOP upload */
  expectedCustomOrganizationName?: string;
  /** Optional expected hidden lab IDs reflected in trainingFlow.hiddenLabIds after custom upload and cleared on reset */
  expectedHiddenLabIds?: readonly string[];
  /** Optional expected promoted lab IDs reflected in trainingFlow.promotedSpecialtyLabIds after custom upload and cleared on reset */
  expectedPromotedLabIds?: readonly string[];
  /** Optional lab ID expected to carry a site note in trainingFlow.siteNotesByLabId after custom upload and cleared on reset */
  expectedSiteNoteLabId?: string;
  /** Optional substring expected within trainingFlow.siteNotesByLabId[expectedSiteNoteLabId] after custom upload */
  expectedSiteNoteSubstring?: string;
  /** POST /sensorhub/oscar/extensions/sop with valid custom organization SOP pack (expected HTTP 200) */
  customUploadPost?: SopExtHttpObservation;
  /** Follow-up GET /sensorhub/oscar/extensions/sop confirming source="custom" and organizationName */
  afterCustomUploadGet?: SopExtHttpObservation;
  /** DELETE /sensorhub/oscar/extensions/sop (or POST /reset) response (expected HTTP 200 or 204) */
  resetOrDeleteResponse?: SopExtHttpObservation;
  /** Follow-up GET /sensorhub/oscar/extensions/sop confirming source="default" and zero test residue */
  afterResetGet?: SopExtHttpObservation;
  /** Optional Playwright UI verification for /extensions SOP tab and Help (?) Triage Playbook & Org SOP viewer */
  ui?: SopExtensionUiObservation;
}

export interface SopRuntimeExtensionAssessment {
  passed: boolean;
  initialGetOk: boolean;
  templateOk: boolean;
  invalidRejectionOk: boolean;
  customUploadOk: boolean;
  resetRestoreOk: boolean;
  uiOk: boolean;
  initialSource: string | null;
  scenarioCount: number;
  dispositionCodeCount: number;
  customOrganizationName: string | null;
  customTrainingFlow: SopTrainingFlow | null;
  restoredSource: string | null;
  restoredTrainingFlow: SopTrainingFlow | null;
  summary: string;
  failures: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isV439Release(release: string): boolean {
  return isReleaseAtLeast(release, 4, 3, 9);
}

/**
 * Unwraps an SOP payload whether returned directly at top-level or nested under `sop` / `pack` / `activePack`.
 */
export function extractSopPayload(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null;
  if (
    "source" in body ||
    "activeSource" in body ||
    "triageScenarios" in body ||
    "scenarios" in body ||
    "dispositionGuidance" in body ||
    "organizationName" in body
  ) {
    return body;
  }
  if (isRecord(body.sop)) return body.sop;
  if (isRecord(body.pack)) return body.pack;
  if (isRecord(body.activePack)) return body.activePack;
  return body;
}

export function extractSopSource(body: unknown): string | null {
  const payload = extractSopPayload(body);
  if (!payload) return null;
  if (isNonEmptyString(payload.source)) {
    return payload.source.trim().toLowerCase();
  }
  if (isRecord(body) && isNonEmptyString(body.source)) {
    return body.source.trim().toLowerCase();
  }
  const activeSrc = isNonEmptyString(payload.activeSource)
    ? payload.activeSource.trim().toLowerCase()
    : isRecord(body) && isNonEmptyString(body.activeSource)
      ? body.activeSource.trim().toLowerCase()
      : null;
  if (activeSrc === "builtin") return "default";
  if (activeSrc) return activeSrc;
  if (typeof payload.customActive === "boolean") {
    return payload.customActive ? "custom" : "default";
  }
  return null;
}

export function extractSopOrganizationName(body: unknown): string | null {
  const payload = extractSopPayload(body);
  if (!payload) return null;
  if (isNonEmptyString(payload.organizationName)) {
    return payload.organizationName.trim();
  }
  if (isRecord(payload.pack) && isNonEmptyString(payload.pack.organizationName)) {
    return payload.pack.organizationName.trim();
  }
  if (isRecord(payload.activePack) && isNonEmptyString(payload.activePack.organizationName)) {
    return payload.activePack.organizationName.trim();
  }
  if (isRecord(payload.sop) && isNonEmptyString(payload.sop.organizationName)) {
    return payload.sop.organizationName.trim();
  }
  return null;
}

/**
 * Extracts normalized triage scenario IDs from `triageScenarios` or `scenarios`
 * (supporting both array-of-objects `[{id}]` and object-keyed-by-id `{[id]: {...}}` shapes).
 */
export function extractSopScenarioIds(body: unknown): string[] {
  const payload = extractSopPayload(body);
  if (!payload) return [];
  const raw =
    payload.triageScenarios ??
    payload.scenarios ??
    (isRecord(payload.sop) ? (payload.sop.triageScenarios ?? payload.sop.scenarios) : undefined) ??
    (isRecord(payload.pack) ? (payload.pack.triageScenarios ?? payload.pack.scenarios) : undefined) ??
    (isRecord(payload.activePack) ? (payload.activePack.triageScenarios ?? payload.activePack.scenarios) : undefined);

  const ids = new Set<string>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const rawId = entry.id ?? entry.scenarioId ?? entry.key;
      if (isNonEmptyString(rawId)) {
        ids.add(rawId.trim().toLowerCase());
      }
    }
  } else if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (key.trim().length > 0 && value !== null && value !== undefined) {
        ids.add(key.trim().toLowerCase());
      }
    }
  }
  return [...ids].sort();
}

function hasNonEmptyGuidanceValue(value: unknown): boolean {
  if (isNonEmptyString(value)) return true;
  if (isRecord(value)) {
    return Object.values(value).some((v) => isNonEmptyString(v) || (Array.isArray(v) && v.some(isNonEmptyString)));
  }
  if (Array.isArray(value)) {
    return value.some(isNonEmptyString);
  }
  return false;
}

/**
 * Extracts non-empty `dispositionGuidance` code identifiers (`"1"`..`"11"`)
 * supporting both map-by-code (`{"1": "...", ...}`) and array-of-objects (`[{code: 1, ...}]`) shapes.
 */
export function extractSopDispositionCodes(body: unknown): string[] {
  const payload = extractSopPayload(body);
  if (!payload) return [];
  const raw =
    payload.dispositionGuidance ??
    (isRecord(payload.sop) ? payload.sop.dispositionGuidance : undefined) ??
    (isRecord(payload.pack) ? payload.pack.dispositionGuidance : undefined) ??
    (isRecord(payload.activePack) ? payload.activePack.dispositionGuidance : undefined);

  const codes = new Set<string>();
  if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      const normalized = key.trim();
      if (/^\d+$/.test(normalized) && hasNonEmptyGuidanceValue(value)) {
        codes.add(String(Number(normalized)));
      }
    }
  } else if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const rawCode = entry.code ?? entry.id;
      const normalized =
        typeof rawCode === "number" && Number.isInteger(rawCode)
          ? String(rawCode)
          : isNonEmptyString(rawCode)
            ? rawCode.trim()
            : "";
      if (/^\d+$/.test(normalized) && hasNonEmptyGuidanceValue(entry)) {
        codes.add(String(Number(normalized)));
      }
    }
  }
  return [...codes].sort((a, b) => Number(a) - Number(b));
}

/**
 * Extracts normalized Organization Training Flow (`trainingFlow`) customization
 * settings from top-level or nested `pack` / `sop` / `activePack` envelopes.
 * Returns `null` when `trainingFlow` is absent or not an object.
 */
export function extractSopTrainingFlow(body: unknown): SopTrainingFlow | null {
  if (!isRecord(body)) return null;
  const payload = extractSopPayload(body);
  const raw =
    (isRecord(body.trainingFlow) ? body.trainingFlow : undefined) ??
    (payload && isRecord(payload.trainingFlow) ? payload.trainingFlow : undefined) ??
    (payload && isRecord(payload.pack) && isRecord(payload.pack.trainingFlow)
      ? payload.pack.trainingFlow
      : undefined) ??
    (payload && isRecord(payload.sop) && isRecord(payload.sop.trainingFlow)
      ? payload.sop.trainingFlow
      : undefined) ??
    (payload && isRecord(payload.activePack) && isRecord(payload.activePack.trainingFlow)
      ? payload.activePack.trainingFlow
      : undefined);
  if (!raw) return null;

  const hiddenLabIds: string[] = [];
  if (Array.isArray(raw.hiddenLabIds)) {
    const seen = new Set<string>();
    for (const item of raw.hiddenLabIds) {
      if (isNonEmptyString(item)) {
        const trimmed = item.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          hiddenLabIds.push(trimmed);
        }
      }
    }
  }

  const promotedSpecialtyLabIds: string[] = [];
  if (Array.isArray(raw.promotedSpecialtyLabIds)) {
    const seen = new Set<string>();
    for (const item of raw.promotedSpecialtyLabIds) {
      if (isNonEmptyString(item)) {
        const trimmed = item.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          promotedSpecialtyLabIds.push(trimmed);
        }
      }
    }
  }

  const siteNotesByLabId: Record<string, string> = {};
  if (isRecord(raw.siteNotesByLabId)) {
    for (const [key, value] of Object.entries(raw.siteNotesByLabId)) {
      const trimmedKey = key.trim();
      if (trimmedKey.length > 0 && isNonEmptyString(value)) {
        siteNotesByLabId[trimmedKey] = value.trim();
      }
    }
  }

  return {
    autoHideDisabledFeatures:
      typeof raw.autoHideDisabledFeatures === "boolean" ? raw.autoHideDisabledFeatures : false,
    hiddenLabIds,
    promotedSpecialtyLabIds,
    siteNotesByLabId,
  };
}

/**
 * Extracts read-only runtime `siteFeatures` metadata (e.g. `cargoUffEnabled`) from
 * top-level or nested `pack` / `sop` / `activePack` SOP envelopes when present.
 */
export function extractSopSiteFeatures(body: unknown): SopSiteFeatures | null {
  if (!isRecord(body)) return null;
  const payload = extractSopPayload(body);
  const raw =
    (isRecord(body.siteFeatures) ? body.siteFeatures : undefined) ??
    (payload && isRecord(payload.siteFeatures) ? payload.siteFeatures : undefined) ??
    (payload && isRecord(payload.pack) && isRecord(payload.pack.siteFeatures)
      ? payload.pack.siteFeatures
      : undefined) ??
    (payload && isRecord(payload.sop) && isRecord(payload.sop.siteFeatures)
      ? payload.sop.siteFeatures
      : undefined) ??
    (payload && isRecord(payload.activePack) && isRecord(payload.activePack.siteFeatures)
      ? payload.activePack.siteFeatures
      : undefined);
  if (!raw) return null;
  return {
    cargoUffEnabled: typeof raw.cargoUffEnabled === "boolean" ? raw.cargoUffEnabled : null,
  };
}

function trainingFlowsEqual(a: SopTrainingFlow, b: SopTrainingFlow): boolean {
  if (a.autoHideDisabledFeatures !== b.autoHideDisabledFeatures) return false;
  const aHidden = [...a.hiddenLabIds].sort();
  const bHidden = [...b.hiddenLabIds].sort();
  if (aHidden.length !== bHidden.length || aHidden.some((v, i) => v !== bHidden[i])) {
    return false;
  }
  const aPromoted = [...a.promotedSpecialtyLabIds].sort();
  const bPromoted = [...b.promotedSpecialtyLabIds].sort();
  if (aPromoted.length !== bPromoted.length || aPromoted.some((v, i) => v !== bPromoted[i])) {
    return false;
  }
  const aNoteKeys = Object.keys(a.siteNotesByLabId).sort();
  const bNoteKeys = Object.keys(b.siteNotesByLabId).sort();
  if (aNoteKeys.length !== bNoteKeys.length) return false;
  return aNoteKeys.every(
    (k, i) => k === bNoteKeys[i] && a.siteNotesByLabId[k] === b.siteNotesByLabId[k],
  );
}

function containsScriptTagDeep(value: unknown): boolean {
  if (typeof value === "string") {
    return XSS_SCRIPT_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(containsScriptTagDeep);
  }
  if (isRecord(value)) {
    return Object.entries(value).some(([k, v]) => XSS_SCRIPT_PATTERN.test(k) || containsScriptTagDeep(v));
  }
  return false;
}

export function validateSopDocument(
  body: unknown,
  label: string,
  options?: {
    expectedSource?: "default" | "custom";
    expectedOrganizationName?: string;
    requireAllScenarios?: boolean;
    requireAllDispositionCodes?: boolean;
  },
): string[] {
  const errors: string[] = [];
  const payload = extractSopPayload(body);
  if (!payload) {
    return [`${label} payload is not a JSON object`];
  }

  if (options?.expectedSource) {
    const src = extractSopSource(body);
    if (src !== options.expectedSource) {
      errors.push(`${label}.source=${String(src)} (expected "${options.expectedSource}")`);
    }
  }

  if (options?.expectedOrganizationName) {
    const orgName = extractSopOrganizationName(body);
    if (orgName !== options.expectedOrganizationName) {
      errors.push(
        `${label}.organizationName=${JSON.stringify(orgName)} (expected ${JSON.stringify(options.expectedOrganizationName)})`,
      );
    }
  }

  if (options?.requireAllScenarios !== false) {
    const scenarioIds = new Set(extractSopScenarioIds(body));
    const missingScenarios = SOP_REQUIRED_SCENARIO_IDS.filter((id) => !scenarioIds.has(id));
    if (missingScenarios.length > 0) {
      errors.push(`${label} missing required triage scenarios: ${missingScenarios.join(", ")}`);
    }
  }

  if (options?.requireAllDispositionCodes !== false) {
    const codes = new Set(extractSopDispositionCodes(body));
    const missingCodes = SOP_REQUIRED_DISPOSITION_CODES.filter((code) => !codes.has(code));
    if (missingCodes.length > 0) {
      errors.push(`${label} missing dispositionGuidance codes: ${missingCodes.join(", ")}`);
    }
  }

  if (containsScriptTagDeep(payload)) {
    errors.push(`${label} unexpectedly contains raw <script> tag content`);
  }

  return errors;
}

/**
 * Builds a complete, valid standalone default SOP pack matching OSCAR v4.3.9's contract.
 */
export function buildDefaultValidSopPack(
  organizationName: string = SOP_CANARY_ORGANIZATION_NAME,
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    organizationName,
    version: "1.0.0",
    effectiveDate: "2026-12-08",
    emergencyContacts: [
      {role: "Radiation Safety Officer", phone: "+1-555-0100", channel: "Radio Ch 1"},
    ],
    triageScenarios: [
      {
        id: "neutron-snm",
        title: "Neutron / Suspected SNM Alarm",
        severity: "critical",
        steps: [
          "Hold vehicle immediately and notify Shift Supervisor and Radiation Safety Officer.",
          "Perform secondary handheld RIID verification and attach spectrum evidence.",
        ],
      },
      {
        id: "gamma-point-source",
        title: "Gamma Point-Source Alarm",
        severity: "high",
        steps: [
          "Inspect lane profile and video snapshots to localize peak position on vehicle.",
          "Confirm manifest/medical documentation or perform secondary inspection.",
        ],
      },
      {
        id: "norm-and-extended",
        title: "NORM (Code 9999) & Extended Occupancy (Code 9998)",
        severity: "medium",
        steps: [
          "Verify EML non-threat baseline classification or review extended occupancy speed.",
          "Confirm cargo documentation before clearing vehicle.",
        ],
      },
      {
        id: "detector-fault-offline",
        title: "Detector Fault or Lane Offline",
        severity: "high",
        steps: [
          "Divert traffic to an online portal lane and inspect Status of Health indicators.",
          "Log a service ticket with maintenance team.",
        ],
      },
      {
        id: "ups-power-loss",
        title: "UPS On-Battery / Power Loss",
        severity: "critical",
        steps: [
          "Confirm facility backup power status and monitor UPS runtime in /health.",
          "Prepare controlled graceful shutdown before battery reserve expires.",
        ],
      },
      {
        id: "hub-network-offline",
        title: "Federation Hub / WAN Offline",
        severity: "medium",
        steps: [
          "Continue autonomous local lane screening and adjudication (Zero-Trust offline fail-safe).",
          "Verify automatic reconciliation once WAN connectivity returns.",
        ],
      },
    ],
    dispositionGuidance: {
      "1": "Contraband / Unauthorized Radioactive Material — hold vehicle and escalate immediately.",
      "2": "Other / Suspected Special Nuclear Material — isolate lane and contact RSO.",
      "3": "Medical Isotope — verify patient release documentation before clearing.",
      "4": "NORM — confirm naturally occurring radioactive cargo against manifest.",
      "5": "Declared Shipment — verify shipping papers and isotope declaration.",
      "6": "Physical Inspection Required — direct vehicle to secondary inspection bay.",
      "7": "Innocent Alarm / Verified Benign — document rationale in adjudication notes.",
      "8": "False Alarm / Equipment Artifact — flag lane for health review if recurring.",
      "9": "Test / Calibration Source — verify authorized calibration log entry.",
      "10": "Background / Elevated Environmental — review diurnal baseline trend.",
      "11": "Other — provide concise site-specific operational rationale.",
    },
  };
}

/**
 * Clones a downloaded `/sensorhub/oscar/extensions/sop/template` JSON object and injects
 * the requested custom `organizationName`, stripping read-only status metadata keys if present.
 * Falls back to {@link buildDefaultValidSopPack} when `templateBody` is null or non-object.
 */
export function buildValidCustomSopPack(
  templateBody: unknown,
  organizationName: string = SOP_CANARY_ORGANIZATION_NAME,
): Record<string, unknown> {
  const base = extractSopPayload(templateBody);
  if (!base) {
    return buildDefaultValidSopPack(organizationName);
  }
  const cloned = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  delete cloned.source;
  delete cloned.customActive;
  delete cloned.loadedAt;
  delete cloned.sha256;
  delete cloned.siteFeatures;
  cloned.organizationName = organizationName;
  return cloned;
}

/**
 * Clones a downloaded SOP template (via {@link buildValidCustomSopPack}) and populates
 * a canary `trainingFlow` customization contract (hiding `op-5`, promoting `op-4`, and
 * attaching a per-lab site note on `op-2`) for single-pass SOP + Training Flow validation.
 */
export function buildTrainingFlowCustomSopPack(
  templateBody: unknown,
  organizationName: string = SOP_CANARY_ORGANIZATION_NAME,
): Record<string, unknown> {
  const pack = buildValidCustomSopPack(templateBody, organizationName);
  pack.trainingFlow = {
    autoHideDisabledFeatures: true,
    hiddenLabIds: [...SOP_CANARY_HIDDEN_LAB_IDS],
    promotedSpecialtyLabIds: [...SOP_CANARY_PROMOTED_LAB_IDS],
    siteNotesByLabId: {
      [SOP_CANARY_SITE_NOTE_LAB_ID]: SOP_CANARY_SITE_NOTE_TEXT,
    },
  };
  return pack;
}

/**
 * Builds an adversarial SOP payload embedding `<script>` XSS markup that
 * `POST /sensorhub/oscar/extensions/sop` MUST reject with HTTP 400.
 */
export function buildXssSopPack(templateBody?: unknown): Record<string, unknown> {
  const pack = buildValidCustomSopPack(
    templateBody ?? null,
    'Evil <script>alert("xss")</script> Port Authority',
  );
  return pack;
}

/**
 * Builds an adversarial SOP payload embedding `<script>` XSS markup inside
 * `trainingFlow.siteNotesByLabId["op-2"]` (with a clean `organizationName`) so
 * `POST /sensorhub/oscar/extensions/sop` XSS validation of per-lab site notes is
 * explicitly verified to return HTTP 400.
 */
export function buildXssTrainingFlowSopPack(templateBody?: unknown): Record<string, unknown> {
  const pack = buildTrainingFlowCustomSopPack(
    templateBody ?? null,
    SOP_CANARY_ORGANIZATION_NAME,
  );
  const tf = pack.trainingFlow as Record<string, unknown>;
  tf.siteNotesByLabId = {
    [SOP_CANARY_SITE_NOTE_LAB_ID]: 'Divert gamma alarms <script>alert("xss")</script> to Secondary Bay 2.',
  };
  return pack;
}

/**
 * Pure oracle assessing the complete OSCAR v4.3.9+ Pluggable Organization SOP Extension
 * lifecycle: default GET, template download, malformed JSON + XSS 400 rejection with zero
 * state mutation, custom pack upload + reflection (including optional `trainingFlow` overrides),
 * DELETE/reset restoration to default, and optional Playwright UI checks on `/extensions` and Help (`?`).
 */
export function assessSopRuntimeExtension(
  obs: SopRuntimeExtensionObservation,
): SopRuntimeExtensionAssessment {
  const failures: string[] = [];
  const expectedOrg = obs.expectedCustomOrganizationName ?? SOP_CANARY_ORGANIZATION_NAME;

  // 1. Initial GET /sensorhub/oscar/extensions/sop
  const initErrStart = failures.length;
  const initialSource = extractSopSource(obs.initialGet.body);
  const initialOrgName = extractSopOrganizationName(obs.initialGet.body);
  const initialTrainingFlow = extractSopTrainingFlow(obs.initialGet.body);
  const scenarioIds = extractSopScenarioIds(obs.initialGet.body);
  const dispositionCodes = extractSopDispositionCodes(obs.initialGet.body);

  if (obs.initialGet.status !== 200) {
    failures.push(`GET ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.initialGet.status} (expected 200)`);
  } else {
    failures.push(
      ...validateSopDocument(obs.initialGet.body, "initialSop", {
        expectedSource: obs.preservedPreExistingCustom ? "custom" : "default",
        requireAllScenarios: true,
        requireAllDispositionCodes: true,
      }),
    );
  }
  const initialGetOk = failures.length === initErrStart;

  // 2. Template GET /sensorhub/oscar/extensions/sop/template
  const tplErrStart = failures.length;
  if (obs.templateGet.status !== 200) {
    failures.push(`GET ${SOP_EXTENSION_ENDPOINTS.template} HTTP ${obs.templateGet.status} (expected 200)`);
  } else {
    failures.push(
      ...validateSopDocument(obs.templateGet.body, "sopTemplate", {
        requireAllScenarios: true,
        requireAllDispositionCodes: true,
      }),
    );
  }
  const templateOk = failures.length === tplErrStart;

  // 3. Invalid payload rejection (malformed JSON -> 400, XSS <script> -> 400, optional site-note XSS -> 400, zero mutation)
  const invalidErrStart = failures.length;
  if (obs.malformedJsonPostStatus !== 400) {
    failures.push(
      `malformed JSON POST ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.malformedJsonPostStatus} (expected 400)`,
    );
  }
  if (obs.xssPayloadPostStatus !== 400) {
    failures.push(
      `XSS <script> POST ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.xssPayloadPostStatus} (expected 400)`,
    );
  }
  if (obs.xssSiteNotePostStatus !== undefined && obs.xssSiteNotePostStatus !== 400) {
    failures.push(
      `XSS <script> trainingFlow.siteNotesByLabId POST ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.xssSiteNotePostStatus} (expected 400)`,
    );
  }
  if (obs.postInvalidGet.status !== 200) {
    failures.push(
      `post-invalid GET ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.postInvalidGet.status} (expected 200)`,
    );
  } else {
    const postInvalidSource = extractSopSource(obs.postInvalidGet.body);
    const postInvalidOrg = extractSopOrganizationName(obs.postInvalidGet.body);
    if (initialSource !== null && postInvalidSource !== initialSource) {
      failures.push(`invalid SOP POST mutated source (${initialSource} -> ${String(postInvalidSource)})`);
    }
    if (initialOrgName !== null && postInvalidOrg !== initialOrgName) {
      failures.push(
        `invalid SOP POST mutated organizationName (${JSON.stringify(initialOrgName)} -> ${JSON.stringify(postInvalidOrg)})`,
      );
    }
    if (containsScriptTagDeep(obs.postInvalidGet.body)) {
      failures.push("post-invalid SOP unexpectedly contains raw <script> tag content");
    }
    if (initialTrainingFlow !== null) {
      const postInvalidTrainingFlow = extractSopTrainingFlow(obs.postInvalidGet.body);
      if (postInvalidTrainingFlow === null) {
        failures.push("invalid SOP POST dropped trainingFlow");
      } else if (!trainingFlowsEqual(initialTrainingFlow, postInvalidTrainingFlow)) {
        failures.push("invalid SOP POST mutated trainingFlow");
      }
    }
  }
  const invalidRejectionOk = failures.length === invalidErrStart;

  // 4 & 5. Valid custom upload -> source:"custom" + organizationName (+ optional trainingFlow); DELETE/reset -> source:"default"
  let customUploadOk = true;
  let resetRestoreOk = true;
  let customOrganizationName: string | null = null;
  let customTrainingFlow: SopTrainingFlow | null = null;
  let restoredSource: string | null = initialSource;
  let restoredTrainingFlow: SopTrainingFlow | null = null;

  const hasTrainingFlowChecks =
    obs.expectedHiddenLabIds !== undefined ||
    obs.expectedPromotedLabIds !== undefined ||
    obs.expectedSiteNoteLabId !== undefined ||
    obs.expectedSiteNoteSubstring !== undefined;

  if (!obs.preservedPreExistingCustom) {
    const uploadErrStart = failures.length;
    if (!obs.customUploadPost) {
      failures.push("customUploadPost observation missing");
    } else if (obs.customUploadPost.status !== 200) {
      failures.push(
        `valid custom POST ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.customUploadPost.status} (expected 200)`,
      );
    }

    const customReadObs = obs.afterCustomUploadGet ?? obs.customUploadPost;
    if (!customReadObs || customReadObs.status !== 200) {
      failures.push(
        `post-upload GET ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${String(customReadObs?.status)} (expected 200)`,
      );
    } else {
      customOrganizationName = extractSopOrganizationName(customReadObs.body);
      customTrainingFlow = extractSopTrainingFlow(customReadObs.body);
      failures.push(
        ...validateSopDocument(customReadObs.body, "customSop", {
          expectedSource: "custom",
          expectedOrganizationName: expectedOrg,
          requireAllScenarios: true,
          requireAllDispositionCodes: true,
        }),
      );
      if (hasTrainingFlowChecks) {
        if (!customTrainingFlow) {
          failures.push("customSop missing trainingFlow object");
        } else {
          if (obs.expectedHiddenLabIds !== undefined) {
            const hiddenSet = new Set(customTrainingFlow.hiddenLabIds);
            const missingHidden = obs.expectedHiddenLabIds.filter((id) => !hiddenSet.has(id));
            if (missingHidden.length > 0) {
              failures.push(
                `customSop.trainingFlow.hiddenLabIds missing expected lab(s): ${missingHidden.join(", ")} (got ${JSON.stringify(customTrainingFlow.hiddenLabIds)})`,
              );
            }
          }
          if (obs.expectedPromotedLabIds !== undefined) {
            const promotedSet = new Set(customTrainingFlow.promotedSpecialtyLabIds);
            const missingPromoted = obs.expectedPromotedLabIds.filter((id) => !promotedSet.has(id));
            if (missingPromoted.length > 0) {
              failures.push(
                `customSop.trainingFlow.promotedSpecialtyLabIds missing expected lab(s): ${missingPromoted.join(", ")} (got ${JSON.stringify(customTrainingFlow.promotedSpecialtyLabIds)})`,
              );
            }
          }
          if (obs.expectedSiteNoteLabId !== undefined) {
            const actualNote = customTrainingFlow.siteNotesByLabId[obs.expectedSiteNoteLabId];
            if (!isNonEmptyString(actualNote)) {
              failures.push(
                `customSop.trainingFlow.siteNotesByLabId missing site note for lab ${JSON.stringify(obs.expectedSiteNoteLabId)}`,
              );
            } else if (
              obs.expectedSiteNoteSubstring !== undefined &&
              !actualNote.includes(obs.expectedSiteNoteSubstring)
            ) {
              failures.push(
                `customSop.trainingFlow.siteNotesByLabId[${JSON.stringify(obs.expectedSiteNoteLabId)}] missing expected substring ${JSON.stringify(obs.expectedSiteNoteSubstring)} (got ${JSON.stringify(actualNote)})`,
              );
            }
          } else if (obs.expectedSiteNoteSubstring !== undefined) {
            const matched = Object.values(customTrainingFlow.siteNotesByLabId).some((note) =>
              note.includes(obs.expectedSiteNoteSubstring!),
            );
            if (!matched) {
              failures.push(
                `customSop.trainingFlow.siteNotesByLabId missing any note containing ${JSON.stringify(obs.expectedSiteNoteSubstring)}`,
              );
            }
          }
        }
      }
    }
    customUploadOk = failures.length === uploadErrStart;

    const resetErrStart = failures.length;
    if (!obs.resetOrDeleteResponse) {
      failures.push("resetOrDeleteResponse observation missing");
    } else if (obs.resetOrDeleteResponse.status !== 200 && obs.resetOrDeleteResponse.status !== 204) {
      failures.push(
        `DELETE/reset ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.resetOrDeleteResponse.status} (expected 200 or 204)`,
      );
    }

    if (!obs.afterResetGet) {
      failures.push("afterResetGet observation missing");
    } else if (obs.afterResetGet.status !== 200) {
      failures.push(
        `post-reset GET ${SOP_EXTENSION_ENDPOINTS.active} HTTP ${obs.afterResetGet.status} (expected 200)`,
      );
    } else {
      restoredSource = extractSopSource(obs.afterResetGet.body);
      const restoredOrg = extractSopOrganizationName(obs.afterResetGet.body);
      restoredTrainingFlow = extractSopTrainingFlow(obs.afterResetGet.body);
      failures.push(
        ...validateSopDocument(obs.afterResetGet.body, "restoredSop", {
          expectedSource: "default",
          requireAllScenarios: true,
          requireAllDispositionCodes: true,
        }),
      );
      if (restoredOrg === expectedOrg) {
        failures.push(
          `post-reset SOP still reflects custom regression organizationName (${JSON.stringify(restoredOrg)})`,
        );
      }
      if (hasTrainingFlowChecks) {
        if (!restoredTrainingFlow) {
          if (initialTrainingFlow !== null) {
            failures.push("post-reset SOP missing trainingFlow object");
          }
        } else {
          if (obs.expectedHiddenLabIds !== undefined && restoredTrainingFlow.hiddenLabIds.length > 0) {
            failures.push(
              `post-reset SOP trainingFlow.hiddenLabIds not restored to empty: ${JSON.stringify(restoredTrainingFlow.hiddenLabIds)}`,
            );
          }
          if (
            obs.expectedPromotedLabIds !== undefined &&
            restoredTrainingFlow.promotedSpecialtyLabIds.length > 0
          ) {
            failures.push(
              `post-reset SOP trainingFlow.promotedSpecialtyLabIds not restored to empty: ${JSON.stringify(restoredTrainingFlow.promotedSpecialtyLabIds)}`,
            );
          }
          if (obs.expectedSiteNoteLabId !== undefined || obs.expectedSiteNoteSubstring !== undefined) {
            if (
              obs.expectedSiteNoteLabId !== undefined &&
              isNonEmptyString(restoredTrainingFlow.siteNotesByLabId[obs.expectedSiteNoteLabId])
            ) {
              failures.push(
                `post-reset SOP trainingFlow.siteNotesByLabId still retains note for lab ${JSON.stringify(obs.expectedSiteNoteLabId)}`,
              );
            } else if (Object.keys(restoredTrainingFlow.siteNotesByLabId).length > 0) {
              failures.push(
                `post-reset SOP trainingFlow.siteNotesByLabId not restored to empty: ${JSON.stringify(restoredTrainingFlow.siteNotesByLabId)}`,
              );
            }
          }
        }
      }
    }
    resetRestoreOk = failures.length === resetErrStart;
  }

  // 6. Optional Playwright UI checks
  let uiOk = true;
  if (obs.ui) {
    const uiErrStart = failures.length;
    if (obs.ui.extensionsNavStatus < 200 || obs.ui.extensionsNavStatus >= 400) {
      failures.push(`UI navigation /extensions?tab=sop HTTP ${obs.ui.extensionsNavStatus}`);
    }
    if (!obs.ui.extensionsSopTabVisible) {
      failures.push("/extensions did not expose the Organization SOP tab");
    }
    if (!obs.ui.extensionsSopPanelVisible) {
      failures.push("/extensions SOP tab panel did not render cleanly");
    }
    if (obs.ui.trainingFlowEditorVisible === false) {
      failures.push(
        "/extensions SOP tab did not expose the Organization Training Flow editor (sop-training-flow-editor)",
      );
    }
    if (!obs.ui.helpDialogOpened) {
      failures.push("Help (?) dialog did not open");
    }
    if (!obs.ui.helpSopViewerVisible) {
      failures.push("Help (?) dialog did not expose the Triage Playbook & Org SOP viewer");
    }
    if (obs.ui.newPageErrors !== 0) {
      failures.push(`UI raised ${obs.ui.newPageErrors} page error(s) during SOP UI verification`);
    }
    uiOk = failures.length === uiErrStart;
  }

  const summary = [
    `initial=${initialGetOk}(src=${String(initialSource)},scenarios=${scenarioIds.length},dispCodes=${dispositionCodes.length})`,
    `template=${templateOk}`,
    `invalid400=${invalidRejectionOk}(malformed=${obs.malformedJsonPostStatus},xss=${obs.xssPayloadPostStatus}${obs.xssSiteNotePostStatus !== undefined ? `,xssSiteNote=${obs.xssSiteNotePostStatus}` : ""})`,
    obs.preservedPreExistingCustom
      ? "lifecycle=preserved-custom"
      : `custom=${customUploadOk}(org=${JSON.stringify(customOrganizationName)}${hasTrainingFlowChecks ? `,hidden=${customTrainingFlow?.hiddenLabIds.length ?? "missing"},promoted=${customTrainingFlow?.promotedSpecialtyLabIds.length ?? "missing"},notes=${customTrainingFlow ? Object.keys(customTrainingFlow.siteNotesByLabId).length : "missing"}` : ""}); reset=${resetRestoreOk}(src=${String(restoredSource)})`,
    ...(obs.ui
      ? [
        `ui=${uiOk}(extTab=${obs.ui.extensionsSopTabVisible},extPanel=${obs.ui.extensionsSopPanelVisible}${obs.ui.trainingFlowEditorVisible !== undefined ? `,trainingFlowEditor=${obs.ui.trainingFlowEditorVisible}` : ""},helpSop=${obs.ui.helpSopViewerVisible},errs=${obs.ui.newPageErrors})`,
      ]
      : []),
  ].join("; ");

  return {
    passed: failures.length === 0,
    initialGetOk,
    templateOk,
    invalidRejectionOk,
    customUploadOk,
    resetRestoreOk,
    uiOk,
    initialSource,
    scenarioCount: scenarioIds.length,
    dispositionCodeCount: dispositionCodes.length,
    customOrganizationName,
    customTrainingFlow,
    restoredSource,
    restoredTrainingFlow,
    summary,
    failures,
  };
}
