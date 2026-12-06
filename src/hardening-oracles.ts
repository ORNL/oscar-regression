/**
 * Pure, unit-testable hardening oracles and policy evaluators for OSCAR
 * v4.1.3 -> v4.2.0+ deep regression certification:
 *
 * 1. Deterministic adversarial 10-year `vehicle-search` gates (prefix, JSON-key
 *    colliding substring, and concurrent burst).
 * 2. Cold-boot contention / post-restart storm gate after `storage-lifecycle` restart.
 * 3. Live `BULK_UI` provenance & Neutron secondary-confirmation guardrail delta oracle
 *    plus `OSCAR_ADJ_META:` sentinel non-leak proof.
 * 4. Visual 20-rule threshold editor in-bounds numeric mutation, reload persistence,
 *    and restoration oracle.
 * 5. Detached Host-Admin extended action round-trip (`host-health-refresh`,
 *    `archive-status`, `archive-hold-list`, reversible `archive-hold-create`/`release`,
 *    UI recent-task visibility, and zero-`docker.sock` container isolation).
 * 6. 4-operator concurrent contention gate (`concurrency-stress`).
 * 7. Air-gap zero-external-request origin classifier, `/national-view` DataGrid & SVG
 *    chart non-emptiness/overflow oracle, and `--fail-on-skip` unexpected-skip classifier.
 * 8. `EXPECTED_ONLINE_LANES` parser and scoped active-lane health parity evaluator for
 *    Windows 11 + WSL 2 partial-emulator deployments.
 */

import {validateOperatorAssessmentPayload} from "./operator-assessment.js";
import {validateSubsystemsPayload} from "./subsystem-diagnostics.js";
import type {FunctionalResult, Profile} from "./types.js";
import {
  validateHostAdminStatusPayload,
  validateHostAdminTaskResultPayload,
  validateOperationalAnalyticsPayload,
} from "./v420-analytics-and-admin.js";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// ============================================================================
// 1. Deterministic Adversarial 10-Year `vehicle-search` Gate
// ============================================================================

export const ADVERSARIAL_VEHICLE_SEARCH_MAX_MS = 15_000 as const;
export const ADVERSARIAL_VEHICLE_SEARCH_BURST_MAX_MS = 25_000 as const;
export const ADVERSARIAL_STARTS_WITH_QUERY = "OOLU" as const;
export const ADVERSARIAL_CONTAINS_QUERY = "OLU0" as const;
export const ADVERSARIAL_SEARCH_LIMIT = 200 as const;

export type AdversarialVehicleSearchMode = "startsWith" | "contains" | "equals" | "isNotEmpty";

export function normalizeVehicleIdForOracle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
}

/**
 * Collects every normalized vehicle ID associated with a VehicleIncidentAggregator pass:
 *   1. Top-level `pass.normalizedVehicleId` / `pass.vehicleId`
 *   2. Associated camera OCR read `pass.ocr?.normalizedValue` / `pass.ocr?.value`
 *   3. Any historical adjudication entry `pass.adjudications[]?.vehicleId`
 */
export function extractNormalizedPassVehicleIds(pass: JsonRecord): string[] {
  const candidates: string[] = [];
  const pushNormalized = (raw: unknown): void => {
    const norm = normalizeVehicleIdForOracle(raw);
    if (norm.length > 0 && !candidates.includes(norm)) {
      candidates.push(norm);
    }
  };

  pushNormalized(pass.normalizedVehicleId);
  pushNormalized(pass.vehicleId);

  if (isRecord(pass.ocr)) {
    pushNormalized(pass.ocr.normalizedValue);
    pushNormalized(pass.ocr.value);
  }

  if (Array.isArray(pass.adjudications)) {
    for (const adj of pass.adjudications) {
      if (isRecord(adj)) {
        pushNormalized(adj.vehicleId);
      }
    }
  }

  return candidates;
}

export function passMatchesVehicleSearchQuery(
  pass: JsonRecord,
  normalizedQuery: string,
  matchMode: AdversarialVehicleSearchMode,
): boolean {
  const candidates = extractNormalizedPassVehicleIds(pass);
  if (matchMode === "isNotEmpty") {
    return candidates.length > 0;
  }
  if (normalizedQuery.length === 0) {
    return false;
  }
  if (matchMode === "startsWith") {
    return candidates.some((id) => id.startsWith(normalizedQuery));
  }
  if (matchMode === "equals") {
    return candidates.some((id) => id === normalizedQuery);
  }
  return candidates.some((id) => id.includes(normalizedQuery));
}

export interface AdversarialVehicleSearchAssessment {
  passed: boolean;
  label: string;
  status: number;
  durationMs: number;
  passCount: number;
  totalMatched: number;
  truncated: boolean;
  falsePositiveCount: number;
  falsePositiveSamples: string[];
  failures: string[];
  summary: string;
}

export function assessAdversarialVehicleSearchResponse(
  status: number,
  json: unknown,
  options: {
    label?: string;
    query: string;
    matchMode: AdversarialVehicleSearchMode;
    expectedLimit: number;
    durationMs: number;
    maxMs?: number;
    requireNonEmpty?: boolean;
  },
): AdversarialVehicleSearchAssessment {
  const label = options.label ?? `${options.matchMode}:${options.query || "*"}`;
  const maxMs = options.maxMs ?? ADVERSARIAL_VEHICLE_SEARCH_MAX_MS;
  const normalizedQuery = normalizeVehicleIdForOracle(options.query);
  const failures: string[] = [];

  if (status !== 200) {
    failures.push(`HTTP ${status} (expected 200)`);
  }
  if (!isFiniteNum(options.durationMs) || options.durationMs > maxMs) {
    failures.push(`latency ${Math.round(options.durationMs)}ms exceeds ${maxMs}ms`);
  }

  let passCount = 0;
  let totalMatched = 0;
  let truncated = false;
  let falsePositiveCount = 0;
  const falsePositiveSamples: string[] = [];

  if (!isRecord(json)) {
    failures.push("response body is not a JSON object");
  } else {
    const passes = Array.isArray(json.passes) ? json.passes : null;
    if (passes === null) {
      failures.push("passes must be an array");
    } else {
      passCount = passes.length;
    }

    if (!isNonNegativeInt(json.totalMatched)) {
      failures.push(`totalMatched must be a non-negative integer, got ${String(json.totalMatched)}`);
    } else {
      totalMatched = json.totalMatched;
    }

    if (typeof json.truncated !== "boolean") {
      failures.push(`truncated must be a boolean, got ${String(json.truncated)}`);
    } else {
      truncated = json.truncated;
    }

    if (passes !== null && isNonNegativeInt(json.totalMatched) && typeof json.truncated === "boolean") {
      if (passCount > options.expectedLimit) {
        failures.push(`passes.length=${passCount} exceeds requested limit=${options.expectedLimit}`);
      }
      if (totalMatched > options.expectedLimit) {
        if (passCount !== options.expectedLimit || !truncated) {
          failures.push(
            `totalMatched=${totalMatched} > limit=${options.expectedLimit} requires passes.length===${options.expectedLimit} and truncated===true (got passes=${passCount}, truncated=${truncated})`,
          );
        }
      } else if (truncated) {
        failures.push(
          `totalMatched=${totalMatched} <= limit=${options.expectedLimit} must not report truncated=true`,
        );
      }

      if (options.requireNonEmpty && (totalMatched <= 0 || passCount <= 0)) {
        failures.push(`expected populated matches for ${label}, got totalMatched=${totalMatched}, passes=${passCount}`);
      }

      for (const pass of passes) {
        if (!isRecord(pass)) {
          falsePositiveCount++;
          if (falsePositiveSamples.length < 5) falsePositiveSamples.push("<non-object>");
          continue;
        }
        const matched = passMatchesVehicleSearchQuery(pass, normalizedQuery, options.matchMode);
        if (!matched) {
          falsePositiveCount++;
          if (falsePositiveSamples.length < 5) {
            const candidateIds = extractNormalizedPassVehicleIds(pass);
            falsePositiveSamples.push(candidateIds[0] || "<empty>");
          }
        }
      }

      if (falsePositiveCount > 0) {
        failures.push(
          `${falsePositiveCount} false positive pass(es) did not match ${options.matchMode}(${normalizedQuery || "non-empty"}): ${falsePositiveSamples.join(",")}`,
        );
      }
    }
  }

  const passed = failures.length === 0;
  const summary =
    `${label}: HTTP ${status}, ${Math.round(options.durationMs)}ms, passes=${passCount}, ` +
    `totalMatched=${totalMatched}, truncated=${truncated}, falsePositives=${falsePositiveCount}`;
  return {
    passed,
    label,
    status,
    durationMs: options.durationMs,
    passCount,
    totalMatched,
    truncated,
    falsePositiveCount,
    falsePositiveSamples,
    failures,
    summary,
  };
}

export interface ConcurrentVehicleSearchBurstAssessment {
  passed: boolean;
  wallMs: number;
  maxWallMs: number;
  http5xxCount: number;
  failures: string[];
  summary: string;
}

