import type {APIRequestContext, Page} from "playwright";
import {
  selectCandidateOccupancyDatastreamIds,
  type OccupancyDatastreamItem,
} from "./hardening-oracles.js";
import {isPublicObservationId} from "./public-observation-id.js";
import {describeError, poll, sleep} from "./util.js";

export const OFFLINE_ADJUDICATION_MAX_MS = 10_000;
export const POST_RESTART_LIVE_ADJUDICATION_MAX_MS = 10_000;
export const UNHANDLED_CONTROL_FAST_REJECT_MAX_MS = 5_000;
export const CONSYS_READ_ISOLATION_MAX_MS = 5_000;
export const CONSYS_BURST_COMMAND_COUNT = 6;
export const CONSYS_READ_STAGGER_MS = 30;

export interface ConSysSystemSummary {
  readonly id: string;
  readonly uid: string;
  readonly name: string;
  readonly parentSystemId?: string;
}

export interface LaneSystemHierarchy {
  readonly laneSystem: ConSysSystemSummary;
  readonly subsystems: readonly ConSysSystemSummary[];
}

export interface ConSysControlStreamRecord {
  readonly id: string;
  readonly inputName: string;
  readonly name?: string;
  readonly systemUid?: string;
  readonly systemId?: string;
  readonly controlledDefinitions: readonly string[];
}

export interface SafeNonAdjudicationProbe {
  readonly controlStreamId: string;
  readonly inputName: string;
  readonly systemUid: string;
  readonly payload: {readonly parameters: unknown};
  readonly probeDescription: string;
}

export interface AdjudicationCommandPayload {
  readonly parameters: {
    readonly feedback: string;
    readonly adjudicationCode: number;
    readonly isotopesCount: number;
    readonly isotopes: readonly string[];
    readonly secondaryInspectionStatus: string;
    readonly filePathCount: number;
    readonly filePaths: readonly string[];
    readonly occupancyObsId: string;
    readonly vehicleId: string;
  };
}

export interface CommandSubmissionObservation {
  readonly httpStatus: number;
  readonly latencyMs: number;
  readonly statusCode: string;
  readonly commandId: string;
  readonly message: string;
  readonly bodyExcerpt: string;
  readonly transportError?: string;
}

export interface OccupancyAdjudicationState {
  readonly count: number;
  readonly ids: readonly string[];
}

export interface OracleAssessment {
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly summary: string;
}

export interface OfflineLaneAdjudicationObservation {
  readonly laneLabel: string;
  readonly laneStoppedVerified: boolean;
  readonly obsId: string;
  readonly command: CommandSubmissionObservation;
  readonly occupancyAfter: OccupancyAdjudicationState;
  readonly expectedCodeMarker: string;
  readonly maxLatencyMs?: number;
}

export interface PostRestartLiveAdjudicationObservation {
  readonly laneLabel: string;
  readonly laneRestartedVerified: boolean;
  readonly obsId: string;
  readonly command: CommandSubmissionObservation;
  readonly occupancyAfter: OccupancyAdjudicationState;
  readonly expectedCodeMarker: string;
  readonly maxLatencyMs?: number;
}

export interface OfflineAdjudicationRestartObservation {
  readonly laneLabel: string;
  readonly laneStoppedVerified: boolean;
  readonly offlineObsId: string;
  readonly offlineCommand: CommandSubmissionObservation;
  readonly offlineOccupancyAfter: OccupancyAdjudicationState;
  readonly expectedOfflineCodeMarker: string;
  readonly laneRestartedVerified: boolean;
  readonly postRestartObsId: string;
  readonly postRestartCommand: CommandSubmissionObservation;
  readonly postRestartOccupancyAfter: OccupancyAdjudicationState;
  readonly expectedPostRestartCodeMarker: string;
  readonly maxLatencyMs?: number;
}

export interface UnhandledControlFastRejectObservation {
  readonly controlStreamId: string;
  readonly inputName: string;
  readonly laneStoppedVerified: boolean;
  readonly response: CommandSubmissionObservation;
  readonly maxLatencyMs?: number;
}

export interface ConSysReadProbeObservation {
  readonly kind: "observations" | "observations-count";
  readonly httpStatus: number;
  readonly latencyMs: number;
  readonly bodyExcerpt?: string;
  readonly transportError?: string;
}

export interface ConSysReadPoolIsolationObservation {
  readonly burstCommands: readonly CommandSubmissionObservation[];
  readonly readProbes: readonly ConSysReadProbeObservation[];
  readonly minBurstCommands?: number;
  readonly maxReadLatencyMs?: number;
  readonly maxCommandLatencyMs?: number;
}

export interface ConSysReadPoolIsolationAssessment extends OracleAssessment {
  readonly burstCount: number;
  readonly burstSucceeded: number;
  readonly readCount: number;
  readonly http503Count: number;
  readonly http5xxCount: number;
  readonly maxReadLatencyMs: number;
  readonly maxCommandLatencyMs: number;
}

export type SensorHubModuleAction = "stop" | "start";

export interface SensorHubModuleStateResult {
  readonly laneLabel: string;
  readonly action: SensorHubModuleAction;
  readonly previousState: string;
  readonly finalState: string;
  readonly transitioned: boolean;
  readonly confirmDialogText: string;
}

