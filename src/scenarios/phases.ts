import type {Profile} from "../types.js";

export type ExecutionPhaseName =
  | "read-only"
  | "mutating-no-restart"
  | "ephemeral-sandbox"
  | "storage-lifecycle";

export interface ExecutionPhaseDefinition {
  readonly phase: ExecutionPhaseName;
  readonly description: string;
  readonly scenarios: readonly string[];
}

/**
 * Deterministic 4-phase execution DAG:
 *   Phase 1 (read-only)           -> non-mutating UI/API/diagnostics/extensions/10yr/storage-health
 *   Phase 2 (mutating-no-restart) -> controlled reserved-lane RPM/OCR/EML/UFF/adjudication mutations
 *   Phase 3 (ephemeral-sandbox)   -> isolated ephemeral :8444 Training Sandbox & 23-lab Academy
 *   Phase 4 (storage-lifecycle)   -> whole-deployment restart, journal recovery, retention & backup
 */
export const EXECUTION_PHASES: readonly ExecutionPhaseDefinition[] = [
  {
    phase: "read-only",
    description: "Non-mutating UI, API, diagnostics, extensions, 10-year scale, and single-pass storage-health verification",
    scenarios: [
      "preflight",
      "viewer-navigation",
      "map-national-servers",
      "sensorhub-admin",
      "site-reference",
      "status-of-health",
      "dashboard-health",
      "subsystem-diagnostics",
      "lane-video",
      "event-filtering",
      "operational-views",
      "reporting",
      "alarm-transfer",
      "alarm-transfer-camera",
      "runtime-extensions",
      "storage-health",
      "ten-year-scale",
      "concurrency-stress",
      "operator-journey-wan",
    ],
  },
  {
    phase: "mutating-no-restart",
    description: "Controlled reserved-lane RPM alarms, faults, adjudication, EML, Vehicle OCR, Cargo UFF, WebRelay, extended occupancy, and adjudication reports",
    scenarios: [
      "rpm-connection",
      "rpm-faults",
      "rpm-alarms",
      "event-uuid",
      "adjudication",
      "eml-auto-adjudication",
      "vehicle-ocr",
      "cargo-uff",
      "lane-webrelay",
      "multi-node-federation",
      "extended-occupancy",
      "adjudication-report",
    ],
  },
  {
    phase: "ephemeral-sandbox",
    description: "Isolated ephemeral Training Sandbox (:8444) and opt-in Multi-Tenant OSCAR Academy verification",
    scenarios: ["training-sandbox", "academy-multi-tenant"],
  },
  {
    phase: "storage-lifecycle",
    description: "Whole-deployment restart, journal recovery, retention compaction, continual backup, single-pass tarball backup, and opt-in Windows oscar.bat stop quiescence verification",
    scenarios: ["storage-lifecycle", "windows-stop-quiescence"],
  },
];

/**
 * Cross-platform Windows 11 + WSL 2 acceptance scenario set: verifies all UI, API,
 * diagnostics, Runtime Extensions, Cargo UFF, and 10-year scale surfaces without
 * requiring Linux-only Docker storage probes.
 */
export const WINDOWS_ACCEPTANCE_SCENARIOS: ReadonlySet<string> = new Set([
  "preflight",
  "viewer-navigation",
  "map-national-servers",
  "sensorhub-admin",
  "site-reference",
  "status-of-health",
  "dashboard-health",
  "subsystem-diagnostics",
  "lane-video",
  "event-filtering",
  "operational-views",
  "reporting",
  "alarm-transfer",
  "alarm-transfer-camera",
  "runtime-extensions",
  "cargo-uff",
  "ten-year-scale",
  "concurrency-stress",
  "operator-journey-wan",
  "adjudication",
]);

/** Every scenario belonging to a standard non-restore profile. */
export const PHASED_SCENARIOS: ReadonlySet<string> = new Set(
  EXECUTION_PHASES.flatMap((entry) => entry.scenarios),
);

export function isMutatingProfile(profile: Profile): boolean {
  return profile === "candidate-fast" ||
    profile === "full" ||
    profile === "3.9.2-release" ||
    profile === "3.11.0-release";
}

export function includesStorageLifecycleByDefault(profile: Profile): boolean {
  return profile === "full" || profile === "3.9.2-release" || profile === "3.11.0-release";
}