export function assessConcurrentVehicleSearchBurst(
  results: readonly AdversarialVehicleSearchAssessment[],
  wallMs: number,
  maxWallMs = ADVERSARIAL_VEHICLE_SEARCH_BURST_MAX_MS,
): ConcurrentVehicleSearchBurstAssessment {
  const failures: string[] = [];
  if (results.length < 3) {
    failures.push(`expected >= 3 concurrent vehicle-search queries, got ${results.length}`);
  }
  const http5xxCount = results.filter((r) => r.status >= 500 || r.status === 0).length;
  if (http5xxCount > 0) {
    failures.push(`${http5xxCount} burst request(s) returned 5xx/timeout`);
  }
  if (!isFiniteNum(wallMs) || wallMs > maxWallMs) {
    failures.push(`burst wall time ${Math.round(wallMs)}ms exceeds ${maxWallMs}ms`);
  }
  for (const r of results) {
    if (!r.passed) {
      failures.push(`${r.label}: ${r.failures.join("; ")}`);
    }
  }
  const passed = failures.length === 0;
  const summary =
    `wallMs=${Math.round(wallMs)}/${maxWallMs}; queries=${results.length}; ` +
    `statuses=${results.map((r) => `${r.label}=${r.status}(${Math.round(r.durationMs)}ms)`).join(",")}`;
  return {passed, wallMs, maxWallMs, http5xxCount, failures, summary};
}

// ============================================================================
// 2. Cold-Boot Contention / Post-Restart Storm Gate
// ============================================================================

export const COLD_BOOT_DIAGNOSTICS_MAX_MS = 5_000 as const;
export const COLD_BOOT_VEHICLE_SEARCH_MAX_MS = 15_000 as const;

export interface ColdBootProbeSample {
  status: number;
  durationMs: number;
  body: unknown;
  error?: string;
}

export interface ColdBootStormObservation {
  operationalAnalytics: ColdBootProbeSample;
  operatorAssessment: ColdBootProbeSample;
  subsystems: ColdBootProbeSample;
  vehicleSearch: ColdBootProbeSample;
  hostAdminStatus: ColdBootProbeSample;
  diagnosticsMaxMs?: number;
  vehicleSearchMaxMs?: number;
}

export interface ColdBootStormAssessment {
  passed: boolean;
  http5xxOrTimeoutCount: number;
  backfillProgressMonotonicOk: boolean;
  failures: string[];
  summary: string;
}

export function assessColdBootStorm(obs: ColdBootStormObservation): ColdBootStormAssessment {
  const diagMaxMs = obs.diagnosticsMaxMs ?? COLD_BOOT_DIAGNOSTICS_MAX_MS;
  const searchMaxMs = obs.vehicleSearchMaxMs ?? COLD_BOOT_VEHICLE_SEARCH_MAX_MS;
  const failures: string[] = [];

  const probes: Array<[string, ColdBootProbeSample, number]> = [
    ["operational-analytics", obs.operationalAnalytics, diagMaxMs],
    ["operator-assessment", obs.operatorAssessment, diagMaxMs],
    ["subsystems", obs.subsystems, diagMaxMs],
    ["vehicle-search(OOLU)", obs.vehicleSearch, searchMaxMs],
    ["host-admin/status", obs.hostAdminStatus, diagMaxMs],
  ];

  let http5xxOrTimeoutCount = 0;
  for (const [name, sample, maxMs] of probes) {
    if (sample.error) {
      http5xxOrTimeoutCount++;
      failures.push(`${name}: request error (${sample.error})`);
      continue;
    }
    if (sample.status >= 500 || sample.status === 0) {
      http5xxOrTimeoutCount++;
    }
    if (sample.status !== 200) {
      failures.push(`${name}: HTTP ${sample.status} (expected 200)`);
    }
    if (!isFiniteNum(sample.durationMs) || sample.durationMs > maxMs) {
      failures.push(`${name}: cold latency ${Math.round(sample.durationMs)}ms exceeds ${maxMs}ms`);
    }
  }

  // Deep schema checks on 200 payloads
  if (obs.operationalAnalytics.status === 200) {
    const v = validateOperationalAnalyticsPayload(obs.operationalAnalytics.body, {
      expectedGranularity: "monthly",
    });
    if (!v.valid) {
      failures.push(`operational-analytics schema invalid: ${v.violations.slice(0, 3).join("; ")}`);
    }
  }

  let backfillProgressMonotonicOk = true;
  if (obs.operatorAssessment.status === 200) {
    const v = validateOperatorAssessmentPayload(obs.operatorAssessment.body);
    if (!v.valid) {
      failures.push(`operator-assessment schema invalid: ${v.violations.slice(0, 3).join("; ")}`);
    }
    if (isRecord(obs.operatorAssessment.body) && isRecord(obs.operatorAssessment.body.backfill)) {
      const bf = obs.operatorAssessment.body.backfill;
      const processed = bf.processedMonths ?? bf.monthsCompleted;
      const total = bf.totalMonthsDiscovered ?? bf.monthsTotal;
      if (!isNonNegativeInt(processed) || !isNonNegativeInt(total)) {
        backfillProgressMonotonicOk = false;
        failures.push(
          `operator-assessment backfill month counters invalid (processedMonths=${String(processed)}, totalMonthsDiscovered=${String(total)})`,
        );
      } else if (processed > total) {
        backfillProgressMonotonicOk = false;
        failures.push(
          `operator-assessment backfill.processedMonths (${processed}) exceeds totalMonthsDiscovered (${total})`,
        );
      }
    } else {
      backfillProgressMonotonicOk = false;
      failures.push("operator-assessment payload missing backfill object");
    }
  } else {
    backfillProgressMonotonicOk = false;
  }

  if (obs.subsystems.status === 200) {
    const v = validateSubsystemsPayload(obs.subsystems.body);
    if (!v.valid) {
      failures.push(`subsystems schema invalid: ${v.reason ?? "validation failed"}`);
    }
  }

  if (obs.vehicleSearch.status === 200) {
    const v = assessAdversarialVehicleSearchResponse(
      obs.vehicleSearch.status,
      obs.vehicleSearch.body,
      {
        label: "cold-boot:startsWith:OOLU",
        query: ADVERSARIAL_STARTS_WITH_QUERY,
        matchMode: "startsWith",
        expectedLimit: 50,
        durationMs: obs.vehicleSearch.durationMs,
        maxMs: searchMaxMs,
        requireNonEmpty: false,
      },
    );
    if (!v.passed) {
      failures.push(`vehicle-search invalid: ${v.failures.join("; ")}`);
    }
  }

  if (obs.hostAdminStatus.status === 200) {
    const v = validateHostAdminStatusPayload(obs.hostAdminStatus.body);
    if (!v.valid) {
      failures.push(`host-admin/status schema invalid: ${v.violations.slice(0, 3).join("; ")}`);
    }
  }

  const passed = failures.length === 0;
  const summary = probes
    .map(([name, sample]) => `${name}=${sample.status}(${Math.round(sample.durationMs)}ms)`)
    .join("; ");
  return {passed, http5xxOrTimeoutCount, backfillProgressMonotonicOk, failures, summary};
}

// ============================================================================
// 3. End-to-End Live `BULK_UI` Provenance & Neutron Guardrail Delta Oracle
// ============================================================================

export const BULK_PROVENANCE_NOTE = "Regression bulk provenance verification" as const;
export const ADJUDICATION_PROVENANCE_SENTINEL = "OSCAR_ADJ_META:" as const;

export interface BulkBatchSnapshot {
  batchId: string;
  username: string;
  submissionMode: string;
  eventCount: number;
  neutronAlarmCount: number;
  gammaAlarmCount: number;
  observedDwellSamples: number;
  avgDwellSec: number | null;
}

export interface BulkProvenanceSnapshot {
  valid: boolean;
  bulkUiCount: number;
  totalBulkActions: number;
  totalBulkBatches: number;
  totalNeutronBulkCount: number;
  observedDwellSamples: number;
  avgDwellSec: number | null;
  operatorAttentionFlags: string[];
  siteAttentionFlagCounts: Record<string, number>;
  batches: BulkBatchSnapshot[];
  batchIds: ReadonlySet<string>;
}

function readIntField(obj: JsonRecord | undefined, key: string): number {
  if (!obj) return 0;
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : 0;
}