export interface VaadinBoundingBoxLike {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface VaadinAdminLocatorLike {
  locator(selector: string): VaadinAdminLocatorLike;
  filter(options: {hasText?: RegExp; has?: VaadinAdminLocatorLike}): VaadinAdminLocatorLike;
  first(): VaadinAdminLocatorLike;
  nth(index: number): VaadinAdminLocatorLike;
  count(): Promise<number>;
  isVisible(): Promise<boolean>;
  innerText(): Promise<string>;
  boundingBox(): Promise<VaadinBoundingBoxLike | null>;
  click(options?: {timeout?: number; button?: "left" | "right" | "middle"}): Promise<void>;
  waitFor(options?: {state?: "visible" | "hidden" | "attached" | "detached"; timeout?: number}): Promise<void>;
  evaluate<R, Arg = void>(fn: (el: HTMLElement, arg: Arg) => R, arg?: Arg): Promise<R>;
}

export interface VaadinAdminPageLike {
  locator(selector: string): VaadinAdminLocatorLike;
  mouse: {
    click(x: number, y: number, options?: {button?: "left" | "right" | "middle"}): Promise<void>;
  };
  keyboard: {
    press(key: string): Promise<void>;
  };
  close?(): Promise<void>;
}

export type SensorHubAdminPage = Page | VaadinAdminPageLike;

export interface SetSensorHubAdminLaneStateOptions {
  readonly laneLabel: string;
  readonly action: SensorHubModuleAction;
  readonly navigateToAdmin?: () => Promise<void>;
  readonly uiTimeoutMs?: number;
  readonly stateTimeoutMs?: number;
  readonly wait?: (ms: number) => Promise<void>;
}

export interface CommandHttpResponseLike {
  status(): number;
  text(): Promise<string>;
  dispose(): Promise<void>;
}

export interface ConSysRequestContextLike {
  post(
    url: string,
    options?: {
      headers?: Record<string, string>;
      data?: unknown;
      timeout?: number;
    },
  ): Promise<CommandHttpResponseLike>;
  get(
    url: string,
    options?: {
      headers?: Record<string, string>;
      timeout?: number;
    },
  ): Promise<CommandHttpResponseLike>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function derivedLaneUidTails(laneLabel: string): string[] {
  const lower = laneLabel.trim().toLowerCase();
  const tails = new Set<string>();
  if (!lower) return [];
  tails.add(lower);
  const compact = lower.match(/^lane[-_ ]?(\d+)$/);
  if (compact?.[1]) {
    const rawNum = compact[1];
    const num = Number(rawNum);
    const padded = Number.isFinite(num) ? String(num).padStart(2, "0") : rawNum;
    tails.add(`lane-${rawNum}`);
    tails.add(`lane-${padded}`);
    tails.add(`lane${rawNum}`);
    tails.add(`lane${padded}`);
  }
  return [...tails];
}

function extractSystemIdFromHref(href: string): string | undefined {
  const match = /\/systems\/([^/?#]+)/i.exec(href.trim());
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function normalizeSystemEntry(raw: unknown): ConSysSystemSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const props = item.properties && typeof item.properties === "object"
    ? (item.properties as Record<string, unknown>)
    : {};
  const id = String(item.id ?? props.id ?? "").trim();
  const uid = String(item.uid ?? props.uid ?? props.uniqueId ?? "").trim();
  const name = String(item.name ?? props.name ?? "").trim();
  if (!id || !uid) return null;

  const directParentId = String(item["parentSystem@id"] ?? props["parentSystem@id"] ?? "").trim();
  const parentLink = item["parentSystem@link"] ?? props["parentSystem@link"];
  const linkParentHref = parentLink && typeof parentLink === "object"
    ? String((parentLink as Record<string, unknown>).href ?? "").trim()
    : "";
  const parentSystemId = directParentId || (linkParentHref ? extractSystemIdFromHref(linkParentHref) : undefined);

  return {
    id,
    uid,
    name,
    ...(parentSystemId ? {parentSystemId} : {}),
  };
}

/**
 * Extracts the exact target `LaneSystem` (e.g. reserved `Lane50`) and its direct
 * subsystems (RPM, camera(s), etc.) from a ConSys `/systems` collection payload.
 * Never matches foreign lanes.
 */
export function extractLaneSystemHierarchy(
  systemsPayload: unknown,
  laneLabel: string,
): LaneSystemHierarchy | null {
  const expectedLower = laneLabel.trim().toLowerCase();
  if (!expectedLower || !systemsPayload || typeof systemsPayload !== "object") return null;
  const rawItems = Array.isArray((systemsPayload as {items?: unknown[]}).items)
    ? (systemsPayload as {items: unknown[]}).items
    : [];

  const systems: ConSysSystemSummary[] = [];
  for (const raw of rawItems) {
    const parsed = normalizeSystemEntry(raw);
    if (parsed) systems.push(parsed);
  }

  const candidateTails = new Set(derivedLaneUidTails(laneLabel));
  const laneSystem = systems.find((sys) => {
    const uidLower = sys.uid.toLowerCase();
    if (!uidLower.includes(":lane:")) return false;
    const nameLower = sys.name.toLowerCase();
    const uidTail = uidLower.split(":").pop() ?? "";
    return nameLower === expectedLower || candidateTails.has(uidTail);
  });
  if (!laneSystem) return null;

  const laneUidPrefix = `${laneSystem.uid.toLowerCase()}:`;
  const laneSuffix = laneSystem.uid.toLowerCase().split(":").pop() ?? "";
  const laneMemberToken = laneSuffix ? `:${laneSuffix}` : "";
  const laneMemberPrefix = laneSuffix ? `:${laneSuffix}:` : "";
  const subsystems = systems.filter((sys) => {
    if (sys.id === laneSystem.id) return false;
    const uidLower = sys.uid.toLowerCase();
    if (sys.parentSystemId === laneSystem.id || uidLower.startsWith(laneUidPrefix)) {
      return true;
    }
    if (laneMemberToken && (uidLower.endsWith(laneMemberToken) || uidLower.includes(laneMemberPrefix))) {
      return uidLower.includes(":sensor:") || uidLower.includes(":process:");
    }
    return false;
  });

  return {laneSystem, subsystems};
}

/**
 * Normalizes direct child systems returned by `/sensorhub/api/systems/<id>/subsystems`.
 * ConSys `/subsystems` responses omit `parentSystem@id` and use `urn:osh:sensor:*` child
 * UIDs, so every distinct item other than the parent lane itself belongs directly to it.
 */
export function extractDirectSubsystems(
  subsystemsPayload: unknown,
  laneSystem: Pick<ConSysSystemSummary, "id" | "uid">,
): ConSysSystemSummary[] {
  if (!subsystemsPayload || typeof subsystemsPayload !== "object") return [];
  const rawItems = Array.isArray((subsystemsPayload as {items?: unknown[]}).items)
    ? (subsystemsPayload as {items: unknown[]}).items
    : [];
  const seenIds = new Set<string>();
  const result: ConSysSystemSummary[] = [];
  for (const raw of rawItems) {
    const parsed = normalizeSystemEntry(raw);
    if (!parsed || parsed.id === laneSystem.id || seenIds.has(parsed.id)) continue;
    seenIds.add(parsed.id);
    result.push({
      ...parsed,
      parentSystemId: parsed.parentSystemId ?? laneSystem.id,
    });
  }
  return result;
}

/**
 * Parses a ConSys `/controlstreams` or `/systems/<id>/controlstreams` collection
 * payload into normalized control-stream records.
 */
export function parseControlStreamItems(
  payload: unknown,
  fallbackSystem?: Pick<ConSysSystemSummary, "id" | "uid">,
): ConSysControlStreamRecord[] {
  if (!payload || typeof payload !== "object") return [];
  const rawItems = Array.isArray((payload as {items?: unknown[]}).items)
    ? (payload as {items: unknown[]}).items
    : [];
  const records: ConSysControlStreamRecord[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const cs = raw as Record<string, unknown>;
    const id = String(cs.id ?? "").trim();
    const inputName = String(cs.inputName ?? "").trim();
    if (!id) continue;

    const name = typeof cs.name === "string" && cs.name.trim().length > 0 ? cs.name.trim() : undefined;
    const sysLink = cs["system@link"];
    const sysLinkObj = sysLink && typeof sysLink === "object"
      ? (sysLink as Record<string, unknown>)
      : undefined;
    const systemUid = (typeof sysLinkObj?.uid === "string" && sysLinkObj.uid.trim().length > 0
      ? sysLinkObj.uid.trim()
      : undefined) ?? fallbackSystem?.uid;
    const rawSysId = typeof cs["system@id"] === "string" && cs["system@id"].trim().length > 0
      ? cs["system@id"].trim()
      : (typeof sysLinkObj?.href === "string" ? extractSystemIdFromHref(sysLinkObj.href) : undefined);
    const systemId = rawSysId ?? fallbackSystem?.id;

    const controlledDefinitions: string[] = [];
    if (Array.isArray(cs.controlledProperties)) {
      for (const prop of cs.controlledProperties) {
        if (!prop || typeof prop !== "object") continue;
        const propObj = prop as Record<string, unknown>;
        for (const key of ["definition", "href", "uri"] as const) {
          const val = propObj[key];
          if (typeof val === "string" && val.trim().length > 0) {
            controlledDefinitions.push(val.trim());
          }
        }
      }
    }

    records.push({
      id,
      inputName,
      ...(name ? {name} : {}),
      ...(systemUid ? {systemUid} : {}),
      ...(systemId ? {systemId} : {}),
      controlledDefinitions,
    });
  }
  return records;
}

function isAdjudicationStreamRecord(stream: ConSysControlStreamRecord): boolean {
  const inputLower = stream.inputName.toLowerCase();
  if (inputLower === "adjudicationcontrol" || inputLower === "adjudication") {
    return true;
  }
  return stream.controlledDefinitions.some((def) => /\/rad\/adjudication\b|adjudication$/i.test(def));
}

function controlStreamBelongsToSystem(
  stream: ConSysControlStreamRecord,
  system: Pick<ConSysSystemSummary, "id" | "uid">,
): boolean {
  if (stream.systemUid && stream.systemUid.toLowerCase() === system.uid.toLowerCase()) {
    return true;
  }
  if (stream.systemId && stream.systemId === system.id) {
    return true;
  }
  return false;
}

/**
 * Selects the adjudication control stream belonging strictly to `laneSystem`.
 */
export function selectLaneAdjudicationControlStream(
  streams: readonly ConSysControlStreamRecord[],
  laneSystem: Pick<ConSysSystemSummary, "id" | "uid">,
): ConSysControlStreamRecord | null {
  for (const stream of streams) {
    if (!controlStreamBelongsToSystem(stream, laneSystem)) continue;
    if (isAdjudicationStreamRecord(stream)) return stream;
  }
  return null;
}

/**
 * Selects a strictly benign, schema-valid non-adjudication control stream probe
 * belonging ONLY to `laneSystem` or its subsystems (for verifying immediate
 * fast-reject while `laneSystem` is stopped).
 *
 * Deliberately excludes adjudication control streams, relay/hardware actuators
 * (`laneRelay`, `webRelay`), and video recording controls (`ffmpegFileControl`).
 */
export function selectSafeNonAdjudicationProbe(
  streams: readonly ConSysControlStreamRecord[],
  laneSystem: Pick<ConSysSystemSummary, "id" | "uid">,
  subsystems: readonly Pick<ConSysSystemSummary, "id" | "uid">[],
): SafeNonAdjudicationProbe | null {
  const allowedSystems = [laneSystem, ...subsystems];
  const scoped = streams.filter((stream) =>
    !isAdjudicationStreamRecord(stream) &&
    allowedSystems.some((sys) => controlStreamBelongsToSystem(stream, sys)),
  );

  // Priority 1: Camera HLS stream control with benign `endStream` no-op
  const hlsStream = scoped.find((stream) => {
    const inputLower = stream.inputName.toLowerCase();
    return inputLower === "ffmpeghlscontrol" ||
      stream.controlledDefinitions.some((def) => /streamcontrol|hlsvideo/i.test(def));
  });
  if (hlsStream) {
    return {
      controlStreamId: hlsStream.id,
      inputName: hlsStream.inputName || "ffmpegHlsControl",
      systemUid: hlsStream.systemUid ?? laneSystem.uid,
      payload: {parameters: {streamControl: "endStream"}},
      probeDescription: "ffmpegHlsControl(endStream)",
    };
  }

  // Priority 2: Rapiscan manual tamper control with benign `false` (clear) payload
  const tamperStream = scoped.find((stream) => {
    const inputLower = stream.inputName.toLowerCase();
    return inputLower === "manualtamper" ||
      stream.controlledDefinitions.some((def) => /\/rad\/tamperstatus\b|\/tamper\b/i.test(def));
  });
  if (tamperStream) {
    return {
      controlStreamId: tamperStream.id,
      inputName: tamperStream.inputName || "manualTamper",
      systemUid: tamperStream.systemUid ?? laneSystem.uid,
      payload: {parameters: false},
      probeDescription: "manualTamper(false)",
    };
  }

  return null;
}

/**
 * Builds an exact ConSys SWE JSON payload for `AdjudicationControl`.
 */
export function buildAdjudicationCommandPayload(params: {
  occupancyObsId: string;
  adjudicationCode: number;
  feedback: string;
  vehicleId: string;
  secondaryInspectionStatus?: string;
}): AdjudicationCommandPayload {
  return {
    parameters: {
      feedback: params.feedback,
      adjudicationCode: params.adjudicationCode,
      isotopesCount: 0,
      isotopes: [],
      secondaryInspectionStatus: params.secondaryInspectionStatus ?? "NONE",
      filePathCount: 0,
      filePaths: [],
      occupancyObsId: params.occupancyObsId,
      vehicleId: params.vehicleId,
    },
  };
}

/**
 * Builds a bounded list of disposable reserved-lane observation IDs for the
 * concurrent ConSys write-vs-read burst without touching any historical rows.
 */
export function buildBurstTargetObsIds(
  disposableObsIds: readonly (string | undefined)[],
  targetCount = CONSYS_BURST_COMMAND_COUNT,
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of disposableObsIds) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  if (unique.length === 0 || targetCount <= 0) return [];
  const out: string[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    out.push(unique[i % unique.length]!);
  }
  return out;
}

/**
 * Parses a ConSys `POST /controlstreams/<id>/commands` HTTP response into a
 * normalized observation suitable for offline-adjudication and fast-reject oracles.
 */
export function parseCommandSubmissionResult(
  httpStatus: number,
  bodyText: string,
  latencyMs: number,
  transportError?: string,
): CommandSubmissionObservation {
  const trimmed = bodyText.trim();
  const bodyExcerpt = trimmed.replace(/\s+/g, " ").slice(0, 240);
  let statusCode = "";
  let commandId = "";
  let message = "";

  if (trimmed.length > 0) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const obj = Array.isArray(parsed)
        ? (parsed[0] && typeof parsed[0] === "object" ? (parsed[0] as Record<string, unknown>) : undefined)
        : (parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined);
      if (obj) {
        statusCode = String(obj.statusCode ?? "").trim().toUpperCase();
        commandId = String(obj["command@id"] ?? obj.commandId ?? obj.id ?? "").trim();
        message = String(obj.message ?? obj.detail ?? obj.error ?? "").trim();
      }
    } catch {
      message = bodyExcerpt;
    }
  }