export function extractBulkProvenanceSnapshot(
  payload: unknown,
  username: string,
): BulkProvenanceSnapshot {
  const empty: BulkProvenanceSnapshot = {
    valid: false,
    bulkUiCount: 0,
    totalBulkActions: 0,
    totalBulkBatches: 0,
    totalNeutronBulkCount: 0,
    observedDwellSamples: 0,
    avgDwellSec: null,
    operatorAttentionFlags: [],
    siteAttentionFlagCounts: {},
    batches: [],
    batchIds: new Set<string>(),
  };
  if (!isRecord(payload) || !isRecord(payload.summary)) {
    return empty;
  }

  const summary = payload.summary;
  const modeCounts = isRecord(summary.modeCounts) ? summary.modeCounts : undefined;
  const bulkUiCount = readIntField(modeCounts, "BULK_UI");
  const totalBulkActions = readIntField(summary, "totalBulkActions");
  const totalBulkBatches = readIntField(summary, "totalBulkBatches");
  const totalNeutronBulkCount = readIntField(summary, "totalNeutronBulkCount");
  const observedDwellSamples = readIntField(summary, "observedDwellSamples");
  const avgDwellSec =
    typeof summary.avgDwellSec === "number" && Number.isFinite(summary.avgDwellSec)
      ? summary.avgDwellSec
      : null;

  const siteAttentionFlagCounts: Record<string, number> = {};
  if (isRecord(summary.attentionFlagCounts)) {
    for (const [k, v] of Object.entries(summary.attentionFlagCounts)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        siteAttentionFlagCounts[k] = Math.trunc(v);
      }
    }
  }

  const normalizedUser = username.trim().toLowerCase();
  const operatorAttentionFlags: string[] = [];
  if (Array.isArray(payload.operators)) {
    for (const op of payload.operators) {
      if (!isRecord(op)) continue;
      const opUser = typeof op.username === "string" ? op.username.trim().toLowerCase() : "";
      if (opUser && opUser === normalizedUser && Array.isArray(op.attentionFlags)) {
        for (const flag of op.attentionFlags) {
          if (typeof flag === "string" && flag.trim()) {
            operatorAttentionFlags.push(flag.trim());
          }
        }
      }
    }
  }

  const rawBatches = Array.isArray(payload.recentBulkBatches)
    ? payload.recentBulkBatches
    : Array.isArray(payload.batches)
      ? payload.batches
      : [];
  const batches: BulkBatchSnapshot[] = [];
  const batchIds = new Set<string>();
  for (const raw of rawBatches) {
    if (!isRecord(raw)) continue;
    const batchId = typeof raw.batchId === "string" ? raw.batchId.trim() : "";
    if (!batchId) continue;
    batchIds.add(batchId);
    const eventCount =
      typeof raw.eventCount === "number"
        ? Math.trunc(raw.eventCount)
        : typeof raw.actionCount === "number"
          ? Math.trunc(raw.actionCount)
          : 0;
    const neutronAlarmCount =
      typeof raw.neutronAlarmCount === "number"
        ? Math.trunc(raw.neutronAlarmCount)
        : typeof raw.neutronCount === "number"
          ? Math.trunc(raw.neutronCount)
          : 0;
    const gammaAlarmCount =
      typeof raw.gammaAlarmCount === "number"
        ? Math.trunc(raw.gammaAlarmCount)
        : typeof raw.gammaCount === "number"
          ? Math.trunc(raw.gammaCount)
          : 0;
    const batchDwellSamples = readIntField(raw, "observedDwellSamples");
    const batchAvgDwell =
      typeof raw.avgDwellSec === "number" && Number.isFinite(raw.avgDwellSec)
        ? raw.avgDwellSec
        : null;
    batches.push({
      batchId,
      username: typeof raw.username === "string" ? raw.username.trim() : "",
      submissionMode: typeof raw.submissionMode === "string" ? raw.submissionMode.trim() : "",
      eventCount,
      neutronAlarmCount,
      gammaAlarmCount,
      observedDwellSamples: batchDwellSamples,
      avgDwellSec: batchAvgDwell,
    });
  }

  return {
    valid: true,
    bulkUiCount,
    totalBulkActions,
    totalBulkBatches,
    totalNeutronBulkCount,
    observedDwellSamples,
    avgDwellSec,
    operatorAttentionFlags,
    siteAttentionFlagCounts,
    batches,
    batchIds,
  };
}

export interface BulkProvenanceDeltaObservation {
  before: BulkProvenanceSnapshot;
  afterPayload: unknown;
  username: string;
  expectedMinActions?: number;
  expectedMinNeutron?: number;
  guardrailBlockedBeforeConfirm: boolean;
  neutronConfirmChecked: boolean;
  eventDetailsVisibleText: string;
  expectedNote?: string;
}

export interface BulkProvenanceDeltaAssessment {
  passed: boolean;
  deltaBulkUi: number;
  deltaBulkActions: number;
  deltaBulkBatches: number;
  deltaNeutronBulk: number;
  deltaDwellSamples: number;
  matchedBatchId: string | null;
  neutronFlagPresent: boolean;
  sentinelNonLeakPassed: boolean;
  failures: string[];
  summary: string;
}

export function assessBulkProvenanceDelta(
  obs: BulkProvenanceDeltaObservation,
): BulkProvenanceDeltaAssessment {
  const expectedMinActions = obs.expectedMinActions ?? 2;
  const expectedMinNeutron = obs.expectedMinNeutron ?? 1;
  const expectedNote = obs.expectedNote ?? BULK_PROVENANCE_NOTE;
  const after = extractBulkProvenanceSnapshot(obs.afterPayload, obs.username);
  const failures: string[] = [];

  if (!obs.guardrailBlockedBeforeConfirm) {
    failures.push("Neutron bulk secondary-confirmation guardrail did not block submit before checkbox confirmation");
  }
  if (!obs.neutronConfirmChecked) {
    failures.push("Neutron bulk secondary-confirmation checkbox was not confirmed");
  }

  if (!after.valid) {
    failures.push("post-bulk operator-assessment payload missing or malformed");
  }

  const deltaBulkUi = after.bulkUiCount - obs.before.bulkUiCount;
  const deltaBulkActions = after.totalBulkActions - obs.before.totalBulkActions;
  const deltaBulkBatches = after.totalBulkBatches - obs.before.totalBulkBatches;
  const deltaNeutronBulk = after.totalNeutronBulkCount - obs.before.totalNeutronBulkCount;
  const deltaDwellSamples = after.observedDwellSamples - obs.before.observedDwellSamples;

  if (deltaBulkUi < expectedMinActions) {
    failures.push(`summary.modeCounts.BULK_UI delta=${deltaBulkUi} (expected >= ${expectedMinActions})`);
  }
  if (after.bulkUiCount < expectedMinActions) {
    failures.push(`summary.modeCounts.BULK_UI=${after.bulkUiCount} (expected >= ${expectedMinActions})`);
  }
  if (deltaBulkActions < expectedMinActions) {
    failures.push(`summary.totalBulkActions delta=${deltaBulkActions} (expected >= ${expectedMinActions})`);
  }
  if (deltaBulkBatches < 1) {
    failures.push(`summary.totalBulkBatches delta=${deltaBulkBatches} (expected >= 1)`);
  }
  if (deltaNeutronBulk < expectedMinNeutron) {
    failures.push(`summary.totalNeutronBulkCount delta=${deltaNeutronBulk} (expected >= ${expectedMinNeutron})`);
  }
  if (deltaDwellSamples < expectedMinActions) {
    failures.push(`summary.observedDwellSamples delta=${deltaDwellSamples} (expected >= ${expectedMinActions})`);
  }
  if (after.avgDwellSec === null) {
    failures.push("summary.avgDwellSec is null after live BULK_UI submission");
  }

  const normalizedUser = obs.username.trim().toLowerCase();
  const matchingBatch = after.batches.find(
    (b) =>
      !obs.before.batchIds.has(b.batchId) &&
      b.submissionMode === "BULK_UI" &&
      b.eventCount >= expectedMinActions &&
      b.neutronAlarmCount >= expectedMinNeutron &&
      (!normalizedUser || !b.username || b.username.toLowerCase() === normalizedUser),
  );
  if (!matchingBatch) {
    failures.push(
      `recentBulkBatches missing new BULK_UI batch with eventCount>=${expectedMinActions} and neutronAlarmCount>=${expectedMinNeutron}`,
    );
  }

  const neutronFlagPresent =
    after.operatorAttentionFlags.includes("NEUTRON_BULK_CLEARANCE") ||
    (after.siteAttentionFlagCounts.NEUTRON_BULK_CLEARANCE ?? 0) >= 1;
  if (!neutronFlagPresent) {
    failures.push("operator attention flags missing NEUTRON_BULK_CLEARANCE");
  }

  const noteVisible = obs.eventDetailsVisibleText.includes(expectedNote);
  const sentinelLeaked = obs.eventDetailsVisibleText.includes(ADJUDICATION_PROVENANCE_SENTINEL);
  const sentinelNonLeakPassed = noteVisible && !sentinelLeaked;
  if (!noteVisible) {
    failures.push(`Event Details visible notes did not contain expected clean note (${expectedNote})`);
  }
  if (sentinelLeaked) {
    failures.push(`Event Details leaked raw ${ADJUDICATION_PROVENANCE_SENTINEL} provenance sentinel into visible text`);
  }

  const passed = failures.length === 0;
  const summary =
    `deltaBulkUi=+${deltaBulkUi}; deltaBulkActions=+${deltaBulkActions}; deltaBatches=+${deltaBulkBatches}; ` +
    `deltaNeutronBulk=+${deltaNeutronBulk}; deltaDwell=+${deltaDwellSamples}(avg=${after.avgDwellSec ?? "null"}s); ` +
    `batch=${matchingBatch?.batchId ?? "none"}; neutronFlag=${neutronFlagPresent}; sentinelNonLeak=${sentinelNonLeakPassed}`;
  return {
    passed,
    deltaBulkUi,
    deltaBulkActions,
    deltaBulkBatches,
    deltaNeutronBulk,
    deltaDwellSamples,
    matchedBatchId: matchingBatch?.batchId ?? null,
    neutronFlagPresent,
    sentinelNonLeakPassed,
    failures,
    summary,
  };
}

// ============================================================================
// 4. Visual 20-Rule Threshold Editor Live Persist & Restore Round-Trip
// ============================================================================

export function computeSafeNumericParameterEdit(
  currentValue: number,
  minValue: number | null,
  maxValue: number | null,
  type: "INT" | "DOUBLE" | "FLOAT" = "DOUBLE",
): number {
  if (!Number.isFinite(currentValue)) {
    throw new Error(`currentValue must be finite, got ${String(currentValue)}`);
  }
  const min = minValue !== null && Number.isFinite(minValue) ? minValue : -Infinity;
  const max = maxValue !== null && Number.isFinite(maxValue) ? maxValue : Infinity;
  const step = 1;
  const format = (v: number): number => (type === "INT" ? Math.round(v) : Number(v.toFixed(2)));

  const up = format(currentValue + step);
  if (up <= max && up >= min && Math.abs(up - currentValue) > 1e-6) {
    return up;
  }
  const down = format(currentValue - step);
  if (down >= min && down <= max && Math.abs(down - currentValue) > 1e-6) {
    return down;
  }
  if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
    const mid = format((min + max) / 2);
    if (Math.abs(mid - currentValue) > 1e-6) return mid;
    const alt = format(min + (max - min) * 0.25);
    if (Math.abs(alt - currentValue) > 1e-6) return alt;
  }
  throw new Error(
    `Cannot compute distinct in-bounds edit for value=${currentValue} in [${min}, ${max}]`,
  );
}

export interface VisualRuleEditorRoundTripObservation {
  ruleId: string;
  paramName: string;
  initialValue: number;
  editedValue: number;
  saveStatus: number;
  reloadedUiValue: number | null;
  exportedValueAfterReload: number | null;
  subsystemsStatusAfterEdit: number;
  restoreStatus: number;
  restoredValueAfterCleanup: number | null;
  newPageErrors: number;
}

export interface VisualRuleEditorRoundTripAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export function assessVisualRuleEditorRoundTrip(
  obs: VisualRuleEditorRoundTripObservation,
): VisualRuleEditorRoundTripAssessment {
  const failures: string[] = [];
  const approxEq = (a: number | null, b: number): boolean =>
    a !== null && Number.isFinite(a) && Math.abs(a - b) <= 1e-4;

  if (Math.abs(obs.editedValue - obs.initialValue) <= 1e-6) {
    failures.push(`editedValue (${obs.editedValue}) must differ from initialValue (${obs.initialValue})`);
  }
  if (obs.saveStatus !== 200) {
    failures.push(`Visual Editor save returned HTTP ${obs.saveStatus} (expected 200)`);
  }
  if (!approxEq(obs.reloadedUiValue, obs.editedValue)) {
    failures.push(
      `reloaded UI input value=${String(obs.reloadedUiValue)} did not persist editedValue=${obs.editedValue}`,
    );
  }
  if (obs.exportedValueAfterReload !== null && !approxEq(obs.exportedValueAfterReload, obs.editedValue)) {
    failures.push(
      `exported activeRuleCatalog value=${String(obs.exportedValueAfterReload)} did not match editedValue=${obs.editedValue}`,
    );
  }
  if (obs.subsystemsStatusAfterEdit !== 200) {
    failures.push(
      `/diagnostics/subsystems returned HTTP ${obs.subsystemsStatusAfterEdit} after rule threshold edit (expected 200)`,
    );
  }
  if (obs.restoreStatus !== 200) {
    failures.push(`pre-test diagnostics config restore returned HTTP ${obs.restoreStatus} (expected 200)`);
  }
  if (!approxEq(obs.restoredValueAfterCleanup, obs.initialValue)) {
    failures.push(
      `restored parameter value=${String(obs.restoredValueAfterCleanup)} did not match initialValue=${obs.initialValue}`,
    );
  }
  if (obs.newPageErrors > 0) {
    failures.push(`${obs.newPageErrors} viewer pageerror(s) during Visual Editor round-trip`);
  }

  const passed = failures.length === 0;
  const summary =
    `${obs.ruleId}.${obs.paramName}: ${obs.initialValue} -> ${obs.editedValue} (save=${obs.saveStatus}, ` +
    `reloadUi=${String(obs.reloadedUiValue)}, subsystems=${obs.subsystemsStatusAfterEdit}, ` +
    `restore=${obs.restoreStatus}->${String(obs.restoredValueAfterCleanup)}, pageErrors=${obs.newPageErrors})`;
  return {passed, failures, summary};
}

// ============================================================================
// 5. Detached Host-Admin Extended Round-Trip & Zero-`docker.sock` Proof
// ============================================================================

const UUID_REGEX = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const HOLD_CREATED_REGEX =
  /Retention hold created:\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/i;

export function extractCreatedHoldId(resultBody: unknown): string | null {
  if (!isRecord(resultBody)) return null;
  if (isRecord(resultBody.data) && typeof resultBody.data.holdId === "string") {
    const trimmed = resultBody.data.holdId.trim();
    if (UUID_REGEX.test(trimmed)) return trimmed;
  }
  if (typeof resultBody.redactedOutput === "string") {
    const m = HOLD_CREATED_REGEX.exec(resultBody.redactedOutput);
    if (m?.[1]) return m[1];
  }
  return null;
}

export interface ParsedArchiveHoldIds {
  activeHoldIds: string[];
  releasedHoldIds: string[];
  allHoldIds: string[];
}

/**
 * Parses active vs released retention hold UUIDs from an `archive-hold-list`
 * Host-Admin result payload (supporting both structured `data.holds[]` and
 * psql tabular `SELECT id, store_key, id_scope, subject_type, subject_id,
 * resolution_mode, reason, created_by, created_at, released_at, released_by` output).
 */
export function extractArchiveHoldActiveIds(resultBody: unknown): ParsedArchiveHoldIds {
  const active = new Set<string>();
  const released = new Set<string>();
  const all = new Set<string>();

  if (!isRecord(resultBody)) {
    return {activeHoldIds: [], releasedHoldIds: [], allHoldIds: []};
  }

  if (isRecord(resultBody.data) && Array.isArray(resultBody.data.holds)) {
    for (const item of resultBody.data.holds) {
      if (!isRecord(item)) continue;
      const holdId = String(item.holdId ?? item.id ?? "").trim();
      if (!UUID_REGEX.test(holdId)) continue;
      all.add(holdId);
      const releasedAt = String(item.releasedAt ?? item.released_at ?? "").trim();
      if (releasedAt) released.add(holdId);
      else active.add(holdId);
    }
    if (all.size > 0) {
      return {
        activeHoldIds: [...active],
        releasedHoldIds: [...released],
        allHoldIds: [...all],
      };
    }
  }

  const output = typeof resultBody.redactedOutput === "string" ? resultBody.redactedOutput : "";
  const lines = output.split(/\r?\n/);
  let releasedAtColIdx = -1;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.includes("|") && /\breleased_at\b/i.test(line)) {
      const headers = line.split("|").map((h) => h.trim().toLowerCase());
      releasedAtColIdx = headers.indexOf("released_at");
      continue;
    }
    if (!line.includes("|")) continue;
    const cols = line.split("|").map((c) => c.trim());
    const firstCol = cols[0] ?? "";
    const uuidMatch = UUID_REGEX.exec(firstCol);
    if (!uuidMatch) continue;
    const holdId = uuidMatch[0];
    all.add(holdId);
    const colIdx = releasedAtColIdx >= 0 ? releasedAtColIdx : 9;
    const releasedCell = cols[colIdx] ?? "";
    if (releasedCell && releasedCell !== "-" && releasedCell.toLowerCase() !== "null") {
      released.add(holdId);
    } else {
      active.add(holdId);
    }
  }

  return {
    activeHoldIds: [...active],
    releasedHoldIds: [...released],
    allHoldIds: [...all],
  };
}

export interface HostAdminActionRunObservation {
  action: string;
  submitStatus: number;
  resultStatus: number;
  resultBody: unknown;
}

export interface HostAdminExtendedRoundTripObservation {
  agentActive: boolean;
  actions: readonly HostAdminActionRunObservation[];
  holdRoundTripExecuted: boolean;
  createdHoldId?: string | null;
  holdPresentAfterCreate?: boolean;
  holdReleasedAfterRelease?: boolean;
  uiRecentTasksVisible: boolean;
  uiObservedActions: readonly string[];
  dockerSockCheckExecuted: boolean;
  dockerSockPresentInContainer?: boolean;
  dockerSockMountPresent?: boolean;
}

export interface HostAdminExtendedRoundTripAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export function assessHostAdminExtendedRoundTrip(
  obs: HostAdminExtendedRoundTripObservation,
): HostAdminExtendedRoundTripAssessment {
  const failures: string[] = [];

  if (obs.agentActive) {
    const requiredActions = ["host-health-refresh", "archive-status", "archive-hold-list"];
    for (const reqAct of requiredActions) {
      const found = obs.actions.find((a) => a.action === reqAct);
      if (!found) {
        failures.push(`required host-admin action '${reqAct}' was not executed`);
      }
    }

    for (const run of obs.actions) {
      if (run.submitStatus !== 200 && run.submitStatus !== 202) {
        failures.push(`${run.action}: submit returned HTTP ${run.submitStatus} (expected 202/200)`);
        continue;
      }
      if (run.resultStatus !== 200) {
        failures.push(`${run.action}: result poll returned HTTP ${run.resultStatus} (expected 200)`);
        continue;
      }
      const resValidation = validateHostAdminTaskResultPayload(run.resultBody, {
        expectedAction: run.action,
      });
      if (!resValidation.valid) {
        failures.push(`${run.action}: ${resValidation.violations.join("; ")}`);
      }
    }

    if (obs.holdRoundTripExecuted) {
      if (!obs.createdHoldId || !UUID_REGEX.test(obs.createdHoldId)) {
        failures.push("archive-hold-create did not return a valid UUID holdId");
      }
      if (!obs.holdPresentAfterCreate) {
        failures.push("created holdId was not observed active in archive-hold-list");
      }
      if (!obs.holdReleasedAfterRelease) {
        failures.push("released holdId remained active after archive-hold-release");
      }
    }

    if (!obs.uiRecentTasksVisible) {
      failures.push("/health?tab=infrastructure host-admin-recent-tasks strip did not render");
    } else if (obs.actions.length > 0 && obs.uiObservedActions.length === 0) {
      failures.push("/health?tab=infrastructure host-admin-recent-tasks rendered 0 task rows after live actions");
    }
  }

  if (obs.dockerSockCheckExecuted) {
    if (obs.dockerSockPresentInContainer) {
      failures.push("SECURITY VIOLATION: /var/run/docker.sock exists inside the running oscar container");
    }
    if (obs.dockerSockMountPresent) {
      failures.push("SECURITY VIOLATION: running oscar container has a docker.sock mount");
    }
  }

  const passed = failures.length === 0;
  const actionSummary = obs.actions.map((a) => `${a.action}=${a.submitStatus}/${a.resultStatus}`).join(",");
  const summary =
    `agentActive=${obs.agentActive}; actions=[${actionSummary || "none"}]; ` +
    `holdRoundTrip=${obs.holdRoundTripExecuted ? (obs.createdHoldId ?? "failed") : "skipped(no-eligible-gen)"}; ` +
    `uiRecentTasks=${obs.uiRecentTasksVisible}(${obs.uiObservedActions.length}); ` +
    `dockerSockIsolated=${obs.dockerSockCheckExecuted ? (!obs.dockerSockPresentInContainer && !obs.dockerSockMountPresent) : "n/a"}`;
  return {passed, failures, summary};
}

// ============================================================================
// 6. 4-Operator Concurrent Contention Gate (`concurrency-stress`)
// ============================================================================

export const CONCURRENCY_STRESS_MIN_DURATION_MS = 25_000 as const;
export const CONCURRENCY_STRESS_MAX_DURATION_MS = 35_000 as const;

export const CONCURRENCY_WORKER_P95_BUDGETS = {
  dashboardAndHealthMs: 15_000,
  eventLogAndVehicleSearchMs: 15_000,
  diagnosticsApisMs: 5_000,
  nationalViewAndHlsMs: 15_000,
} as const;

export const CONCURRENCY_SCOPED_SEARCH_P95_BUDGET_MS = 20_000 as const;

/**
 * Resolve the latency budget (both single-probe ceiling and Worker 2 p95 budget)
 * for `concurrency-stress` Event Log / `vehicle-search` probes:
 *   - Explicit `CONCURRENCY_SEARCH_MAX_MS` override wins when configured.
 *   - Scoped partial-emulator hosts (e.g. Windows 11 + WSL 2 with `EXPECTED_ONLINE_LANES`)
 *     default to `20_000 ms` to absorb virtualized storage overhead while keeping
 *     0 5xx, 0 DuckDB 503s, 0 page errors, and 0 false positives 100% strict.
 *   - Native Linux unscoped hosts keep the strict `15_000 ms` default.
 */
export function resolveConcurrencySearchBudgetMs(options: {
  expectedOnlineLanes: readonly string[];
  concurrencySearchMaxMs?: number;
}): number {
  if (
    typeof options.concurrencySearchMaxMs === "number" &&
    Number.isFinite(options.concurrencySearchMaxMs) &&
    options.concurrencySearchMaxMs > 0
  ) {
    return options.concurrencySearchMaxMs;
  }
  return options.expectedOnlineLanes.length > 0
    ? CONCURRENCY_SCOPED_SEARCH_P95_BUDGET_MS
    : CONCURRENCY_WORKER_P95_BUDGETS.eventLogAndVehicleSearchMs;
}

export function computePercentile(samples: readonly number[], percentile: number): number | null {
  const finite = samples.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const clamped = Math.max(0, Math.min(100, percentile));
  const idx = Math.min(finite.length - 1, Math.max(0, Math.ceil((clamped / 100) * finite.length) - 1));
  return finite[idx] ?? null;
}

export interface ConcurrencyWorkerMetrics {
  workerId: "worker1-dashboard-health" | "worker2-eventlog-search" | "worker3-diagnostics-api" | "worker4-national-hls";
  iterations: number;
  latenciesMs: readonly number[];
  http5xxCount: number;
  duckDb503Count: number;
  pageErrorCount: number;
  unhandledRejectionCount: number;
  workerErrors: readonly string[];
}

export interface ConcurrencyWorkerP95Budgets {
  dashboardAndHealthMs: number;
  eventLogAndVehicleSearchMs: number;
  diagnosticsApisMs: number;
  nationalViewAndHlsMs: number;
}

export interface ConcurrencyStressObservation {
  elapsedMs: number;
  workers: readonly ConcurrencyWorkerMetrics[];
  hlsLeaseVerified: boolean;
  hlsLeaseClosedCleanly: boolean;
  p95Budgets?: Partial<ConcurrencyWorkerP95Budgets>;
}

export interface ConcurrencyStressAssessment {
  passed: boolean;
  totalIterations: number;
  total5xx: number;
  totalDuckDb503: number;
  totalPageErrors: number;
  totalUnhandledRejections: number;
  p95ByWorker: Record<string, number | null>;
  failures: string[];
  summary: string;
}

export function assessConcurrencyStressRun(
  obs: ConcurrencyStressObservation,
): ConcurrencyStressAssessment {
  const budgets = {
    ...CONCURRENCY_WORKER_P95_BUDGETS,
    ...(obs.p95Budgets ?? {}),
  };
  const failures: string[] = [];
  const p95ByWorker: Record<string, number | null> = {};

  if (obs.workers.length !== 4) {
    failures.push(`expected 4 parallel workers, got ${obs.workers.length}`);
  }

  let totalIterations = 0;
  let total5xx = 0;
  let totalDuckDb503 = 0;
  let totalPageErrors = 0;
  let totalUnhandledRejections = 0;

  const budgetFor = (id: ConcurrencyWorkerMetrics["workerId"]): number => {
    switch (id) {
      case "worker1-dashboard-health":
        return budgets.dashboardAndHealthMs;
      case "worker2-eventlog-search":
        return budgets.eventLogAndVehicleSearchMs;
      case "worker3-diagnostics-api":
        return budgets.diagnosticsApisMs;
      case "worker4-national-hls":
        return budgets.nationalViewAndHlsMs;
    }
  };

  for (const w of obs.workers) {
    totalIterations += w.iterations;
    total5xx += w.http5xxCount;
    totalDuckDb503 += w.duckDb503Count;
    totalPageErrors += w.pageErrorCount;
    totalUnhandledRejections += w.unhandledRejectionCount;

    const p95 = computePercentile(w.latenciesMs, 95);
    p95ByWorker[w.workerId] = p95;

    if (w.iterations < 1) {
      failures.push(`${w.workerId}: completed 0 iterations`);
    }
    if (w.http5xxCount > 0) {
      failures.push(`${w.workerId}: ${w.http5xxCount} HTTP 5xx response(s)`);
    }
    if (w.duckDb503Count > 0) {
      failures.push(`${w.workerId}: ${w.duckDb503Count} DuckDB 503/admission timeout(s)`);
    }
    if (w.pageErrorCount > 0) {
      failures.push(`${w.workerId}: ${w.pageErrorCount} browser pageerror(s)`);
    }
    if (w.unhandledRejectionCount > 0) {
      failures.push(`${w.workerId}: ${w.unhandledRejectionCount} unhandled promise rejection(s)`);
    }
    if (w.workerErrors.length > 0) {
      failures.push(`${w.workerId}: ${w.workerErrors.slice(0, 2).join(" | ")}`);
    }
    const maxP95 = budgetFor(w.workerId);
    if (p95 !== null && p95 > maxP95) {
      failures.push(`${w.workerId}: p95 latency ${Math.round(p95)}ms exceeds ${maxP95}ms`);
    }
  }

  if (!obs.hlsLeaseVerified) {
    failures.push("worker4-national-hls did not verify live Lane50 HLS viewer lease (start + heartbeat)");
  }
  if (!obs.hlsLeaseClosedCleanly) {
    failures.push("worker4-national-hls did not cleanly release Lane50 HLS viewer lease (closing)");
  }

  const passed = failures.length === 0;
  const p95Summary = Object.entries(p95ByWorker)
    .map(([k, v]) => `${k}=${v === null ? "n/a" : `${Math.round(v)}ms`}`)
    .join(", ");
  const summary =
    `elapsed=${(obs.elapsedMs / 1000).toFixed(1)}s; iterations=${totalIterations}; ` +
    `5xx=${total5xx}; duckDb503=${totalDuckDb503}; pageErrors=${totalPageErrors}; ` +
    `rejections=${totalUnhandledRejections}; hlsLease=${obs.hlsLeaseVerified}/${obs.hlsLeaseClosedCleanly}; ` +
    `p95=[${p95Summary}]`;
  return {
    passed,
    totalIterations,
    total5xx,
    totalDuckDb503,
    totalPageErrors,
    totalUnhandledRejections,
    p95ByWorker,
    failures,
    summary,
  };
}