  return {
    httpStatus,
    latencyMs,
    statusCode,
    commandId,
    message,
    bodyExcerpt,
    ...(transportError ? {transportError} : {}),
  };
}

/**
 * Matches a freshly triggered disposable occupancy observation on `Lane50`'s
 * occupancy datastream by `occupancyCount` and trigger time window.
 */
export function extractLatestLaneOccupancyObsId(
  observationsPayload: unknown,
  expectedOccupancyCount: number,
  initiatedAtEpochMs: number,
  excludeObsIds?: ReadonlySet<string>,
): string | null {
  if (!observationsPayload || typeof observationsPayload !== "object") return null;
  const items = Array.isArray((observationsPayload as {items?: unknown[]}).items)
    ? (observationsPayload as {items: unknown[]}).items
    : [];
  // Allow slight clock skew between test host and OSCAR container (60s)
  const minEpochMs = initiatedAtEpochMs - 60_000;
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as {
      id?: unknown;
      phenomenonTime?: unknown;
      result?: {
        occupancyCount?: unknown;
        gammaAlarm?: unknown;
        neutronAlarm?: unknown;
      };
    };
    const id = String(item.id ?? "").trim();
    if (!id || !isPublicObservationId(id) || excludeObsIds?.has(id)) continue;
    const occCount = Number(item.result?.occupancyCount);
    if (!Number.isFinite(occCount) || occCount !== expectedOccupancyCount) continue;
    const pTimeMs = typeof item.phenomenonTime === "string" ? Date.parse(item.phenomenonTime) : NaN;
    if (Number.isFinite(pTimeMs) && pTimeMs < minEpochMs) continue;
    return id;
  }
  return null;
}

/**
 * Safety guard for SensorHub Admin Vaadin `ConfirmDialog` before clicking `Yes`:
 * enforces that the dialog explicitly confirms `action` (`stop` or `start`) for
 * ONLY the exact single reserved lane (`laneLabel`) and never a multi-select
 * batch (`"<N> modules"`), foreign lane, or destructive action (`remove`).
 */
export function isSafeSingleLaneConfirmDialog(
  dialogText: string,
  laneLabel: string,
  action: SensorHubModuleAction,
): boolean {
  const normalized = dialogText.replace(/\s+/g, " ").trim();
  if (!normalized || !laneLabel.trim()) return false;
  if (/\b\d+\s+modules?\b/i.test(normalized)) return false;
  if (/\b(remove|delete|shutdown)\b/i.test(normalized)) return false;

  const expectedActionRe = action === "stop"
    ? /\bstop\b/i
    : /\bstart\b/i;
  if (!expectedActionRe.test(normalized)) return false;

  const exactLaneRe = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(laneLabel.trim())}(?![A-Za-z0-9])`, "i");
  return exactLaneRe.test(normalized);
}

/**
 * Evaluates a stopped/offline-lane adjudication submission on reserved `Lane50`.
 */
export function assessOfflineLaneAdjudication(
  obs: OfflineLaneAdjudicationObservation,
): OracleAssessment {
  const maxLatencyMs = obs.maxLatencyMs ?? OFFLINE_ADJUDICATION_MAX_MS;
  const failures: string[] = [];

  if (!obs.laneStoppedVerified) {
    failures.push(`${obs.laneLabel} was not verified in Stopped state before offline adjudication`);
  }
  if (!obs.obsId) {
    failures.push("missing disposable occupancyObsId for offline adjudication");
  }
  if (obs.command.transportError) {
    failures.push(`offline adjudication transport error: ${obs.command.transportError}`);
  }
  if (obs.command.httpStatus !== 200) {
    failures.push(`offline adjudication returned HTTP ${obs.command.httpStatus} (expected 200; msg=${obs.command.message || obs.command.bodyExcerpt || "none"})`);
  }
  if (obs.command.statusCode !== "COMPLETED") {
    failures.push(`offline adjudication statusCode=${obs.command.statusCode || "missing"} (expected COMPLETED)`);
  }
  if (!Number.isFinite(obs.command.latencyMs) || obs.command.latencyMs < 0 || obs.command.latencyMs >= maxLatencyMs) {
    failures.push(`offline adjudication latency ${obs.command.latencyMs}ms exceeded <${maxLatencyMs}ms budget`);
  }
  if (obs.occupancyAfter.count < 1 || !obs.occupancyAfter.ids.includes(obs.expectedCodeMarker)) {
    failures.push(
      `occupancy ${obs.obsId} adjudicatedIds not updated (count=${obs.occupancyAfter.count}; ids=${obs.occupancyAfter.ids.join(",") || "none"}; expected ${obs.expectedCodeMarker})`,
    );
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `lane=${obs.laneLabel}(stopped=${obs.laneStoppedVerified}); obsId=${obs.obsId}; ` +
      `HTTP ${obs.command.httpStatus}; statusCode=${obs.command.statusCode || "none"}; ` +
      `latency=${obs.command.latencyMs}ms (<${maxLatencyMs}ms); ` +
      `adjudicatedIds=${obs.occupancyAfter.ids.join(",") || "none"} (count=${obs.occupancyAfter.count})`,
  };
}

/**
 * Evaluates a live adjudication submission immediately after restarting `Lane50`,
 * proving clean handoff from `OfflineAdjudicationManager` back to live
 * `AdjudicationControl` with zero `"A command receiver is already connected"` collision.
 */
export function assessPostRestartLiveAdjudication(
  obs: PostRestartLiveAdjudicationObservation,
): OracleAssessment {
  const maxLatencyMs = obs.maxLatencyMs ?? POST_RESTART_LIVE_ADJUDICATION_MAX_MS;
  const failures: string[] = [];

  if (!obs.laneRestartedVerified) {
    failures.push(`${obs.laneLabel} did not report Started/online after restart`);
  }
  if (!obs.obsId) {
    failures.push("missing post-restart disposable occupancyObsId");
  }
  if (obs.command.transportError) {
    failures.push(`post-restart adjudication transport error: ${obs.command.transportError}`);
  }
  const combinedText = `${obs.command.message} ${obs.command.bodyExcerpt}`;
  if (/command receiver is already connected/i.test(combinedText)) {
    failures.push("post-restart adjudication hit command receiver collision ('A command receiver is already connected')");
  }
  if (obs.command.httpStatus !== 200) {
    failures.push(`post-restart adjudication returned HTTP ${obs.command.httpStatus} (expected 200; msg=${obs.command.message || obs.command.bodyExcerpt || "none"})`);
  }
  if (obs.command.statusCode !== "COMPLETED") {
    failures.push(`post-restart adjudication statusCode=${obs.command.statusCode || "missing"} (expected COMPLETED)`);
  }
  if (!Number.isFinite(obs.command.latencyMs) || obs.command.latencyMs < 0 || obs.command.latencyMs >= maxLatencyMs) {
    failures.push(`post-restart adjudication latency ${obs.command.latencyMs}ms exceeded <${maxLatencyMs}ms budget`);
  }
  if (obs.occupancyAfter.count < 1 || !obs.occupancyAfter.ids.includes(obs.expectedCodeMarker)) {
    failures.push(
      `post-restart occupancy ${obs.obsId} adjudicatedIds not updated (count=${obs.occupancyAfter.count}; ids=${obs.occupancyAfter.ids.join(",") || "none"}; expected ${obs.expectedCodeMarker})`,
    );
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `lane=${obs.laneLabel}(restarted=${obs.laneRestartedVerified}); obsId=${obs.obsId}; ` +
      `HTTP ${obs.command.httpStatus}; statusCode=${obs.command.statusCode || "none"}; ` +
      `latency=${obs.command.latencyMs}ms (<${maxLatencyMs}ms); ` +
      `adjudicatedIds=${obs.occupancyAfter.ids.join(",") || "none"} (count=${obs.occupancyAfter.count})`,
  };
}

/**
 * Combined end-to-end oracle covering stopped-lane offline adjudication AND
 * clean post-restart live handoff on reserved `Lane50`.
 */
export function assessOfflineAdjudicationAndRestart(
  obs: OfflineAdjudicationRestartObservation,
): OracleAssessment {
  const offline = assessOfflineLaneAdjudication({
    laneLabel: obs.laneLabel,
    laneStoppedVerified: obs.laneStoppedVerified,
    obsId: obs.offlineObsId,
    command: obs.offlineCommand,
    occupancyAfter: obs.offlineOccupancyAfter,
    expectedCodeMarker: obs.expectedOfflineCodeMarker,
    ...(obs.maxLatencyMs !== undefined ? {maxLatencyMs: obs.maxLatencyMs} : {}),
  });
  const live = assessPostRestartLiveAdjudication({
    laneLabel: obs.laneLabel,
    laneRestartedVerified: obs.laneRestartedVerified,
    obsId: obs.postRestartObsId,
    command: obs.postRestartCommand,
    occupancyAfter: obs.postRestartOccupancyAfter,
    expectedCodeMarker: obs.expectedPostRestartCodeMarker,
    ...(obs.maxLatencyMs !== undefined ? {maxLatencyMs: obs.maxLatencyMs} : {}),
  });
  const failures = [...offline.failures, ...live.failures];
  return {
    passed: failures.length === 0,
    failures,
    summary: `offline=[${offline.summary}] | restart=[${live.summary}]`,
  };
}

/**
 * Evaluates fast-reject behavior (`ORNL/osh-core#18`) when a benign schema-valid
 * command is submitted to a stopped/disabled non-adjudication control stream.
 *
 * Requires:
 *  - latency strictly `< 5_000 ms` (never hangs 60s!)
 *  - never HTTP `202` (`REQUEST_ACCEPTED_TIMEOUT`)
 *  - never HTTP `400` (guards against false-positive malformed payload rejection)
 *  - never HTTP `200` with `COMPLETED`/`ACCEPTED` while stopped
 *  - explicit fast rejection (`HTTP 500`/`4xx`/`5xx` with rejected/disabled message,
 *    or `HTTP 200` with `statusCode === "REJECTED"`).
 */