// ============================================================================
// 7A. Air-Gap Zero-External-Request Guard
// ============================================================================

/**
 * Exact basemap tile hosts declared in `oscar-viewer/src/app/_components/maps/MapComponent.tsx`
 * and `MapUtils.ts`. Explicitly allowlisted ONLY on `/map` when no offline `.pmtiles`
 * basemap is active as default.
 */
export const MAP_BASEMAP_TILE_HOSTS: readonly string[] = [
  "tile.openstreetmap.org",
  "server.arcgisonline.com",
];

const INLINE_SCHEMES = new Set(["data:", "blob:", "about:", "javascript:", "chrome-extension:"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface BrowserOriginPolicyOptions {
  baseUrl: string;
  allowedOrigins?: readonly string[];
  allowMapTileHosts?: boolean;
  allowedMapTileHosts?: readonly string[];
}

export type BrowserOriginCategory =
  | "inline-scheme"
  | "same-origin"
  | "loopback"
  | "configured-peer"
  | "map-tile"
  | "external";

export interface BrowserOriginClassification {
  allowed: boolean;
  category: BrowserOriginCategory;
  host: string;
  url: string;
  reason: string;
}

function normalizedHostPort(parsed: URL): string {
  const defaultPort =
    parsed.protocol === "https:" || parsed.protocol === "wss:"
      ? "443"
      : parsed.protocol === "http:" || parsed.protocol === "ws:"
        ? "80"
        : "";
  const port = parsed.port || defaultPort;
  return `${parsed.hostname.toLowerCase()}:${port}`;
}

export const MAP_BEARING_VIEWER_ROUTES: ReadonlySet<string> = new Set([
  "/",
  "/map",
  "/dashboards",
  "/quick-view",
]);

/**
 * Returns true when a Viewer path or URL corresponds to a route that embeds
 * `<MapComponent />` (Dashboard QuickView `/`, `/map`, `/dashboards`, `/quick-view`).
 * All other routes MUST make zero basemap tile requests regardless of PMTiles state.
 */
export function isMapBearingViewerRoute(rawPathOrUrl: string): boolean {
  const trimmed = rawPathOrUrl.trim();
  if (!trimmed) return false;
  let pathname = trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return false;
    }
  } else {
    const qIdx = trimmed.indexOf("?");
    const hIdx = trimmed.indexOf("#");
    const cut = qIdx >= 0 && hIdx >= 0 ? Math.min(qIdx, hIdx) : Math.max(qIdx, hIdx);
    pathname = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
  }
  const normalized = pathname.length > 1 && pathname.endsWith("/")
    ? pathname.replace(/\/+$/, "")
    : pathname;
  return MAP_BEARING_VIEWER_ROUTES.has(normalized);
}

export function classifyBrowserRequestOrigin(
  rawUrl: string,
  options: BrowserOriginPolicyOptions,
): BrowserOriginClassification {
  const url = rawUrl.trim();
  if (!url) {
    return {allowed: true, category: "inline-scheme", host: "", url, reason: "empty URL"};
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // Relative path or malformed browser internal URL
    if (url.startsWith("/")) {
      return {allowed: true, category: "same-origin", host: "", url, reason: "relative same-origin path"};
    }
    return {allowed: false, category: "external", host: "", url, reason: `unparseable request URL: ${url}`};
  }

  const protocol = parsed.protocol.toLowerCase();
  if (INLINE_SCHEMES.has(protocol)) {
    return {allowed: true, category: "inline-scheme", host: "", url, reason: `inline scheme ${protocol}`};
  }

  const host = parsed.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) {
    return {allowed: true, category: "loopback", host, url, reason: `loopback host ${host}`};
  }

  const baseParsed = new URL(options.baseUrl);
  if (normalizedHostPort(parsed) === normalizedHostPort(baseParsed)) {
    return {allowed: true, category: "same-origin", host, url, reason: `matches OSCAR_BASE_URL (${host})`};
  }

  for (const allowedRaw of options.allowedOrigins ?? []) {
    if (!allowedRaw?.trim()) continue;
    try {
      const allowedParsed = new URL(allowedRaw.trim());
      if (normalizedHostPort(parsed) === normalizedHostPort(allowedParsed)) {
        return {
          allowed: true,
          category: "configured-peer",
          host,
          url,
          reason: `matches configured peer origin (${host})`,
        };
      }
    } catch {
      // ignore invalid optional origin entry
    }
  }

  if (options.allowMapTileHosts) {
    const tileHosts = new Set(
      (options.allowedMapTileHosts ?? MAP_BASEMAP_TILE_HOSTS).map((h) => h.toLowerCase()),
    );
    if (tileHosts.has(host)) {
      return {
        allowed: true,
        category: "map-tile",
        host,
        url,
        reason: `explicitly allowlisted online basemap tile host on /map (${host})`,
      };
    }
  }

  return {
    allowed: false,
    category: "external",
    host,
    url,
    reason: `external internet host '${host}' violates OSCAR air-gap zero-external-request policy`,
  };
}

export interface AirGapRequestAssessment {
  passed: boolean;
  totalRequests: number;
  externalRequests: BrowserOriginClassification[];
  summary: string;
}

export function assessAirGapBrowserRequests(
  urls: readonly string[],
  options: BrowserOriginPolicyOptions,
): AirGapRequestAssessment {
  const externalRequests: BrowserOriginClassification[] = [];
  const seenExternal = new Set<string>();
  for (const url of urls) {
    const classified = classifyBrowserRequestOrigin(url, options);
    if (!classified.allowed && !seenExternal.has(classified.url)) {
      seenExternal.add(classified.url);
      externalRequests.push(classified);
    }
  }
  const passed = externalRequests.length === 0;
  const sampleHosts = [...new Set(externalRequests.map((r) => r.host || r.url))].slice(0, 5);
  const summary = passed
    ? `0 external requests across ${urls.length} browser request(s)`
    : `${externalRequests.length} external request(s) detected across ${urls.length} total: ${sampleHosts.join(", ")}`;
  return {passed, totalRequests: urls.length, externalRequests, summary};
}

// ============================================================================
// 7B. DataGrid & SVG Chart Visual Integrity Oracle (`/national-view`)
// ============================================================================

export interface ViewportIntegritySample {
  viewportLabel: string;
  viewportWidth: number;
  documentScrollWidth: number;
  nationalTableFieldsVisible: readonly string[];
  missingCriticalFields: readonly string[];
  operatorOversightOverflowPx: number;
  fleetBenchmarkOverflowPx: number;
  operationalAnalyticsOverflowPx: number;
}

export interface OperationalAnalyticsChartGeometry {
  totalOccupancies: number;
  trendSvgFound: boolean;
  trendSvgWidth: number;
  trendSvgHeight: number;
  plottedElementCount: number;
  nanAttributeCount: number;
  nanAttributeSamples: readonly string[];
}

export interface DataGridAndChartIntegrityObservation {
  viewports: readonly ViewportIntegritySample[];
  chartGeometry: OperationalAnalyticsChartGeometry;
  maxAllowedOverflowPx?: number;
}

export interface DataGridAndChartIntegrityAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export const CRITICAL_NATIONAL_TABLE_FIELDS: readonly string[] = [
  "site",
  "numGammaAlarms",
  "numNeutronAlarms",
  "numOccupancies",
];

export function assessDataGridAndChartIntegrity(
  obs: DataGridAndChartIntegrityObservation,
): DataGridAndChartIntegrityAssessment {
  const maxOverflow = obs.maxAllowedOverflowPx ?? 2;
  const failures: string[] = [];

  if (obs.viewports.length < 2) {
    failures.push(`expected >= 2 viewport checks (1280x800 and 1920x1080), got ${obs.viewports.length}`);
  }

  for (const vp of obs.viewports) {
    const pageOverflow = vp.documentScrollWidth - vp.viewportWidth;
    if (pageOverflow > maxOverflow) {
      failures.push(
        `${vp.viewportLabel}: horizontal page overflow +${Math.round(pageOverflow)}px (scrollWidth=${vp.documentScrollWidth}, viewport=${vp.viewportWidth})`,
      );
    }
    if (vp.missingCriticalFields.length > 0) {
      failures.push(
        `${vp.viewportLabel}: NationalStatsTable missing visible data-field column(s): ${vp.missingCriticalFields.join(",")}`,
      );
    }
    if (vp.operatorOversightOverflowPx > maxOverflow) {
      failures.push(`${vp.viewportLabel}: OperatorOversightPanel page overflow +${Math.round(vp.operatorOversightOverflowPx)}px`);
    }
    if (vp.fleetBenchmarkOverflowPx > maxOverflow) {
      failures.push(`${vp.viewportLabel}: FleetBenchmarkPanel page overflow +${Math.round(vp.fleetBenchmarkOverflowPx)}px`);
    }
    if (vp.operationalAnalyticsOverflowPx > maxOverflow) {
      failures.push(`${vp.viewportLabel}: OperationalAnalyticsPanel page overflow +${Math.round(vp.operationalAnalyticsOverflowPx)}px`);
    }
  }

  const chart = obs.chartGeometry;
  if (chart.nanAttributeCount > 0) {
    failures.push(
      `OperationalAnalyticsPanel SVG contains ${chart.nanAttributeCount} NaN attribute(s): ${chart.nanAttributeSamples.slice(0, 5).join(", ")}`,
    );
  }
  if (chart.totalOccupancies > 0) {
    if (!chart.trendSvgFound || chart.trendSvgWidth <= 0 || chart.trendSvgHeight <= 0) {
      failures.push(
        `OperationalAnalyticsPanel trend SVG missing or zero-sized when totalOccupancies=${chart.totalOccupancies} (${Math.round(chart.trendSvgWidth)}x${Math.round(chart.trendSvgHeight)})`,
      );
    }
    if (chart.plottedElementCount <= 0) {
      failures.push(
        `OperationalAnalyticsPanel trend SVG rendered 0 plotted data geometries (bars/paths/polylines/circles) despite totalOccupancies=${chart.totalOccupancies}`,
      );
    }
  }

  const passed = failures.length === 0;
  const vpSummary = obs.viewports
    .map(
      (vp) =>
        `${vp.viewportLabel}(overflow=${Math.max(0, Math.round(vp.documentScrollWidth - vp.viewportWidth))}px,fields=${vp.nationalTableFieldsVisible.length})`,
    )
    .join("; ");
  const summary =
    `viewports=[${vpSummary}]; chart(occ=${chart.totalOccupancies},svg=${Math.round(chart.trendSvgWidth)}x${Math.round(chart.trendSvgHeight)},geom=${chart.plottedElementCount},nan=${chart.nanAttributeCount})`;
  return {passed, failures, summary};
}