export function assessUnhandledControlFastReject(
  obs: UnhandledControlFastRejectObservation,
): OracleAssessment {
  const maxLatencyMs = obs.maxLatencyMs ?? UNHANDLED_CONTROL_FAST_REJECT_MAX_MS;
  const failures: string[] = [];

  if (!obs.laneStoppedVerified) {
    failures.push("target lane was not verified in Stopped state before fast-reject probe");
  }
  if (obs.response.transportError) {
    failures.push(`fast-reject probe transport error: ${obs.response.transportError}`);
  }
  if (!Number.isFinite(obs.response.latencyMs) || obs.response.latencyMs < 0 || obs.response.latencyMs >= maxLatencyMs) {
    failures.push(`fast-reject latency ${obs.response.latencyMs}ms exceeded <${maxLatencyMs}ms budget (hung instead of fast-rejecting)`);
  }
  if (obs.response.httpStatus === 202) {
    failures.push("stopped control stream returned HTTP 202 timeout instead of immediate REJECTED");
  } else if (obs.response.httpStatus === 400) {
    failures.push(`stopped control stream returned HTTP 400 bad payload before reaching command submission (${obs.response.bodyExcerpt || "empty"})`);
  } else if (obs.response.httpStatus === 200) {
    if (obs.response.statusCode !== "REJECTED") {
      failures.push(`stopped control stream returned HTTP 200 with statusCode=${obs.response.statusCode || "none"} (expected fast REJECTED)`);
    }
  } else if (obs.response.httpStatus >= 401 && obs.response.httpStatus < 600) {
    const combined = `${obs.response.message} ${obs.response.bodyExcerpt}`;
    if (!/reject|disabled|not\s+started|offline|unavailable/i.test(combined)) {
      failures.push(`HTTP ${obs.response.httpStatus} body did not report disabled/rejected command (${obs.response.bodyExcerpt || "empty"})`);
    }
  } else {
    failures.push(`unexpected HTTP ${obs.response.httpStatus} from stopped control stream`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `cs=${obs.controlStreamId}(${obs.inputName}); HTTP ${obs.response.httpStatus}; ` +
      `statusCode=${obs.response.statusCode || "none"}; latency=${obs.response.latencyMs}ms (<${maxLatencyMs}ms); ` +
      `msg=${obs.response.message || obs.response.bodyExcerpt || "none"}`,
  };
}

/**
 * Evaluates ConSys `CSApi-WritePool` vs `CSApi-Pool` isolation (`ORNL/osh-core#18`):
 * concurrent adjudication `POST` command bursts on reserved `Lane50` must NEVER
 * starve concurrent Dashboard `GET /observations` or `GET /observations/count`
 * queries (0 HTTP 503s, 0 HTTP 5xxs, every read `< 5_000 ms`).
 */
export function assessConSysReadPoolIsolation(
  obs: ConSysReadPoolIsolationObservation,
): ConSysReadPoolIsolationAssessment {
  const minBurstCommands = obs.minBurstCommands ?? CONSYS_BURST_COMMAND_COUNT;
  const maxReadBudgetMs = obs.maxReadLatencyMs ?? CONSYS_READ_ISOLATION_MAX_MS;
  const maxCmdBudgetMs = obs.maxCommandLatencyMs ?? OFFLINE_ADJUDICATION_MAX_MS;
  const failures: string[] = [];

  if (obs.burstCommands.length < minBurstCommands) {
    failures.push(`only ${obs.burstCommands.length} concurrent adjudication command(s) executed (expected >= ${minBurstCommands})`);
  }

  let burstSucceeded = 0;
  let maxCommandLatencyMs = 0;
  for (const [idx, cmd] of obs.burstCommands.entries()) {
    if (Number.isFinite(cmd.latencyMs) && cmd.latencyMs > maxCommandLatencyMs) {
      maxCommandLatencyMs = cmd.latencyMs;
    }
    const ok = !cmd.transportError &&
      cmd.httpStatus === 200 &&
      cmd.statusCode === "COMPLETED" &&
      Number.isFinite(cmd.latencyMs) &&
      cmd.latencyMs >= 0 &&
      cmd.latencyMs < maxCmdBudgetMs;
    if (ok) {
      burstSucceeded += 1;
    } else {
      failures.push(
        `burst POST #${idx + 1} failed: HTTP ${cmd.httpStatus} statusCode=${cmd.statusCode || "none"} latency=${cmd.latencyMs}ms${cmd.transportError ? ` err=${cmd.transportError}` : ""}`,
      );
    }
  }

  const hasObservationsRead = obs.readProbes.some((p) => p.kind === "observations");
  const hasCountRead = obs.readProbes.some((p) => p.kind === "observations-count");
  if (!hasObservationsRead) {
    failures.push("missing concurrent GET /sensorhub/api/observations Dashboard read probe");
  }
  if (!hasCountRead) {
    failures.push("missing concurrent GET /sensorhub/api/observations/count Dashboard read probe");
  }

  let http503Count = 0;
  let http5xxCount = 0;
  let maxReadLatencyMs = 0;
  for (const [idx, probe] of obs.readProbes.entries()) {
    if (Number.isFinite(probe.latencyMs) && probe.latencyMs > maxReadLatencyMs) {
      maxReadLatencyMs = probe.latencyMs;
    }
    if (probe.httpStatus === 503) http503Count += 1;
    if (probe.httpStatus >= 500 && probe.httpStatus < 600) http5xxCount += 1;
    if (probe.transportError) {
      failures.push(`concurrent ${probe.kind} GET #${idx + 1} transport error: ${probe.transportError}`);
      continue;
    }
    if (probe.httpStatus !== 200) {
      failures.push(`concurrent ${probe.kind} GET #${idx + 1} returned HTTP ${probe.httpStatus} (expected 200)`);
    }
    if (!Number.isFinite(probe.latencyMs) || probe.latencyMs < 0 || probe.latencyMs >= maxReadBudgetMs) {
      failures.push(`concurrent ${probe.kind} GET #${idx + 1} latency ${probe.latencyMs}ms exceeded <${maxReadBudgetMs}ms budget`);
    }
  }

  if (http503Count > 0) {
    failures.push(`observed ${http503Count} HTTP 503 response(s) during concurrent write burst (expected 0)`);
  }

  return {
    passed: failures.length === 0,
    failures,
    burstCount: obs.burstCommands.length,
    burstSucceeded,
    readCount: obs.readProbes.length,
    http503Count,
    http5xxCount,
    maxReadLatencyMs,
    maxCommandLatencyMs,
    summary:
      `burst=${burstSucceeded}/${obs.burstCommands.length} COMPLETED (maxCmd=${maxCommandLatencyMs}ms); ` +
      `reads=${obs.readProbes.length} (503s=${http503Count}, 5xx=${http5xxCount}, maxRead=${maxReadLatencyMs}ms <${maxReadBudgetMs}ms)`,
  };
}

/**
 * Stops or starts a single SensorHub `LaneSystem` module (strictly reserved
 * `Lane50`) via SensorHub Admin's Vaadin 7/8 `Sensors` TreeTable context menu.
 *
 * Does NOT click `Save`, so on-disk `config.json` (`autoStart`) is never mutated.
 * Enforces {@link isSafeSingleLaneConfirmDialog} before confirming `Yes`.
 */
export async function setSensorHubAdminLaneState(
  adminPage: SensorHubAdminPage,
  options: SetSensorHubAdminLaneStateOptions,
): Promise<SensorHubModuleStateResult> {
  const page = adminPage as VaadinAdminPageLike;
  const {laneLabel, action} = options;
  const uiTimeoutMs = options.uiTimeoutMs ?? 20_000;
  const stateTimeoutMs = options.stateTimeoutMs ?? 30_000;
  const wait = options.wait ?? sleep;

  if (options.navigateToAdmin) {
    await options.navigateToAdmin();
  }

  const dismissNotifications = async (): Promise<void> => {
    const notif = page.locator(".v-Notification").first();
    for (let i = 0; i < 3; i += 1) {
      if (!(await notif.isVisible().catch(() => false))) break;
      await notif.click({timeout: 1_500}).catch(() => undefined);
      await wait(150);
    }
  };

  await dismissNotifications();

  const sensorsHeader = page.locator(".v-accordion-item-caption").filter({hasText: /\bSensors\b/i}).first();
  await sensorsHeader.waitFor({state: "visible", timeout: uiTimeoutMs});
  const openAccordion = page.locator(".v-accordion-item-open").filter({hasText: /\bSensors\b/i});
  if ((await openAccordion.count()) === 0) {
    await sensorsHeader.click({timeout: uiTimeoutMs});
    await wait(250);
  }

  const tableBody = page.locator(".v-accordion-item-open .v-table-body").first();
  await tableBody.waitFor({state: "visible", timeout: uiTimeoutMs});
  await tableBody.evaluate((el) => { el.scrollTop = 0; });
  await wait(200);

  const exactLaneRe = new RegExp(`^\\s*${escapeRegExp(laneLabel)}\\s*$`, "i");
  const laneCell = page.locator(".v-accordion-item-open .v-table-cell-wrapper")
    .filter({hasText: exactLaneRe})
    .first();
  const laneHeaderLabel = page.locator(".v-label")
    .filter({hasText: exactLaneRe})
    .first();
  const laneRow = page.locator(".v-accordion-item-open .v-table-body tr")
    .filter({
      has: page.locator(".v-table-cell-wrapper").filter({hasText: exactLaneRe}),
    })
    .first();

  const readState = async (): Promise<string> => {
    const stateCell = laneRow.locator(".v-table-cell-wrapper").nth(1);
    return (await stateCell.innerText().catch(() => "")).trim();
  };

  let selectedLane = false;
  for (let step = 0; step < 36; step += 1) {
    const bodyBox = await tableBody.boundingBox().catch(() => null);
    const cellBox = (await laneCell.count().catch(() => 0)) > 0
      ? await laneCell.boundingBox().catch(() => null)
      : null;
    if (bodyBox && cellBox && cellBox.height > 0 && cellBox.width > 0) {
      const topInside = cellBox.y >= bodyBox.y + 4;
      const bottomInside = cellBox.y + cellBox.height <= bodyBox.y + bodyBox.height - 4;
      if (topInside && bottomInside) {
        const clickX = cellBox.width > 32
          ? cellBox.x + Math.max(24, Math.min(cellBox.width - 8, cellBox.width / 2))
          : cellBox.x + cellBox.width / 2;
        const clickY = cellBox.y + cellBox.height / 2;
        await page.mouse.click(clickX, clickY);
        const opened = await laneHeaderLabel.waitFor({state: "visible", timeout: 2_500})
          .then(() => true, () => false);
        if (opened) {
          selectedLane = true;
          break;
        }
        await wait(200);
        continue;
      }
      const deltaY = !bottomInside
        ? Math.max(80, (cellBox.y + cellBox.height) - (bodyBox.y + bodyBox.height) + 48)
        : Math.min(-80, cellBox.y - bodyBox.y - 48);
      await tableBody.evaluate((el, dy) => {
        el.scrollTop = Math.max(0, el.scrollTop + dy);
      }, deltaY);
      await wait(200);
      continue;
    }
    const reachedBottom = await tableBody.evaluate((el) => {
      const prev = el.scrollTop;
      el.scrollTop = prev + 420;
      return el.scrollTop === prev;
    });
    await wait(200);
    if (reachedBottom && (await laneCell.count().catch(() => 0)) === 0) {
      break;
    }
  }

  if (!selectedLane) {
    throw new Error(`Could not locate and select ${laneLabel} in SensorHub Admin Sensors list`);
  }

  const expectedStateRe = action === "stop" ? /^\s*Stopped\s*$/i : /^\s*Started\s*$/i;
  const previousState = await readState();
  if (expectedStateRe.test(previousState)) {
    return {
      laneLabel,
      action,
      previousState,
      finalState: previousState,
      transitioned: false,
      confirmDialogText: "",
    };
  }

  const menuItemRe = action === "stop" ? /^\s*Stop\s*$/i : /^\s*Start\s*$/i;
  const menuItem = page.locator(".v-contextmenu .gwt-MenuItem").filter({hasText: menuItemRe}).first();

  let menuVisible = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await dismissNotifications();
    const box = await laneCell.boundingBox().catch(() => null);
    if (!box || box.width <= 0 || box.height <= 0) {
      throw new Error(`Unable to determine ${laneLabel} cell bounds for context-menu ${action}`);
    }
    const clickX = box.width > 32
      ? box.x + Math.max(24, Math.min(box.width - 8, box.width / 2))
      : box.x + box.width / 2;
    const clickY = box.y + box.height / 2;
    await page.mouse.click(clickX, clickY, {button: "right"});
    menuVisible = await menuItem.waitFor({state: "visible", timeout: 4_000})
      .then(() => true, () => false);
    if (menuVisible) break;
    await wait(250);
  }

  if (!menuVisible) {
    const latestState = await readState();
    if (expectedStateRe.test(latestState)) {
      return {
        laneLabel,
        action,
        previousState,
        finalState: latestState,
        transitioned: false,
        confirmDialogText: "",
      };
    }
    throw new Error(`SensorHub Admin context menu item "${action}" did not appear for ${laneLabel} (state=${latestState || "unknown"})`);
  }

  await menuItem.click({timeout: 5_000});

  const confirmWindow = page.locator(".v-window")
    .filter({has: page.locator(".v-button").filter({hasText: /^\s*Yes\s*$/i})})
    .first();
  await confirmWindow.waitFor({state: "visible", timeout: 10_000});

  const confirmDialogText = (await confirmWindow.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  if (!isSafeSingleLaneConfirmDialog(confirmDialogText, laneLabel, action)) {
    const noBtn = confirmWindow.locator(".v-button").filter({hasText: /^\s*No\s*$/i}).first();
    if (await noBtn.isVisible().catch(() => false)) {
      await noBtn.click({timeout: 2_000}).catch(() => undefined);
    } else {
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    throw new Error(
      `Aborted SensorHub Admin ${action}: confirmation dialog "${confirmDialogText}" did not strictly match single lane ${laneLabel}`,
    );
  }

  const yesBtn = confirmWindow.locator(".v-button").filter({hasText: /^\s*Yes\s*$/i}).first();
  await yesBtn.click({timeout: 5_000});
  await confirmWindow.waitFor({state: "hidden", timeout: 10_000}).catch(() => undefined);

  const finalState = await poll(
    readState,
    (state) => expectedStateRe.test(state),
    {
      timeoutMs: stateTimeoutMs,
      intervalMs: 250,
      description: `SensorHub Admin ${laneLabel} state to become ${action === "stop" ? "Stopped" : "Started"}`,
    },
  );

  return {
    laneLabel,
    action,
    previousState,
    finalState,
    transitioned: true,
    confirmDialogText,
  };
}

/**
 * Submits a JSON command to `POST /sensorhub/api/controlstreams/<id>/commands`,
 * capturing exact HTTP status, latency, and parsed `statusCode` without throwing
 * on non-2xx or timeout responses.
 */
export async function submitConSysCommand(
  request: ConSysRequestContextLike | APIRequestContext,
  url: string,
  payload: unknown,
  timeoutMs = 25_000,
): Promise<CommandSubmissionObservation> {
  const started = Date.now();
  try {
    const response = await request.post(url, {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      data: payload,
      timeout: timeoutMs,
    });
    try {
      const bodyText = await response.text().catch(() => "");
      const latencyMs = Date.now() - started;
      return parseCommandSubmissionResult(response.status(), bodyText, latencyMs);
    } finally {
      await response.dispose().catch(() => undefined);
    }
  } catch (error) {
    return parseCommandSubmissionResult(0, "", Date.now() - started, describeError(error));
  }
}

/**
 * Executes a concurrent batch of disposable reserved-lane adjudication POSTs
 * while firing overlapping Dashboard `GET /observations` and
 * `GET /observations/count` queries to prove `CSApi-WritePool` vs `CSApi-Pool`
 * read isolation.
 */
export async function runConSysReadPoolIsolationBurst(params: {
  readonly request: ConSysRequestContextLike | APIRequestContext;
  readonly commandUrl: string;
  readonly commandPayloads: readonly AdjudicationCommandPayload[];
  readonly observationsUrl: string;
  readonly observationsCountUrl: string;
  readonly commandTimeoutMs?: number;
  readonly readTimeoutMs?: number;
  readonly staggerMs?: number;
  readonly wait?: (ms: number) => Promise<void>;
}): Promise<{
  readonly burstCommands: CommandSubmissionObservation[];
  readonly readProbes: ConSysReadProbeObservation[];
}> {
  const commandTimeoutMs = params.commandTimeoutMs ?? 20_000;
  const readTimeoutMs = params.readTimeoutMs ?? 15_000;
  const staggerMs = params.staggerMs ?? CONSYS_READ_STAGGER_MS;
  const wait = params.wait ?? sleep;

  const timedRead = async (
    kind: ConSysReadProbeObservation["kind"],
    url: string,
    accept: string,
    delayMs: number,
  ): Promise<ConSysReadProbeObservation> => {
    if (delayMs > 0) await wait(delayMs);
    const started = Date.now();
    try {
      const res = await params.request.get(url, {
        headers: {Accept: accept},
        timeout: readTimeoutMs,
      });
      try {
        const text = await res.text().catch(() => "");
        return {
          kind,
          httpStatus: res.status(),
          latencyMs: Date.now() - started,
          bodyExcerpt: text.replace(/\s+/g, " ").slice(0, 160),
        };
      } finally {
        await res.dispose().catch(() => undefined);
      }
    } catch (error) {
      return {
        kind,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        transportError: describeError(error),
      };
    }
  };

  // Launch all adjudication POST writes simultaneously, and overlap 4 Dashboard GET reads
  // (2 immediate + 2 staggered while writes are in flight).
  const writePromises = params.commandPayloads.map((payload) =>
    submitConSysCommand(params.request, params.commandUrl, payload, commandTimeoutMs),
  );
  const readPromises: Array<Promise<ConSysReadProbeObservation>> = [
    timedRead("observations", params.observationsUrl, "application/om+json, application/json", 0),
    timedRead("observations-count", params.observationsCountUrl, "application/json", 0),
    timedRead("observations", params.observationsUrl, "application/om+json, application/json", staggerMs),
    timedRead("observations-count", params.observationsCountUrl, "application/json", staggerMs),
  ];

  const [burstCommands, readProbes] = await Promise.all([
    Promise.all(writePromises),
    Promise.all(readPromises),
  ]);
  return {burstCommands, readProbes};
}

export interface LaneControlAndOccupancyDiscovery {
  readonly laneSystem: ConSysSystemSummary;
  readonly subsystems: readonly ConSysSystemSummary[];
  readonly adjControlStream: ConSysControlStreamRecord | null;
  readonly safeNonAdjProbe: SafeNonAdjudicationProbe | null;
  readonly laneOccupancyStreamIds: readonly string[];
  readonly dashboardOccupancyStreamIds: readonly string[];
}

async function fetchJsonOrNull(
  request: ConSysRequestContextLike | APIRequestContext,
  url: string,
  accept: string,
  timeoutMs = 20_000,
): Promise<unknown | null> {
  try {
    const res = await request.get(url, {headers: {Accept: accept}, timeout: timeoutMs});
    try {
      if (res.status() < 200 || res.status() >= 300) return null;
      const text = await res.text();
      return text.trim().length > 0 ? (JSON.parse(text) as unknown) : null;
    } finally {
      await res.dispose().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

/**
 * Discovers the reserved lane's system hierarchy, adjudication control stream,
 * optional benign non-adjudication control stream, reserved-lane occupancy
 * datastream(s), and Dashboard occupancy datastreams via ConSys REST.
 */
export async function discoverLaneControlStreamsAndOccupancy(params: {
  readonly request: ConSysRequestContextLike | APIRequestContext;
  readonly viewerUrl: (path: string) => string;
  readonly laneLabel: string;
  readonly laneConfigLanes?: ReadonlyArray<{name: string; uniqueId: string}>;
}): Promise<LaneControlAndOccupancyDiscovery | null> {
  const {request, viewerUrl, laneLabel, laneConfigLanes} = params;
  const allSystemItems: unknown[] = [];
  const seenSysPaths = new Set<string>();
  let nextSysPath: string | null = "/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500";
  for (let pageIdx = 0; pageIdx < 5 && nextSysPath; pageIdx += 1) {
    if (seenSysPaths.has(nextSysPath)) break;
    seenSysPaths.add(nextSysPath);
    const sysJson = await fetchJsonOrNull(
      request,
      viewerUrl(nextSysPath),
      "application/geo+json, application/json",
    ) as {items?: unknown[]; links?: Array<{rel?: unknown; href?: unknown}>} | null;
    if (!sysJson) break;
    if (Array.isArray(sysJson.items)) allSystemItems.push(...sysJson.items);
    const nextLink = Array.isArray(sysJson.links)
      ? sysJson.links.find((l) => l?.rel === "next" && typeof l.href === "string")
      : undefined;
    if (typeof nextLink?.href === "string" && nextLink.href.length > 0) {
      try {
        const parsedNext = new URL(nextLink.href, viewerUrl("/"));
        nextSysPath = parsedNext.pathname.startsWith("/sensorhub/api/")
          ? `${parsedNext.pathname}${parsedNext.search}`
          : null;
      } catch {
        nextSysPath = null;
      }
    } else {
      nextSysPath = null;
    }
  }
  const hierarchy = extractLaneSystemHierarchy({items: allSystemItems}, laneLabel);
  if (!hierarchy) return null;

  let subsystems = [...hierarchy.subsystems];
  if (subsystems.length === 0) {
    const subJson = await fetchJsonOrNull(
      request,
      viewerUrl(`/sensorhub/api/systems/${encodeURIComponent(hierarchy.laneSystem.id)}/subsystems?limit=100`),
      "application/geo+json, application/json",
    );
    const directSubs = extractDirectSubsystems(subJson, hierarchy.laneSystem);
    if (directSubs.length > 0) {
      subsystems = directSubs;
    }
  }

  const allStreams: ConSysControlStreamRecord[] = [];
  const seenStreamIds = new Set<string>();
  const appendStreams = (payload: unknown, sys: Pick<ConSysSystemSummary, "id" | "uid">): void => {
    for (const cs of parseControlStreamItems(payload, sys)) {
      if (seenStreamIds.has(cs.id)) continue;
      seenStreamIds.add(cs.id);
      allStreams.push(cs);
    }
  };

  const laneCsJson = await fetchJsonOrNull(
    request,
    viewerUrl(`/sensorhub/api/systems/${encodeURIComponent(hierarchy.laneSystem.id)}/controlstreams?limit=100&f=json`),
    "application/json",
  );
  appendStreams(laneCsJson, hierarchy.laneSystem);

  for (const sub of subsystems) {
    const subCsJson = await fetchJsonOrNull(
      request,
      viewerUrl(`/sensorhub/api/systems/${encodeURIComponent(sub.id)}/controlstreams?limit=100&f=json`),
      "application/json",
    );
    appendStreams(subCsJson, sub);
  }

  const adjControlStream = selectLaneAdjudicationControlStream(allStreams, hierarchy.laneSystem);
  const safeNonAdjProbe = selectSafeNonAdjudicationProbe(allStreams, hierarchy.laneSystem, subsystems);

  const allDatastreams: OccupancyDatastreamItem[] = [];
  const seenDsPaths = new Set<string>();
  let nextDsPath: string | null = "/sensorhub/api/datastreams?limit=1000";
  for (let pageIdx = 0; pageIdx < 10 && nextDsPath; pageIdx += 1) {
    if (seenDsPaths.has(nextDsPath)) break;
    seenDsPaths.add(nextDsPath);
    const dsJson = await fetchJsonOrNull(request, viewerUrl(nextDsPath), "application/json") as {
      items?: OccupancyDatastreamItem[];
      links?: Array<{rel?: unknown; href?: unknown}>;
    } | null;
    if (!dsJson) break;
    allDatastreams.push(...(dsJson.items ?? []));
    const nextLink = Array.isArray(dsJson.links)
      ? dsJson.links.find((l) => l?.rel === "next" && typeof l.href === "string")
      : undefined;
    if (typeof nextLink?.href === "string" && nextLink.href.length > 0) {
      try {
        const parsedNext = new URL(nextLink.href, viewerUrl("/"));
        nextDsPath = parsedNext.pathname.startsWith("/sensorhub/api/")
          ? `${parsedNext.pathname}${parsedNext.search}`
          : null;
      } catch {
        nextDsPath = null;
      }
    } else {
      nextDsPath = null;
    }
  }

  const laneOccupancyStreamIds = selectCandidateOccupancyDatastreamIds(allDatastreams, {
    expectedOnlineLanes: [laneLabel],
    ...(laneConfigLanes ? {laneConfigLanes} : {}),
  });
  const dashboardOccupancyStreamIds = selectCandidateOccupancyDatastreamIds(allDatastreams, {
    expectedOnlineLanes: [],
    ...(laneConfigLanes ? {laneConfigLanes} : {}),
  });

  return {
    laneSystem: hierarchy.laneSystem,
    subsystems,
    adjControlStream,
    safeNonAdjProbe,
    laneOccupancyStreamIds,
    dashboardOccupancyStreamIds: dashboardOccupancyStreamIds.length > 0
      ? dashboardOccupancyStreamIds
      : laneOccupancyStreamIds,
  };
}

/**
 * Resolves the exact newly-created occupancy observation UUID on the reserved
 * lane's occupancy datastream(s) without slow full-page UI roundtrips.
 */
export async function resolveDisposableLaneObsId(params: {
  readonly request: ConSysRequestContextLike | APIRequestContext;
  readonly viewerUrl: (path: string) => string;
  readonly laneOccupancyStreamIds: readonly string[];
  readonly expectedOccupancyCount: number;
  readonly initiatedAtEpochMs: number;
  readonly excludeObsIds?: ReadonlySet<string>;
  readonly timeoutMs?: number;
}): Promise<string | null> {
  if (params.laneOccupancyStreamIds.length === 0) return null;
  const queryParams = new URLSearchParams({
    dataStream: params.laneOccupancyStreamIds.join(","),
    order: "desc",
    limit: "10",
  });
  const url = params.viewerUrl(`/sensorhub/api/observations?${queryParams}`);
  return poll(
    async () => {
      const json = await fetchJsonOrNull(params.request, url, "application/om+json, application/json", 10_000);
      return extractLatestLaneOccupancyObsId(
        json,
        params.expectedOccupancyCount,
        params.initiatedAtEpochMs,
        params.excludeObsIds,
      );
    },
    (id): id is string => typeof id === "string" && id.length > 0,
    {
      timeoutMs: params.timeoutMs ?? 20_000,
      intervalMs: 400,
      description: `disposable reserved-lane occupancy #${params.expectedOccupancyCount} obsId`,
    },
  ).catch(() => null);
}

export interface OfflineLaneCheckMeta {
  readonly scenario: string;
  readonly category: string;
  readonly action: string;
  readonly target: string;
  readonly expected: string;
}

export interface OfflineLaneAdjudicationHost {
  readonly laneLabel: string;
  readonly runId: string;
  readonly uiTimeoutMs: number;
  readonly eventTimeoutMs: number;
  readonly request: ConSysRequestContextLike | APIRequestContext;
  readonly viewerUrl: (path: string) => string;
  readonly laneConfigLanes?: ReadonlyArray<{name: string; uniqueId: string}>;
  readonly initialDisposableObsIds: readonly (string | undefined)[];
  readonly getAdditionalDisposableObsIds: () => readonly string[];
  readonly resolvedAlarmEventIds: Set<string>;
  readonly openAdminPage: () => Promise<SensorHubAdminPage & {close(): Promise<void>}>;
  readonly navigateAdminPage: (adminPage: SensorHubAdminPage) => Promise<void>;
  readonly getPreStopClientCount: () => Promise<number>;
  readonly triggerDisposableNeutronAlarm: (
    label: string,
    laneOccupancyStreamIds: readonly string[],
  ) => Promise<{occupancyCount: number; obsId: string}>;
  readonly readObservationAdjudicatedIds: (obsId: string) => Promise<OccupancyAdjudicationState>;
  readonly waitForLaneOnlineAfterRestart: (preStopClients: number) => Promise<boolean>;
  readonly check: (
    meta: OfflineLaneCheckMeta,
    fn: () => Promise<{passed: boolean; observed: string; evidence?: string}>,
  ) => Promise<unknown>;
  readonly skip: (meta: OfflineLaneCheckMeta, reason: string) => void;
  readonly recordFailureOutcome: (meta: OfflineLaneCheckMeta, observed: string) => void;
  readonly reportError: (scenario: string, source: string, error: unknown) => void;
  readonly setLaneState?: (
    page: SensorHubAdminPage,
    options: SetSensorHubAdminLaneStateOptions,
  ) => Promise<SensorHubModuleStateResult>;
  readonly wait?: (ms: number) => Promise<void>;
}

/**
 * End-to-end v4.3.0+ regression orchestration covering:
 *  1a. Stopped/offline-lane adjudication via `OfflineAdjudicationManager` (<10s, HTTP 200 COMPLETED)
 *  3.  Fast-reject (<5s) on a benign non-adjudication control stream while the reserved lane is stopped
 *  1b. Guaranteed `finally` restart of the reserved lane + live adjudication handoff (<10s, zero receiver collision)
 *  2.  Concurrent disposable bulk-command burst + overlapping Dashboard `GET /observations` and `/observations/count`
 *      read-pool isolation (0 HTTP 503s, <5s latency).
 *
 * Strictly mutates ONLY freshly triggered disposable alarms on the reserved lane (`Lane50`);
 * zero 10-year historical rows are ever mutated.
 */
export async function runOfflineLaneAdjudicationAndPoolIsolation(
  host: OfflineLaneAdjudicationHost,
): Promise<void> {
  const wait = host.wait ?? sleep;
  const setLaneState = host.setLaneState ?? setSensorHubAdminLaneState;
  const discovery = await discoverLaneControlStreamsAndOccupancy({
    request: host.request,
    viewerUrl: host.viewerUrl,
    laneLabel: host.laneLabel,
    ...(host.laneConfigLanes ? {laneConfigLanes: host.laneConfigLanes} : {}),
  });
  if (!discovery?.adjControlStream) {
    host.recordFailureOutcome(
      {
        scenario: "adjudication",
        category: "adjudication",
        action: "adjudicate disposable alarm while reserved lane is stopped",
        target: host.laneLabel,
        expected: "reserved lane adjudication control stream discovered for offline adjudication and pool-isolation checks",
      },
      discovery
        ? `lane system ${discovery.laneSystem.uid} has no adjudicationControl control stream`
        : `reserved lane ${host.laneLabel} not found in /sensorhub/api/systems`,
    );
    return;
  }

  const adjCommandUrl = host.viewerUrl(
    `/sensorhub/api/controlstreams/${encodeURIComponent(discovery.adjControlStream.id)}/commands`,
  );
  const runSuffix = host.runId.slice(-10);

  // 1. Trigger and finalize 1 fresh disposable Neutron alarm strictly on reserved Lane50 BEFORE stopping it
  const offlineAlarm = await host.triggerDisposableNeutronAlarm(
    "offline-lane-adjudication",
    discovery.laneOccupancyStreamIds,
  );
  const preStopClients = Math.max(1, await host.getPreStopClientCount());

  const adminPage = await host.openAdminPage();
  let laneStopAttempted = false;
  let laneStoppedVerified = false;
  let laneRestartedVerified = false;
  try {
    laneStopAttempted = true;
    const stopRes = await setLaneState(adminPage, {
      laneLabel: host.laneLabel,
      action: "stop",
      uiTimeoutMs: host.uiTimeoutMs,
      navigateToAdmin: () => host.navigateAdminPage(adminPage),
      wait,
    });
    laneStoppedVerified = /^\s*Stopped\s*$/i.test(stopRes.finalState);
    // Allow brief async ModuleEvent propagation for OfflineAdjudicationManager attach / driver detach
    await wait(500);

    await host.check({
      scenario: "adjudication",
      category: "adjudication",
      action: "adjudicate disposable alarm while reserved lane is stopped",
      target: `${host.laneLabel}:${offlineAlarm.obsId}`,
      expected: "POST /sensorhub/api/controlstreams/<adj>/commands returns HTTP 200 COMPLETED in <10s via OfflineAdjudicationManager and updates occupancy adjudicatedIds with code:9",
    }, async () => {
      const payload = buildAdjudicationCommandPayload({
        occupancyObsId: offlineAlarm.obsId,
        adjudicationCode: 9,
        feedback: `Offline lane adjudication regression ${runSuffix}`,
        vehicleId: `REG-OFFLINE-${runSuffix}`,
        secondaryInspectionStatus: "NONE",
      });
      const cmdRes = await submitConSysCommand(host.request, adjCommandUrl, payload, 25_000);
      const occAfter = await poll(
        () => host.readObservationAdjudicatedIds(offlineAlarm.obsId),
        (state) => state.count >= 1 && state.ids.includes("code:9"),
        {timeoutMs: 10_000, intervalMs: 300, description: `offline adjudication code:9 persistence on ${offlineAlarm.obsId}`},
      ).catch(() => host.readObservationAdjudicatedIds(offlineAlarm.obsId));
      const assessment = assessOfflineLaneAdjudication({
        laneLabel: host.laneLabel,
        laneStoppedVerified,
        obsId: offlineAlarm.obsId,
        command: cmdRes,
        occupancyAfter: occAfter,
        expectedCodeMarker: "code:9",
      });
      return {
        passed: assessment.passed,
        observed: assessment.summary + (assessment.failures.length > 0 ? `; failures=${assessment.failures.join(" | ")}` : ""),
      };
    });

    // 3. While reserved Lane50 is still stopped, probe a benign non-adjudication control stream for fast-reject (<5s)
    const fastRejectMeta: OfflineLaneCheckMeta = {
      scenario: "adjudication",
      category: "command-fast-reject",
      action: "fast-reject command on stopped non-adjudication control stream",
      target: discovery.safeNonAdjProbe
        ? `${host.laneLabel}:${discovery.safeNonAdjProbe.inputName}`
        : host.laneLabel,
      expected: "benign probe to stopped non-adjudication control stream fast-rejects in <5s (never hangs 60s or returns HTTP 202)",
    };
    if (!discovery.safeNonAdjProbe) {
      host.skip(
        fastRejectMeta,
        `no benign non-adjudication control stream (ffmpegHlsControl/manualTamper) registered on ${host.laneLabel}`,
      );
    } else {
      const probe = discovery.safeNonAdjProbe;
      await host.check(fastRejectMeta, async () => {
        const probeUrl = host.viewerUrl(
          `/sensorhub/api/controlstreams/${encodeURIComponent(probe.controlStreamId)}/commands`,
        );
        const probeRes = await submitConSysCommand(host.request, probeUrl, probe.payload, 15_000);
        const assessment = assessUnhandledControlFastReject({
          controlStreamId: probe.controlStreamId,
          inputName: probe.inputName,
          laneStoppedVerified,
          response: probeRes,
        });
        return {
          passed: assessment.passed,
          observed: `probe=${probe.probeDescription}; ${assessment.summary}` +
            (assessment.failures.length > 0 ? `; failures=${assessment.failures.join(" | ")}` : ""),
        };
      });
    }
  } finally {
    try {
      if (laneStopAttempted) {
        let startRes: SensorHubModuleStateResult;
        try {
          startRes = await setLaneState(adminPage, {
            laneLabel: host.laneLabel,
            action: "start",
            uiTimeoutMs: host.uiTimeoutMs,
            wait,
          });
        } catch {
          startRes = await setLaneState(adminPage, {
            laneLabel: host.laneLabel,
            action: "start",
            uiTimeoutMs: host.uiTimeoutMs,
            navigateToAdmin: () => host.navigateAdminPage(adminPage),
            wait,
          });
        }
        const onlineAfterRestart = await host.waitForLaneOnlineAfterRestart(preStopClients);
        laneRestartedVerified = /^\s*Started\s*$/i.test(startRes.finalState) && onlineAfterRestart;
      }
    } catch (restartErr) {
      host.reportError("adjudication", "reserved-lane-restart", restartErr);
    } finally {
      await adminPage.close().catch(() => undefined);
    }
  }

  // 1b. Verify live adjudication handoff on a new disposable alarm after restarting reserved Lane50
  let postRestartObsId = "";
  await host.check({
    scenario: "adjudication",
    category: "adjudication",
    action: "verify live adjudication handoff after restarting reserved lane",
    target: host.laneLabel,
    expected: "restarted reserved lane returns Online and live POST /controlstreams/<adj>/commands returns HTTP 200 COMPLETED in <10s with zero command-receiver collision and updates adjudicatedIds",
  }, async () => {
    if (!laneRestartedVerified) {
      return {
        passed: false,
        observed: `${host.laneLabel} failed to restart and report Online before post-restart live handoff check`,
      };
    }
    const liveAlarm = await host.triggerDisposableNeutronAlarm(
      "post-restart-live-adjudication",
      discovery.laneOccupancyStreamIds,
    );
    postRestartObsId = liveAlarm.obsId;
    const payload = buildAdjudicationCommandPayload({
      occupancyObsId: liveAlarm.obsId,
      adjudicationCode: 9,
      feedback: `Post-restart live adjudication regression ${runSuffix}`,
      vehicleId: `REG-RESTART-${runSuffix}`,
      secondaryInspectionStatus: "NONE",
    });
    const cmdRes = await submitConSysCommand(host.request, adjCommandUrl, payload, 25_000);
    const occAfter = await poll(
      () => host.readObservationAdjudicatedIds(liveAlarm.obsId),
      (state) => state.count >= 1 && state.ids.includes("code:9"),
      {timeoutMs: 10_000, intervalMs: 300, description: `post-restart code:9 persistence on ${liveAlarm.obsId}`},
    ).catch(() => host.readObservationAdjudicatedIds(liveAlarm.obsId));
    const assessment = assessPostRestartLiveAdjudication({
      laneLabel: host.laneLabel,
      laneRestartedVerified,
      obsId: liveAlarm.obsId,
      command: cmdRes,
      occupancyAfter: occAfter,
      expectedCodeMarker: "code:9",
    });
    return {
      passed: assessment.passed,
      observed: assessment.summary + (assessment.failures.length > 0 ? `; failures=${assessment.failures.join(" | ")}` : ""),
    };
  });

  // 2. Bulk-Command Burst + ConSys Read-Pool Isolation check (strictly disposable Lane50 alarms)
  await host.check({
    scenario: "adjudication",
    category: "consys-pool-isolation",
    action: "verify ConSys read-pool isolation during concurrent bulk adjudication burst",
    target: `${host.laneLabel} (${CONSYS_BURST_COMMAND_COUNT} concurrent POSTs + Dashboard GETs)`,
    expected: "concurrent disposable adjudication POSTs return HTTP 200 COMPLETED while overlapping Dashboard GET /observations and /observations/count return HTTP 200 with 0 HTTP 503s and <5s latency",
  }, async () => {
    const burstObsIds = buildBurstTargetObsIds(
      [
        offlineAlarm.obsId,
        postRestartObsId,
        ...host.initialDisposableObsIds,
        ...host.getAdditionalDisposableObsIds(),
      ],
      CONSYS_BURST_COMMAND_COUNT,
    );
    if (burstObsIds.length < CONSYS_BURST_COMMAND_COUNT || discovery.dashboardOccupancyStreamIds.length === 0) {
      return {
        passed: false,
        observed: `insufficient targets for burst (burstObsIds=${burstObsIds.length}; occupancyStreams=${discovery.dashboardOccupancyStreamIds.length})`,
      };
    }
    const commandPayloads = burstObsIds.map((obsId, idx) =>
      buildAdjudicationCommandPayload({
        occupancyObsId: obsId,
        adjudicationCode: 9,
        feedback: `ConSys pool-isolation burst #${idx + 1} ${runSuffix}`,
        vehicleId: `REG-BURST-${idx + 1}-${runSuffix}`,
        secondaryInspectionStatus: "NONE",
      }),
    );
    const dashboardDataStreamParam = discovery.dashboardOccupancyStreamIds.join(",");
    const dashboardFilter = "(gammaAlarm=true OR neutronAlarm=true) AND adjudicatedIdsCount=0";
    const obsQuery = new URLSearchParams({
      dataStream: dashboardDataStreamParam,
      filter: dashboardFilter,
      order: "desc",
      limit: "15",
    });
    const countQuery = new URLSearchParams({
      dataStream: dashboardDataStreamParam,
      filter: dashboardFilter,
      f: "json",
    });
    const result = await runConSysReadPoolIsolationBurst({
      request: host.request,
      commandUrl: adjCommandUrl,
      commandPayloads,
      observationsUrl: host.viewerUrl(`/sensorhub/api/observations?${obsQuery}`),
      observationsCountUrl: host.viewerUrl(`/sensorhub/api/observations/count?${countQuery}`),
      wait,
    });
    const assessment = assessConSysReadPoolIsolation(result);
    return {
      passed: assessment.passed,
      observed: assessment.summary + (assessment.failures.length > 0 ? `; failures=${assessment.failures.join(" | ")}` : ""),
    };
  });
}