// ============================================================================
// 7C. `--fail-on-skip` Unexpected-Skip Classifier
// ============================================================================

export interface AllowedSkipPattern {
  readonly scenario: string;
  readonly action: string;
  readonly profiles: readonly Profile[];
  readonly requiresCompanionScenario?: string;
}

/**
 * Tiny explicit allowlist of pre-lifecycle deferral skips permitted under `--fail-on-skip`.
 * Any other `skipped` check fails the run when `--fail-on-skip` / `OSCAR_FAIL_ON_SKIP=1` is enabled.
 */
export const ALLOWED_PRE_LIFECYCLE_DEFERRAL_SKIPS: readonly AllowedSkipPattern[] = [
  {
    scenario: "storage-health",
    action: "verify exact-five JPEG API and gallery",
    profiles: ["full", "3.9.2-release", "3.11.0-release"],
    requiresCompanionScenario: "storage-lifecycle",
  },
];

export function isAllowedPreLifecycleDeferralSkip(
  item: Pick<FunctionalResult, "scenario" | "action" | "status">,
  options: {
    profile: Profile;
    executedScenarios?: ReadonlySet<string>;
    scenarioFilter?: ReadonlySet<string>;
  },
): boolean {
  if (item.status !== "skipped") return false;
  return ALLOWED_PRE_LIFECYCLE_DEFERRAL_SKIPS.some((rule) => {
    if (item.scenario !== rule.scenario || item.action !== rule.action) return false;
    if (!rule.profiles.includes(options.profile)) return false;
    if (rule.requiresCompanionScenario) {
      if (options.executedScenarios && options.executedScenarios.size > 0) {
        return options.executedScenarios.has(rule.requiresCompanionScenario);
      }
      if (options.scenarioFilter && options.scenarioFilter.size > 0) {
        return options.scenarioFilter.has(rule.requiresCompanionScenario);
      }
    }
    return true;
  });
}

export interface UnexpectedSkipReport {
  totalSkipped: number;
  allowedSkipped: FunctionalResult[];
  unexpectedSkipped: FunctionalResult[];
  passed: boolean;
  summary: string;
}

export function findUnexpectedSkips(
  results: readonly FunctionalResult[],
  options: {
    profile: Profile;
    scenarioFilter?: ReadonlySet<string>;
  },
): UnexpectedSkipReport {
  const executedScenarios = new Set<string>(
    results.filter((r) => r.status !== "skipped").map((r) => r.scenario),
  );
  const skipped = results.filter((r) => r.status === "skipped");
  const allowedSkipped: FunctionalResult[] = [];
  const unexpectedSkipped: FunctionalResult[] = [];

  for (const item of skipped) {
    if (
      isAllowedPreLifecycleDeferralSkip(item, {
        profile: options.profile,
        executedScenarios,
        ...(options.scenarioFilter ? {scenarioFilter: options.scenarioFilter} : {}),
      })
    ) {
      allowedSkipped.push(item);
    } else {
      unexpectedSkipped.push(item);
    }
  }

  const passed = unexpectedSkipped.length === 0;
  const labels = unexpectedSkipped
    .slice(0, 10)
    .map((item) => `${item.scenario} / ${item.action} (${item.observed || "skipped"})`);
  const summary = passed
    ? `0 unexpected skipped checks (${allowedSkipped.length} allowlisted deferral skip(s))`
    : `${unexpectedSkipped.length} unexpected skipped check(s) under --fail-on-skip: ${labels.join("; ")}`;

  return {
    totalSkipped: skipped.length,
    allowedSkipped,
    unexpectedSkipped,
    passed,
    summary,
  };
}

// ============================================================================
// 8. Windows 11 + WSL 2 Active-Lane Health & Video Parity (`EXPECTED_ONLINE_LANES`)
// ============================================================================

const SAFE_LANE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/;

export function parseExpectedOnlineLanes(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  if (/[\0\r\n]/.test(raw)) {
    throw new Error("EXPECTED_ONLINE_LANES must not contain control characters");
  }
  const tokens = raw.split(",").map((part) => part.trim());
  if (tokens.some((t) => !t)) {
    throw new Error("EXPECTED_ONLINE_LANES must be a comma-separated list of non-empty lane names");
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    if (!SAFE_LANE_NAME_PATTERN.test(token)) {
      throw new Error(`EXPECTED_ONLINE_LANES contains an invalid lane name: ${token}`);
    }
    if (!seen.has(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

export interface LaneConnectionHealthRow {
  laneId: string;
  chips: readonly string[];
}

export interface ScopedLaneOnlineHealthAssessment {
  passed: boolean;
  scopedMode: boolean;
  checkedLaneCount: number;
  onlineCount: number;
  expectedOnlineConnectionCount: number;
  waitingCount: number;
  offlineCount: number;
  missingExpectedLanes: string[];
  invalidRows: string[];
  summary: string;
}

export function assessScopedLaneOnlineHealth(
  states: readonly LaneConnectionHealthRow[],
  options: {
    expectedLaneCount: number;
    expectedCameraCount: number;
    expectedOnlineLanes: readonly string[];
    laneConfigLanes?: ReadonlyArray<{name: string; cameraCount?: number}>;
  },
): ScopedLaneOnlineHealthAssessment {
  const scoped = options.expectedOnlineLanes.length > 0;
  const requireOneCameraPerLane = options.expectedCameraCount === options.expectedLaneCount;

  if (!scoped) {
    const connections = states.flatMap((lane) => lane.chips.map((chip) => ({laneId: lane.laneId, chip})));
    const waiting = connections.filter(({chip}) => /Waiting/i.test(chip));
    const offline = connections.filter(({chip}) => /Offline/i.test(chip));
    const online = connections.filter(({chip}) => /·\s*Online/i.test(chip));
    const expectedConnections = options.expectedLaneCount + options.expectedCameraCount;
    const invalidRows = states
      .filter((lane) => {
        const rpmCount = lane.chips.filter((chip) => /RPM/i.test(chip)).length;
        const cameraCount = lane.chips.filter((chip) => /Camera/i.test(chip)).length;
        return rpmCount !== 1 || (requireOneCameraPerLane && cameraCount !== 1);
      })
      .map((lane) => lane.laneId);
    const passed =
      connections.length === expectedConnections &&
      online.length === expectedConnections &&
      waiting.length === 0 &&
      offline.length === 0 &&
      invalidRows.length === 0;
    return {
      passed,
      scopedMode: false,
      checkedLaneCount: states.length,
      onlineCount: online.length,
      expectedOnlineConnectionCount: expectedConnections,
      waitingCount: waiting.length,
      offlineCount: offline.length,
      missingExpectedLanes: [],
      invalidRows,
      summary: `${online.length}/${expectedConnections} online; waiting=${waiting.length}; offline=${offline.length}; invalid rows=${invalidRows.join("|") || "none"}`,
    };
  }

  const byLaneId = new Map<string, LaneConnectionHealthRow>();
  for (const row of states) {
    byLaneId.set(row.laneId, row);
  }
  const missingExpectedLanes: string[] = [];
  const activeRows: LaneConnectionHealthRow[] = [];
  for (const laneName of options.expectedOnlineLanes) {
    const row = byLaneId.get(laneName);
    if (!row) missingExpectedLanes.push(laneName);
    else activeRows.push(row);
  }

  const csvCameraCountByLane = new Map<string, number>();
  for (const lane of options.laneConfigLanes ?? []) {
    if (typeof lane.cameraCount === "number" && Number.isInteger(lane.cameraCount) && lane.cameraCount >= 0) {
      csvCameraCountByLane.set(lane.name, lane.cameraCount);
    }
  }

  const connections = activeRows.flatMap((lane) => lane.chips.map((chip) => ({laneId: lane.laneId, chip})));
  const waiting = connections.filter(({chip}) => /Waiting/i.test(chip));
  const offline = connections.filter(({chip}) => /Offline/i.test(chip));
  const online = connections.filter(({chip}) => /·\s*Online/i.test(chip));
  const invalidRows = activeRows
    .filter((lane) => {
      const rpmCount = lane.chips.filter((chip) => /RPM/i.test(chip)).length;
      const cameraCount = lane.chips.filter((chip) => /Camera/i.test(chip)).length;
      const configuredCamCount = csvCameraCountByLane.get(lane.laneId);
      if (configuredCamCount !== undefined) {
        return rpmCount !== 1 || cameraCount !== configuredCamCount;
      }
      return rpmCount !== 1 || (requireOneCameraPerLane && cameraCount < 1);
    })
    .map((lane) => lane.laneId);

  const expectedConnectionsFromConfig =
    activeRows.length > 0 && activeRows.every((row) => csvCameraCountByLane.has(row.laneId))
      ? activeRows.reduce((sum, row) => sum + 1 + (csvCameraCountByLane.get(row.laneId) ?? 0), 0)
      : null;
  const expectedConnections = expectedConnectionsFromConfig ?? activeRows.reduce((sum, row) => sum + row.chips.length, 0);
  const minExpectedConnections = expectedConnectionsFromConfig ??
    options.expectedOnlineLanes.length * (requireOneCameraPerLane ? 2 : 1);
  const passed =
    missingExpectedLanes.length === 0 &&
    activeRows.length === options.expectedOnlineLanes.length &&
    connections.length === expectedConnections &&
    expectedConnections >= minExpectedConnections &&
    online.length === expectedConnections &&
    waiting.length === 0 &&
    offline.length === 0 &&
    invalidRows.length === 0;

  return {
    passed,
    scopedMode: true,
    checkedLaneCount: activeRows.length,
    onlineCount: online.length,
    expectedOnlineConnectionCount: expectedConnections,
    waitingCount: waiting.length,
    offlineCount: offline.length,
    missingExpectedLanes,
    invalidRows,
    summary:
      `scoped(${options.expectedOnlineLanes.join(",")}): ${online.length}/${expectedConnections} online; ` +
      `waiting=${waiting.length}; offline=${offline.length}; missing=${missingExpectedLanes.join("|") || "none"}; ` +
      `invalid rows=${invalidRows.join("|") || "none"}`,
  };
}

export interface MultiCameraLaneCandidate {
  name: string;
  cameraCount: number;
}

export interface MultiCameraLaneSelection {
  selected: MultiCameraLaneCandidate | null;
  scopedWithoutMultiCamera: boolean;
  reason: string;
}

/**
 * Select the multi-camera lane to probe in `lane-video`.
 * On unscoped hosts, strictly requires a Dashboard lane card with >=2 cameras (preferring `Lane03`).
 * On `EXPECTED_ONLINE_LANES`-scoped hosts, restricts selection to `expectedOnlineLanes`; when all
 * active scoped lanes are single-camera lanes, returns `scopedWithoutMultiCamera=true` so the harness
 * records an explicit passing justification rather than streaming an offline lane or silently skipping.
 */
export function selectMultiCameraLaneCandidate(
  cards: readonly MultiCameraLaneCandidate[],
  expectedOnlineLanes: readonly string[],
): MultiCameraLaneSelection {
  if (expectedOnlineLanes.length === 0) {
    const candidates = cards.filter((c) => c.name.length > 0 && c.cameraCount >= 2);
    const selected = candidates.find((c) => c.name === "Lane03") ?? candidates[0] ?? null;
    if (!selected) {
      return {
        selected: null,
        scopedWithoutMultiCamera: false,
        reason: "no lane card with >=2 camera indicators found on Dashboard",
      };
    }
    return {
      selected,
      scopedWithoutMultiCamera: false,
      reason: `selected ${selected.name} (${selected.cameraCount} cameras)`,
    };
  }

  const scopedSet = new Set(expectedOnlineLanes);
  const scopedCards = cards.filter((c) => c.name.length > 0 && scopedSet.has(c.name));
  if (scopedCards.length === 0) {
    return {
      selected: null,
      scopedWithoutMultiCamera: false,
      reason: `no Dashboard lane cards found matching EXPECTED_ONLINE_LANES (${expectedOnlineLanes.join(",")})`,
    };
  }
  const candidates = scopedCards.filter((c) => c.cameraCount >= 2);
  const selected = candidates.find((c) => c.name === "Lane03") ?? candidates[0] ?? null;
  if (selected) {
    return {
      selected,
      scopedWithoutMultiCamera: false,
      reason: `selected scoped multi-camera lane ${selected.name} (${selected.cameraCount} cameras)`,
    };
  }
  return {
    selected: null,
    scopedWithoutMultiCamera: true,
    reason:
      `scoped EXPECTED_ONLINE_LANES (${expectedOnlineLanes.join(",")}) contain only single-camera lanes; ` +
      "multi-camera switching verified on full 50-lane host",
  };
}

export interface OccupancyDatastreamItem {
  id?: unknown;
  outputName?: unknown;
  name?: unknown;
  "system@link"?: {uid?: unknown; title?: unknown};
  system?: {uid?: unknown; name?: unknown};
}

function escapeRegExpForLane(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function derivedLaneUidTails(laneName: string): string[] {
  const trimmed = laneName.trim().toLowerCase();
  if (!trimmed) return [];
  const tails = new Set<string>([trimmed, trimmed.replace(/\s+/g, "-")]);
  const numericMatch = /^lane[-_\s]*0*(\d+)$/i.exec(trimmed);
  if (numericMatch?.[1]) {
    const digits = String(Number(numericMatch[1]));
    tails.add(`lane-${digits}`);
    tails.add(`lane-${digits.padStart(2, "0")}`);
    tails.add(`lane${digits}`);
    tails.add(`lane${digits.padStart(2, "0")}`);
  }
  return [...tails];
}

/**
 * Filter occupancy datastream IDs for oldest-unadjudicated-alarm discovery in `adjudication`.
 * On unscoped hosts, preserves full configured-lane selection across all 50 lanes.
 * On `EXPECTED_ONLINE_LANES`-scoped hosts, restricts candidates strictly to active lanes
 * so `POST /controlstreams/<id>/commands` never targets a stopped (`AutoStart=false`) lane.
 */
export function selectCandidateOccupancyDatastreamIds(
  items: readonly OccupancyDatastreamItem[],
  options: {
    expectedOnlineLanes: readonly string[];
    laneConfigLanes?: ReadonlyArray<{name: string; uniqueId: string}>;
  },
): string[] {
  const scopedLanes = options.expectedOnlineLanes.map((l) => l.trim()).filter(Boolean);
  const occupancyItems = items.filter(
    (item) => String(item.outputName ?? "").trim() === "occupancy" && String(item.id ?? "").trim().length > 0,
  );

  if (scopedLanes.length === 0) {
    const configuredUids = options.laneConfigLanes?.length
      ? new Set(options.laneConfigLanes.map((l) => l.uniqueId.trim().toLowerCase()).filter(Boolean))
      : null;
    const ids: string[] = [];
    for (const item of occupancyItems) {
      if (configuredUids && configuredUids.size > 0) {
        const sysUid = String(item["system@link"]?.uid ?? item.system?.uid ?? "").trim().toLowerCase();
        const tail = sysUid.split(":").pop() ?? "";
        if (!tail || !configuredUids.has(tail)) continue;
      }
      ids.push(String(item.id).trim());
    }
    return ids;
  }

  const scopedNamesLower = new Set(scopedLanes.map((l) => l.toLowerCase()));
  const exactConfiguredUids = new Set<string>();
  const matchedViaConfig = new Set<string>();
  for (const lane of options.laneConfigLanes ?? []) {
    const nameLower = lane.name.trim().toLowerCase();
    const uidLower = lane.uniqueId.trim().toLowerCase();
    if (scopedNamesLower.has(nameLower) && uidLower) {
      exactConfiguredUids.add(uidLower);
      matchedViaConfig.add(nameLower);
    }
  }

  const unmatchedScopedLanes = scopedLanes.filter((l) => !matchedViaConfig.has(l.toLowerCase()));
  const fallbackUidTails = new Set<string>(
    unmatchedScopedLanes.flatMap((laneName) => derivedLaneUidTails(laneName)),
  );
  const fallbackTitlePatterns = unmatchedScopedLanes.map(
    (laneName) => new RegExp(`^${escapeRegExpForLane(laneName)}(?:\\s*[-–:|]\\s*|$)`, "i"),
  );

  const ids: string[] = [];
  for (const item of occupancyItems) {
    const sysUid = String(item["system@link"]?.uid ?? item.system?.uid ?? "").trim().toLowerCase();
    const tail = sysUid.split(":").pop() ?? "";
    if (tail && (exactConfiguredUids.has(tail) || fallbackUidTails.has(tail))) {
      ids.push(String(item.id).trim());
      continue;
    }
    if (fallbackTitlePatterns.length > 0) {
      const titleCandidates = [
        String(item["system@link"]?.title ?? "").trim(),
        String(item.system?.name ?? "").trim(),
        String(item.name ?? "").trim(),
      ].filter(Boolean);
      if (titleCandidates.some((title) => fallbackTitlePatterns.some((re) => re.test(title)))) {
        ids.push(String(item.id).trim());
      }
    }
  }
  return ids;
}
