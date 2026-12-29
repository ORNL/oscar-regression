import {isReleaseAtLeast} from "./storage-oracles.js";

/**
 * Pure oracles and helpers for ORNL/oscar#187 (v4.3.0):
 *   - Part A: Built-In Shared Sandbox 2-Browser Presence Awareness
 *   - Part B: Opt-In Multi-Tenant OSCAR Academy Isolation, Capacity, Reset & Zero-Residue Teardown
 */

export const MAX_PRESENCE_PARTICIPANTS = 8;

export const ACADEMY_SPLASH_PHASES = [
  "queued",
  "creating_network",
  "starting_postgres",
  "starting_oscar",
  "ready",
] as const;

export type AcademySplashPhase = typeof ACADEMY_SPLASH_PHASES[number];

/** Persistent Academy control-plane containers that remain running while Academy is active. */
export const ACADEMY_INFRA_CONTAINERS: ReadonlySet<string> = new Set([
  "oscar-academy-proxy",
  "oscar-academy-tunnel",
]);

/** Localized capacity-reached headings emitted by oscar-academy-proxy (en, es, fr, el). */
export const ACADEMY_CAPACITY_NOTICE_PATTERNS: readonly RegExp[] = [
  /academy capacity reached/i,
  /all training sandbox slots are currently in use/i,
  /capacidad m[aá]xima de academy alcanzada/i,
  /capacit[eé] maximale d['’]academy atteinte/i,
  /εξαντλήθηκε η χωρητικότητα του academy/i,
  /capacity_full/i,
];

/** Localized ended-session headings emitted by oscar-academy-proxy (en, es, fr, el). */
export const ACADEMY_ENDED_NOTICE_PATTERNS: readonly RegExp[] = [
  /session ended and practice data wiped/i,
  /sesi[oó]n finalizada y datos de pr[aá]ctica eliminados/i,
  /session termin[eé]e et donn[eé]es de pratique effac[eé]es/i,
  /η συνεδρία έληξε και τα δεδομένα εξάσκησης διαγράφηκαν/i,
];

export interface SandboxPresenceParticipant {
  username: string;
  browserCount: number;
  activeTrack?: string | null;
}

export interface SandboxPresenceSnapshot {
  sessionMode?: string;
  activeBrowsers?: number;
  activeUsers?: number;
  participants?: SandboxPresenceParticipant[];
  truncatedParticipants?: number;
  ttlSeconds?: number;
}

export interface SandboxVerificationSummary {
  configuredLaneCount?: number;
  onlineLaneCount?: number;
  totalOccupancies?: number;
  gammaAlarmCount?: number;
  neutronAlarmCount?: number;
  emlCode9999Count?: number;
  upsDrillTriggered?: boolean;
  practiceUserOrTokenCount?: number;
  [key: string]: unknown;
}

export interface SandboxActiveStatusPayload {
  sandboxMode?: boolean;
  academyMode?: boolean;
  sessionMode?: string;
  academyOwner?: string | null;
  idleTtlMinutes?: number | null;
  academyControlBase?: string | null;
  activeTrack?: string;
  stagingInProgress?: boolean;
  busyOccupancy?: boolean;
  archiveEnabled?: boolean;
  canExtend?: boolean;
  presence?: SandboxPresenceSnapshot | null;
  verification?: SandboxVerificationSummary;
}

export interface AcademyPublicStatusPayload {
  academyMode?: boolean;
  authMode?: string;
  status?: string;
  phase?: string;
  username?: string;
  activeSessions?: number;
  maxSessions?: number;
  configuredMaxSessions?: number;
  effectiveMaxSessions?: number;
  limitingFactor?: string;
  queuePosition?: number;
  waitingCount?: number;
  draining?: boolean;
  drainReason?: string;
  drainDeadlineEpoch?: number;
  idleTtlSeconds?: number;
  maxTtlSeconds?: number;
  retryAfterSeconds?: number;
  error?: string;
}

export interface AcademyDockerResidueInventory {
  containers: string[];
  volumes: string[];
  networks: string[];
}

export interface OracleAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export interface NormalizedParticipantsResult {
  participants: Array<{username: string; browserCount: number; activeTrack: string | null}>;
  totalBrowsers: number;
  distinctUsers: number;
  duplicateUsernames: string[];
  invalidEntries: string[];
}

/** Fixed read-only Docker inspection script for verifying 0 residual trainee resources. */
export const ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT = [
  "printf '%s\\n' '---CONTAINERS---'",
  "docker ps -a --format '{{.Names}}'",
  "printf '%s\\n' '---VOLUMES---'",
  "docker volume ls --format '{{.Name}}'",
  "printf '%s\\n' '---NETWORKS---'",
  "docker network ls --format '{{.Name}}'",
].join("; ");

export function isV430Release(release: string): boolean {
  return isReleaseAtLeast(release, 4, 3, 0);
}

/**
 * Feature-detects v4.3.0+ built-in sandbox presence support from `GET /sensorhub/oscar/sandbox/active`
 * so `v4.2.0` deployments without `presence` never fail or break.
 */
export function hasSandboxPresenceFeature(
  payload: SandboxActiveStatusPayload | null | undefined,
): boolean {
  return Boolean(
    payload &&
    payload.sandboxMode === true &&
    payload.presence !== undefined &&
    payload.presence !== null &&
    typeof payload.presence === "object",
  );
}

/** Strictly validates a same-origin relative Academy control path (rejects cross-origin or protocol-relative URLs). */
export function isSameOriginAcademyPath(path: string | null | undefined): boolean {
  if (typeof path !== "string") return false;
  const trimmed = path.trim();
  if (!trimmed.startsWith("/_academy/")) return false;
  if (trimmed.startsWith("//") || trimmed.includes("://") || /[\s\0\r\n\\]/.test(trimmed)) {
    return false;
  }
  return true;
}

/**
 * Normalizes and checks participant deduplication on a `SandboxPresenceSnapshot.participants` array.
 * Aggregates duplicate usernames deterministically while surfacing any duplicate or malformed entries
 * so the caller's oracle can fail closed on duplicate-participant bugs.
 */
export function normalizeAndDeduplicateParticipants(
  rawParticipants: readonly SandboxPresenceParticipant[] | null | undefined,
): NormalizedParticipantsResult {
  const byUser = new Map<string, {username: string; browserCount: number; activeTrack: string | null}>();
  const duplicateUsernames: string[] = [];
  const invalidEntries: string[] = [];

  for (const [index, entry] of (rawParticipants ?? []).entries()) {
    if (!entry || typeof entry !== "object") {
      invalidEntries.push(`entry[${index}] is not an object`);
      continue;
    }
    const username = typeof entry.username === "string" ? entry.username.trim() : "";
    const browserCount = typeof entry.browserCount === "number" ? entry.browserCount : NaN;
    const activeTrack = typeof entry.activeTrack === "string" && entry.activeTrack.trim()
      ? entry.activeTrack.trim().toLowerCase()
      : null;
    if (!username) {
      invalidEntries.push(`entry[${index}] missing username`);
      continue;
    }
    if (!Number.isInteger(browserCount) || browserCount < 1) {
      invalidEntries.push(`entry[${index}](${username}) invalid browserCount=${String(entry.browserCount)}`);
      continue;
    }
    const existing = byUser.get(username);
    if (existing) {
      if (!duplicateUsernames.includes(username)) {
        duplicateUsernames.push(username);
      }
      existing.browserCount += browserCount;
      if (!existing.activeTrack && activeTrack) {
        existing.activeTrack = activeTrack;
      }
    } else {
      byUser.set(username, {username, browserCount, activeTrack});
    }
  }

  const participants = [...byUser.values()].sort((a, b) => {
    const ci = a.username.toLowerCase().localeCompare(b.username.toLowerCase());
    return ci !== 0 ? ci : a.username.localeCompare(b.username);
  });
  const totalBrowsers = participants.reduce((sum, p) => sum + p.browserCount, 0);

  return {
    participants,
    totalBrowsers,
    distinctUsers: participants.length,
    duplicateUsernames,
    invalidEntries,
  };
}

export function assessSharedSandboxPresenceSnapshot(
  payload: SandboxActiveStatusPayload | null | undefined,
  options: {
    expectedMinBrowsers: number;
    expectedUsername?: string;
    forbiddenUsernames?: readonly string[];
    expectSessionMode?: "shared" | "dedicated";
  },
): OracleAssessment {
  const failures: string[] = [];
  const expectedMode = options.expectSessionMode ?? "shared";

  if (!payload || payload.sandboxMode !== true) {
    failures.push(`expected sandboxMode=true, observed=${String(payload?.sandboxMode)}`);
  }
  if (payload?.sessionMode !== undefined && payload.sessionMode !== expectedMode) {
    failures.push(`expected top-level sessionMode=${expectedMode}, observed=${String(payload.sessionMode)}`);
  }
  const presence = payload?.presence;
  if (!presence || typeof presence !== "object") {
    failures.push("presence snapshot missing from /sensorhub/oscar/sandbox/active");
    return {
      passed: false,
      failures,
      summary: failures.join("; "),
    };
  }

  if (presence.sessionMode !== expectedMode) {
    failures.push(`expected presence.sessionMode=${expectedMode}, observed=${String(presence.sessionMode)}`);
  }
  const activeBrowsers = typeof presence.activeBrowsers === "number" ? presence.activeBrowsers : -1;
  const activeUsers = typeof presence.activeUsers === "number" ? presence.activeUsers : -1;
  const ttlSeconds = typeof presence.ttlSeconds === "number" ? presence.ttlSeconds : -1;
  const truncated = typeof presence.truncatedParticipants === "number" ? presence.truncatedParticipants : 0;

  if (!Number.isInteger(activeBrowsers) || activeBrowsers < options.expectedMinBrowsers) {
    failures.push(`expected activeBrowsers>=${options.expectedMinBrowsers}, observed=${String(presence.activeBrowsers)}`);
  }
  if (!Number.isInteger(activeUsers) || activeUsers < 1 || (activeBrowsers >= 1 && activeUsers > activeBrowsers)) {
    failures.push(`invalid activeUsers=${String(presence.activeUsers)} for activeBrowsers=${String(presence.activeBrowsers)}`);
  }
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1) {
    failures.push(`expected ttlSeconds>=1, observed=${String(presence.ttlSeconds)}`);
  }

  const rawParticipants = Array.isArray(presence.participants) ? presence.participants : [];
  if (!Array.isArray(presence.participants)) {
    failures.push("presence.participants must be an array");
  }
  if (rawParticipants.length > MAX_PRESENCE_PARTICIPANTS) {
    failures.push(`presence.participants length ${rawParticipants.length} exceeds cap ${MAX_PRESENCE_PARTICIPANTS}`);
  }

  const norm = normalizeAndDeduplicateParticipants(rawParticipants);
  if (norm.duplicateUsernames.length > 0) {
    failures.push(`duplicate participants reported: ${norm.duplicateUsernames.join(", ")}`);
  }
  if (norm.invalidEntries.length > 0) {
    failures.push(`invalid participant entries: ${norm.invalidEntries.join(", ")}`);
  }

  const expectedTruncated = Math.max(0, activeUsers - MAX_PRESENCE_PARTICIPANTS);
  if (activeUsers >= 0 && truncated !== expectedTruncated) {
    failures.push(`expected truncatedParticipants=${expectedTruncated}, observed=${truncated}`);
  }
  if (truncated === 0 && activeUsers >= 0) {
    if (norm.distinctUsers !== activeUsers) {
      failures.push(`participants distinctUsers=${norm.distinctUsers} != activeUsers=${activeUsers}`);
    }
    if (activeBrowsers >= 0 && norm.totalBrowsers !== activeBrowsers) {
      failures.push(`participants summed browserCount=${norm.totalBrowsers} != activeBrowsers=${activeBrowsers}`);
    }
  }

  if (options.expectedUsername && truncated === 0) {
    const wanted = options.expectedUsername.trim().toLowerCase();
    const found = norm.participants.some((p) => p.username.toLowerCase() === wanted);
    if (!found) {
      failures.push(`expected server-derived participant '${options.expectedUsername}' not found in [${norm.participants.map((p) => p.username).join(", ")}]`);
    }
  }

  for (const forbidden of options.forbiddenUsernames ?? []) {
    const lower = forbidden.trim().toLowerCase();
    if (lower && norm.participants.some((p) => p.username.toLowerCase() === lower)) {
      failures.push(`forbidden spoofed username '${forbidden}' appeared in presence.participants`);
    }
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `sessionMode=${presence.sessionMode}; activeBrowsers=${activeBrowsers}; activeUsers=${activeUsers}; participants=[${norm.participants.map((p) => `${p.username}:${p.browserCount}`).join(",")}]; ttlSeconds=${ttlSeconds}`
      : failures.join("; "),
  };
}

export function assessPresenceSecurityChecks(obs: {
  missingCsrfStatus: number;
  invalidTabIdStatus: number;
  spoofPostStatus: number;
  spoofSnapshot?: SandboxPresenceSnapshot | null;
  expectedUsername: string;
  spoofedUsername: string;
  operationalActiveStatus: number;
  operationalActiveBody?: Record<string, unknown> | null;
  operationalPresencePostStatus: number;
}): OracleAssessment {
  const failures: string[] = [];

  if (obs.missingCsrfStatus !== 403) {
    failures.push(`POST /presence without CSRF expected 403, got ${obs.missingCsrfStatus}`);
  }
  if (obs.invalidTabIdStatus !== 400) {
    failures.push(`POST /presence with invalid tabId expected 400, got ${obs.invalidTabIdStatus}`);
  }
  if (obs.spoofPostStatus !== 200) {
    failures.push(`POST /presence with valid tabId + spoofed username expected 200, got ${obs.spoofPostStatus}`);
  } else {
    const norm = normalizeAndDeduplicateParticipants(obs.spoofSnapshot?.participants);
    const spoofLower = obs.spoofedUsername.trim().toLowerCase();
    const expectedLower = obs.expectedUsername.trim().toLowerCase();
    if (norm.participants.some((p) => p.username.toLowerCase() === spoofLower)) {
      failures.push(`POST /presence trusted spoofed client username '${obs.spoofedUsername}'`);
    }
    if (expectedLower && !norm.participants.some((p) => p.username.toLowerCase() === expectedLower)) {
      failures.push(`POST /presence did not record server-derived username '${obs.expectedUsername}' (got [${norm.participants.map((p) => p.username).join(", ")}])`);
    }
  }

  if (obs.operationalActiveStatus !== 200) {
    failures.push(`live :443 GET /sandbox/active expected 200, got ${obs.operationalActiveStatus}`);
  }
  if (obs.operationalActiveBody?.sandboxMode !== false) {
    failures.push(`live :443 GET /sandbox/active expected sandboxMode=false, got ${String(obs.operationalActiveBody?.sandboxMode)}`);
  }
  if (obs.operationalActiveBody && "presence" in obs.operationalActiveBody && obs.operationalActiveBody.presence !== undefined) {
    failures.push("live :443 GET /sandbox/active unexpectedly exposed presence payload");
  }
  if (obs.operationalPresencePostStatus !== 403) {
    failures.push(`live :443 POST /sandbox/presence expected 403, got ${obs.operationalPresencePostStatus}`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `missingCsrf=403; invalidTabId=400; spoofIgnored=true(serverUser=${obs.expectedUsername}); opActiveSandboxMode=false; opPresencePost=403`
      : failures.join("; "),
  };
}

export function assessSharedPresenceTeardown(obs: {
  activeBrowsersAfterClose: number;
  badgeHiddenAfterClose: boolean;
  alertHiddenAfterClose?: boolean;
}): OracleAssessment {
  const failures: string[] = [];
  if (obs.activeBrowsersAfterClose !== 1) {
    failures.push(`expected activeBrowsers=1 after closing second context, observed=${obs.activeBrowsersAfterClose}`);
  }
  if (!obs.badgeHiddenAfterClose) {
    failures.push("navbar-sandbox-presence-badge remained visible after activeBrowsers dropped to 1");
  }
  if (obs.alertHiddenAfterClose === false) {
    failures.push("coach-shared-presence-alert remained visible after activeBrowsers dropped to 1");
  }
  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `activeBrowsers=${obs.activeBrowsersAfterClose}; badgeHidden=${obs.badgeHiddenAfterClose}; alertHidden=${obs.alertHiddenAfterClose ?? true}`
      : failures.join("; "),
  };
}

export function assessAcademySplashTransition(obs: {
  observedPhases?: readonly string[];
  landedPathname: string;
  activeStatus: SandboxActiveStatusPayload | null | undefined;
  academyBadgeVisible: boolean;
  sharedPresenceBadgeVisible?: boolean;
  expectedOwner?: string;
}): OracleAssessment {
  const failures: string[] = [];

  const phaseOrder = new Map<string, number>(
    ACADEMY_SPLASH_PHASES.map((phase, idx) => [phase, idx]),
  );
  let lastRank = -1;
  for (const rawPhase of obs.observedPhases ?? []) {
    const phase = rawPhase.trim().toLowerCase();
    if (!phase || phase === "stopped") continue;
    const rank = phaseOrder.get(phase);
    if (rank === undefined) {
      failures.push(`unknown Academy splash phase '${rawPhase}'`);
      continue;
    }
    if (rank < lastRank) {
      failures.push(`Academy splash phase regressed from rank ${lastRank} to '${phase}'`);
    }
    lastRank = rank;
  }

  const landed = obs.landedPathname.trim();
  if (!landed.startsWith("/") || landed.startsWith("/_academy/") || landed.startsWith("/login")) {
    failures.push(`expected browser to auto-land on '/' after splash, observed pathname='${landed}'`);
  }

  const st = obs.activeStatus;
  if (!st || st.sandboxMode !== true) {
    failures.push(`expected sandboxMode=true, observed=${String(st?.sandboxMode)}`);
  }
  if (st?.academyMode !== true) {
    failures.push(`expected academyMode=true, observed=${String(st?.academyMode)}`);
  }
  if (st?.sessionMode !== "dedicated") {
    failures.push(`expected sessionMode='dedicated', observed=${String(st?.sessionMode)}`);
  }
  if (st?.presence?.sessionMode !== undefined && st.presence.sessionMode !== "dedicated") {
    failures.push(`expected presence.sessionMode='dedicated', observed=${String(st.presence.sessionMode)}`);
  }
  if (!isSameOriginAcademyPath(st?.academyControlBase)) {
    failures.push(`invalid or missing academyControlBase=${String(st?.academyControlBase)}`);
  }
  if (optionsOwnerMismatch(obs.expectedOwner, st?.academyOwner)) {
    failures.push(`expected academyOwner='${obs.expectedOwner}', observed='${String(st?.academyOwner)}'`);
  }
  if (!obs.academyBadgeVisible) {
    failures.push("navbar-academy-session-badge was not visible");
  }
  if (obs.sharedPresenceBadgeVisible === true) {
    failures.push("navbar-sandbox-presence-badge must stay hidden in dedicated Academy mode");
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `landed=${landed}; academyMode=true; sessionMode=dedicated; owner=${String(st?.academyOwner ?? "")}; badgeVisible=true; phases=[${(obs.observedPhases ?? []).join("->")}]`
      : failures.join("; "),
  };
}

function optionsOwnerMismatch(expectedOwner: string | undefined, observedOwner: string | null | undefined): boolean {
  if (!expectedOwner) return false;
  const cleanObserved = (observedOwner ?? "").trim().toLowerCase();
  return !cleanObserved || cleanObserved !== expectedOwner.trim().toLowerCase();
}

export function assessAcademyTenantIsolation(obs: {
  userAGammaDelta: number;
  userAOccupancyDelta: number;
  userATrack: string;
  userAEventLogHasAlarm: boolean;
  userBGammaDelta: number;
  userBOccupancyDelta: number;
  userBTrack: string;
  userBLeakedObservationIds?: readonly string[];
  expectedUserATrack?: string;
  expectedUserBTrack?: string;
}): OracleAssessment {
  const failures: string[] = [];
  const expectedA = obs.expectedUserATrack ?? "supervisor";
  const expectedB = obs.expectedUserBTrack ?? "operator";

  if (obs.userATrack !== expectedA) {
    failures.push(`User A expected activeTrack='${expectedA}', observed='${obs.userATrack}'`);
  }
  if (obs.userAGammaDelta < 1) {
    failures.push(`User A expected gammaAlarmCount delta >= 1 after injection, observed=${obs.userAGammaDelta}`);
  }
  if (obs.userAOccupancyDelta < 1) {
    failures.push(`User A expected totalOccupancies delta >= 1 after injection, observed=${obs.userAOccupancyDelta}`);
  }
  if (!obs.userAEventLogHasAlarm) {
    failures.push("User A /event-log did not display the injected Gamma alarm");
  }

  if (obs.userBTrack !== expectedB) {
    failures.push(`User B track leaked/mutated: expected '${expectedB}', observed='${obs.userBTrack}'`);
  }
  if (obs.userBGammaDelta !== 0) {
    failures.push(`User B gammaAlarmCount leaked from User A: expected delta=0, observed=${obs.userBGammaDelta}`);
  }
  if (obs.userBOccupancyDelta !== 0) {
    failures.push(`User B totalOccupancies leaked from User A: expected delta=0, observed=${obs.userBOccupancyDelta}`);
  }
  const leakedIds = obs.userBLeakedObservationIds ?? [];
  if (leakedIds.length > 0) {
    failures.push(`User B observed ${leakedIds.length} observation ID(s) injected by User A: ${leakedIds.slice(0, 5).join(", ")}`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `userA(track=${obs.userATrack},gammaDelta=${obs.userAGammaDelta},eventLogAlarm=true); userB(track=${obs.userBTrack},gammaDelta=0,occDelta=0,leakedIds=0)`
      : failures.join("; "),
  };
}

export function assessAcademyCapacityRejection(obs: {
  httpStatus: number;
  retryAfterHeader?: string | null;
  statusPayload?: AcademyPublicStatusPayload | null;
  pageText?: string;
  expectedMaxSessions: number;
  existingUsersHealthy: boolean;
}): OracleAssessment {
  const failures: string[] = [];

  if (obs.httpStatus !== 503) {
    failures.push(`expected HTTP 503 when Academy capacity is full, observed=${obs.httpStatus}`);
  }
  const hasCapacityNotice =
    obs.statusPayload?.status === "capacity_full" ||
    ACADEMY_CAPACITY_NOTICE_PATTERNS.some((pattern) => pattern.test(obs.pageText ?? ""));
  if (!hasCapacityNotice) {
    failures.push("missing capacity_full status or localized capacity notice for User C");
  }
  if (obs.statusPayload) {
    if (obs.statusPayload.status !== "capacity_full") {
      failures.push(`expected /_academy/api/status status='capacity_full', observed='${String(obs.statusPayload.status)}'`);
    }
    const targetCap =
      typeof obs.statusPayload.effectiveMaxSessions === "number" && obs.statusPayload.effectiveMaxSessions > 0
        ? Math.min(obs.expectedMaxSessions, obs.statusPayload.effectiveMaxSessions)
        : obs.expectedMaxSessions;
    if (
      typeof obs.statusPayload.maxSessions === "number" &&
      obs.statusPayload.maxSessions !== targetCap
    ) {
      failures.push(`expected maxSessions=${targetCap}, observed=${obs.statusPayload.maxSessions}`);
    }
    if (
      typeof obs.statusPayload.activeSessions === "number" &&
      obs.statusPayload.activeSessions < targetCap
    ) {
      failures.push(`expected activeSessions>=${targetCap} when capacity_full, observed=${obs.statusPayload.activeSessions}`);
    }
  }
  if (obs.retryAfterHeader !== undefined && obs.retryAfterHeader !== null) {
    const trimmed = obs.retryAfterHeader.trim();
    if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) {
      failures.push(`invalid Retry-After header='${obs.retryAfterHeader}'`);
    }
  }
  if (!obs.existingUsersHealthy) {
    failures.push("existing active sessions (Users A and B) degraded while rejecting User C");
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `httpStatus=${obs.httpStatus}; status=${obs.statusPayload?.status ?? "capacity_notice"}; slots=${obs.statusPayload?.activeSessions ?? "?"}/${obs.statusPayload?.maxSessions ?? obs.expectedMaxSessions}; existingUsersHealthy=true`
      : failures.join("; "),
  };
}

export function assessAcademyResetRecovery(obs: {
  sawStartingSplashOrRedirect: boolean;
  sawLoginPromptAfterReset: boolean;
  recoveredPathname: string;
  activeStatusAfterReset: SandboxActiveStatusPayload | null | undefined;
  preResetObservationIdsRemaining: number;
  userBStillHealthy: boolean;
  expectedResetTrack?: string;
}): OracleAssessment {
  const failures: string[] = [];
  const expectedTrack = obs.expectedResetTrack ?? "operator";

  if (!obs.sawStartingSplashOrRedirect) {
    failures.push("Reset Session did not transition through /_academy/starting");
  }
  if (obs.sawLoginPromptAfterReset) {
    failures.push("Reset Session triggered an unexpected double-login prompt");
  }
  const landed = obs.recoveredPathname.trim();
  if (!landed.startsWith("/") || landed.startsWith("/_academy/") || landed.startsWith("/login")) {
    failures.push(`expected recovery onto '/', observed pathname='${landed}'`);
  }

  const st = obs.activeStatusAfterReset;
  if (!st || st.sandboxMode !== true || st.academyMode !== true || st.sessionMode !== "dedicated") {
    failures.push(
      `recovered session status invalid: sandboxMode=${String(st?.sandboxMode)}, academyMode=${String(st?.academyMode)}, sessionMode=${String(st?.sessionMode)}`,
    );
  }
  if (st?.activeTrack !== expectedTrack) {
    failures.push(`expected reset session activeTrack='${expectedTrack}', observed='${String(st?.activeTrack)}'`);
  }
  if (obs.preResetObservationIdsRemaining !== 0) {
    failures.push(`${obs.preResetObservationIdsRemaining} pre-reset alarm/occupancy observation ID(s) survived Reset Session`);
  }
  if (!obs.userBStillHealthy) {
    failures.push("User B session was disrupted during User A's Reset Session");
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `sawStarting=true; doubleLogin=false; recovered=${landed}; activeTrack=${String(st?.activeTrack)}; preResetIdsRemaining=0; userBHealthy=true`
      : failures.join("; "),
  };
}

/**
 * Parses output from `ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT` into container, volume, and network name arrays.
 */
export function parseAcademyDockerResidueInventory(stdout: string): AcademyDockerResidueInventory {
  const containers: string[] = [];
  const volumes: string[] = [];
  const networks: string[] = [];
  let section: "containers" | "volumes" | "networks" | null = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === "---CONTAINERS---") {
      section = "containers";
      continue;
    }
    if (line === "---VOLUMES---") {
      section = "volumes";
      continue;
    }
    if (line === "---NETWORKS---") {
      section = "networks";
      continue;
    }
    if (section === "containers") containers.push(line);
    else if (section === "volumes") volumes.push(line);
    else if (section === "networks") networks.push(line);
  }

  return {containers, volumes, networks};
}

/**
 * Verifies zero residual per-trainee OSCAR Academy Docker resources after all trainees end their sessions.
 * Persistent control-plane infra (`oscar-academy-proxy`, `oscar-academy-tunnel`, `oscar_academy_edge_net`)
 * and unrelated operational resources are explicitly permitted; any per-trainee `oscar-academy-*` container,
 * `oscar_academy_*` volume, or `oscar_academy_s_*` network fails closed.
 */
export function assessAcademyZeroResidue(
  inventory: AcademyDockerResidueInventory,
  options?: {
    allowedInfraContainers?: ReadonlySet<string>;
  },
): OracleAssessment {
  const allowedContainers = options?.allowedInfraContainers ?? ACADEMY_INFRA_CONTAINERS;
  const residualContainers = inventory.containers.filter((name) => {
    const lower = name.trim().toLowerCase();
    return lower.startsWith("oscar-academy-") && !allowedContainers.has(lower);
  });
  const residualVolumes = inventory.volumes.filter((name) =>
    name.trim().toLowerCase().startsWith("oscar_academy_"),
  );
  const residualNetworks = inventory.networks.filter((name) =>
    name.trim().toLowerCase().startsWith("oscar_academy_s_"),
  );

  const failures: string[] = [];
  if (residualContainers.length > 0) {
    failures.push(`residual trainee containers (${residualContainers.length}): ${residualContainers.join(", ")}`);
  }
  if (residualVolumes.length > 0) {
    failures.push(`residual trainee volumes (${residualVolumes.length}): ${residualVolumes.join(", ")}`);
  }
  if (residualNetworks.length > 0) {
    failures.push(`residual trainee networks (${residualNetworks.length}): ${residualNetworks.join(", ")}`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? "residualContainers=0; residualVolumes=0; residualNetworks=0"
      : failures.join("; "),
  };
}

// ============================================================================
// v4.3.9 Academy & Training Sandbox UX / Correctness & Ghost-Respawn Oracles
// ============================================================================

export const SANDBOX_PDF_WATERMARK_TEXT = "TRAINING SANDBOX — NON-OPERATIONAL";
export const SANDBOX_PDF_STALE_VERSION_PATTERN = /\bOSCAR\s+4\.0\.0\b/i;
export const LANE_ID_NULL_PATTERN = /Lane\s*ID\s*:\s*null\b|[?&](?:laneId|name|id)=null\b/i;

export const ACADEMY_FOUR_TRACK_SPECS: ReadonlyArray<{
  readonly key: "operator" | "supervisor" | "administrator" | "specialty";
  readonly expectedTitle: string;
  readonly labelPattern: RegExp;
}> = [
  {key: "operator", expectedTitle: "Operator Core", labelPattern: /\boperator\s+core\b/i},
  {key: "supervisor", expectedTitle: "Supervisor Core", labelPattern: /\bsupervisor\s+core\b/i},
  {key: "administrator", expectedTitle: "Admin Core", labelPattern: /\badmin(?:istrator)?\s+core\b/i},
  {key: "specialty", expectedTitle: "Optional Specialty", labelPattern: /\boptional\s+specialty\b|\bspecialty\b/i},
];

export function isV439AcademyRelease(release: string): boolean {
  return isReleaseAtLeast(release, 4, 3, 9);
}

/**
 * Parses a localized or English progress pair such as `"0 / 8"`, `"4/8"`, `"0 of 23"`, or `"8 / 23 labs"`.
 */
export function parseCompletedCountPair(text: string): {completed: number; total: number} | null {
  const match = text.match(/(\d+)\s*(?:\/|\bof\b)\s*(\d+)/i);
  if (!match) return null;
  const completed = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isInteger(completed) || !Number.isInteger(total) || total < 1) {
    return null;
  }
  return {completed, total};
}

export interface FreshSandboxBootProgressObservation {
  trackProgressValue: number;
  trackProgressText: string;
  overallProgressText?: string;
  verifiedOrCompletedChipCount: number;
  activeLabStatusText?: string;
}

/**
 * Verifies a fresh v4.3.9+ Training Sandbox session boots with 0 completed/verified labs
 * (catching regressions where 4/8 or 8/23 labs auto-checked before any student action).
 */
export function assessFreshSandboxBootProgress(
  obs: FreshSandboxBootProgressObservation,
): OracleAssessment {
  const failures: string[] = [];

  if (!Number.isFinite(obs.trackProgressValue) || obs.trackProgressValue !== 0) {
    failures.push(`fresh sandbox <progress> value expected 0, observed=${String(obs.trackProgressValue)}`);
  }

  const trackPair = parseCompletedCountPair(obs.trackProgressText);
  if (!trackPair) {
    failures.push(`unable to parse track completed/total progress from ${JSON.stringify(obs.trackProgressText)}`);
  } else if (trackPair.completed !== 0) {
    failures.push(
      `fresh sandbox track progress prematurely completed ${trackPair.completed}/${trackPair.total} (expected 0/${trackPair.total})`,
    );
  }

  if (obs.overallProgressText !== undefined && obs.overallProgressText.trim().length > 0) {
    const overallPair = parseCompletedCountPair(obs.overallProgressText);
    if (!overallPair) {
      failures.push(`unable to parse overall completed/total progress from ${JSON.stringify(obs.overallProgressText)}`);
    } else if (overallPair.completed !== 0) {
      failures.push(
        `fresh sandbox overall progress prematurely completed ${overallPair.completed}/${overallPair.total} (expected 0/${overallPair.total})`,
      );
    }
  }

  if (!Number.isInteger(obs.verifiedOrCompletedChipCount) || obs.verifiedOrCompletedChipCount !== 0) {
    failures.push(
      `fresh sandbox rendered ${String(obs.verifiedOrCompletedChipCount)} pre-verified/completed lab chip(s) (expected 0)`,
    );
  }

  if (obs.activeLabStatusText && /\b(?:auto-verified|verified|completed)\b/i.test(obs.activeLabStatusText)) {
    failures.push(
      `fresh sandbox active lab status prematurely marked "${obs.activeLabStatusText.trim()}" (expected pending/unverified)`,
    );
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `freshBootCompleted=0; progressValue=${obs.trackProgressValue}; trackText=${JSON.stringify(obs.trackProgressText.trim())}; chipsDone=0`
      : failures.join("; "),
  };
}

export interface WelcomePrimerAndFourTrackObservation {
  primerVisible: boolean;
  primerStepCount: number;
  trackButtons: ReadonlyArray<{testId: string; label: string}>;
  perTrackLabCounts?: Readonly<Record<string, number>>;
  minTotalLabs?: number;
}

/**
 * Verifies the v4.3.9+ 3-step Welcome Primer renders on fresh boot and all 4 curriculum tracks
 * (`Operator Core`, `Supervisor Core`, `Admin Core`, `Optional Specialty`) exist cleanly.
 */
export function assessWelcomePrimerAndFourTrackLayout(
  obs: WelcomePrimerAndFourTrackObservation,
): OracleAssessment {
  const failures: string[] = [];

  if (!obs.primerVisible) {
    failures.push("3-step Welcome Primer is not visible on fresh sandbox boot");
  }
  if (!Number.isInteger(obs.primerStepCount) || obs.primerStepCount < 3) {
    failures.push(`Welcome Primer expected >= 3 steps, observed=${String(obs.primerStepCount)}`);
  }

  if (obs.trackButtons.length !== 4) {
    failures.push(
      `expected exactly 4 curriculum track buttons, observed=${obs.trackButtons.length} (${obs.trackButtons.map((b) => b.label).join(", ")})`,
    );
  }

  const matchedTracks: string[] = [];
  for (const spec of ACADEMY_FOUR_TRACK_SPECS) {
    const matches = obs.trackButtons.filter((btn) => spec.labelPattern.test(btn.label.trim()));
    if (matches.length === 0) {
      failures.push(`missing required curriculum track "${spec.expectedTitle}"`);
    } else if (matches.length > 1) {
      failures.push(`duplicate curriculum track matching "${spec.expectedTitle}" (${matches.length} buttons)`);
    } else {
      matchedTracks.push(matches[0]!.label.trim());
    }
  }

  if (obs.perTrackLabCounts) {
    const entries = Object.entries(obs.perTrackLabCounts);
    const totalLabs = entries.reduce((sum, [, count]) => sum + count, 0);
    const minTotal = obs.minTotalLabs ?? 23;
    for (const [trackId, count] of entries) {
      if (!Number.isInteger(count) || count < 1) {
        failures.push(`curriculum track "${trackId}" has ${String(count)} labs (expected >= 1)`);
      }
    }
    if (totalLabs < minTotal) {
      failures.push(`total labs across 4 tracks=${totalLabs} (expected >= ${minTotal})`);
    }
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `primerVisible=true(steps=${obs.primerStepCount}); tracks=[${matchedTracks.join(" | ")}]${
        obs.perTrackLabCounts
          ? `; labCounts=${Object.entries(obs.perTrackLabCounts).map(([k, v]) => `${k}:${v}`).join(",")}`
          : ""
      }`
      : failures.join("; "),
  };
}

export interface Lab13LaneViewObservation {
  navigatedUrl: string;
  pageText: string;
  expectedLaneName?: string;
}

/**
 * Verifies clicking Lab 1.3's `Go to Lab Page` opens `/lane-view` bound to `DemoLane01`
 * with zero `Lane ID: null` errors.
 */
export function assessLab13LaneViewNavigation(obs: Lab13LaneViewObservation): OracleAssessment {
  const failures: string[] = [];
  const expectedLane = obs.expectedLaneName ?? "DemoLane01";

  let pathname = obs.navigatedUrl;
  try {
    pathname = new URL(obs.navigatedUrl, "https://sandbox.example.test").pathname;
  } catch {
    // Keep raw string for failure reporting
  }

  if (!pathname.includes("/lane-view")) {
    failures.push(`Lab 1.3 navigation did not land on /lane-view (url=${obs.navigatedUrl})`);
  }
  if (LANE_ID_NULL_PATTERN.test(obs.navigatedUrl)) {
    failures.push(`Lab 1.3 URL contains null lane identifier: ${obs.navigatedUrl}`);
  }
  if (LANE_ID_NULL_PATTERN.test(obs.pageText)) {
    failures.push('Lab 1.3 /lane-view page rendered "Lane ID: null"');
  }
  if (!obs.pageText.toLowerCase().includes(expectedLane.toLowerCase())) {
    failures.push(`Lab 1.3 /lane-view page did not display expected lane "${expectedLane}"`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `url=${obs.navigatedUrl}; lane=${expectedLane}; laneIdNull=false`
      : failures.join("; "),
  };
}

export interface DistinctSpotlightLabelsObservation {
  labId: string;
  labels: readonly string[];
  expectedCount?: number;
}

/**
 * Verifies a lab (e.g. Supervisor Subsystem Health `sup-health`) renders distinct spotlight button labels
 * with zero duplicate labels (catching regressions like 4x `"Highlight Status of Health Icon"`).
 */
export function assessDistinctSpotlightLabels(
  obs: DistinctSpotlightLabelsObservation,
): OracleAssessment {
  const failures: string[] = [];
  const expectedCount = obs.expectedCount ?? 4;
  const normalizedLabels = obs.labels.map((label) => label.replace(/\s+/g, " ").trim());

  if (normalizedLabels.length < expectedCount) {
    failures.push(
      `lab "${obs.labId}" rendered ${normalizedLabels.length} spotlight button(s) (expected >= ${expectedCount})`,
    );
  }

  const counts = new Map<string, {display: string; count: number}>();
  for (const [idx, label] of normalizedLabels.entries()) {
    if (!label) {
      failures.push(`lab "${obs.labId}" spotlight button[${idx}] has an empty label`);
      continue;
    }
    const key = label.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {display: label, count: 1});
    }
  }

  const duplicates = [...counts.values()]
    .filter((entry) => entry.count > 1)
    .map((entry) => `"${entry.display}" (x${entry.count})`);
  if (duplicates.length > 0) {
    failures.push(`lab "${obs.labId}" has duplicate spotlight button labels: ${duplicates.join(", ")}`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `lab=${obs.labId}; distinctSpotlights=${normalizedLabels.length}/${expectedCount}; labels=[${normalizedLabels.join(" | ")}]`
      : failures.join("; "),
  };
}

export interface CoachActiveLabPersistenceObservation {
  expectedLabBadge: string;
  forbiddenResetBadge?: string;
  beforeBadgeText: string;
  beforeLabId?: string;
  navigatedPathname: string;
  afterBadgeText: string;
  afterLabId?: string;
  coachVisibleAfterNav: boolean;
}

function badgeMatchesNumber(badgeText: string, labNumber: string): boolean {
  const escaped = labNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\d.])${escaped}([^\\d.]|$)`).test(badgeText);
}

/**
 * Verifies navigating to `/event-details` from Lab 1.4 preserves active lab state
 * in the Training Coach rather than resetting back to Lab 1.1.
 */
export function assessCoachActiveLabPersistence(
  obs: CoachActiveLabPersistenceObservation,
): OracleAssessment {
  const failures: string[] = [];
  const forbidden = obs.forbiddenResetBadge ?? "1.1";

  if (!badgeMatchesNumber(obs.beforeBadgeText, obs.expectedLabBadge)) {
    failures.push(
      `pre-navigation active lab badge expected "${obs.expectedLabBadge}", observed=${JSON.stringify(obs.beforeBadgeText)}`,
    );
  }
  if (!obs.navigatedPathname.includes("/event-details")) {
    failures.push(`expected navigation to /event-details, observed pathname=${JSON.stringify(obs.navigatedPathname)}`);
  }
  if (!obs.coachVisibleAfterNav) {
    failures.push("Training Coach dock was not accessible after navigating to /event-details");
  }
  if (badgeMatchesNumber(obs.afterBadgeText, forbidden) && forbidden !== obs.expectedLabBadge) {
    failures.push(
      `active lab reset to Lab ${forbidden} after navigating to ${obs.navigatedPathname} (observed=${JSON.stringify(obs.afterBadgeText)})`,
    );
  }
  if (!badgeMatchesNumber(obs.afterBadgeText, obs.expectedLabBadge)) {
    failures.push(
      `active lab did not preserve Lab ${obs.expectedLabBadge} after navigating to ${obs.navigatedPathname} (observed=${JSON.stringify(obs.afterBadgeText)})`,
    );
  }
  if (obs.beforeLabId && obs.afterLabId && obs.beforeLabId !== obs.afterLabId) {
    failures.push(
      `active lab ID changed from "${obs.beforeLabId}" to "${obs.afterLabId}" across /event-details navigation`,
    );
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `preservedLab=${obs.expectedLabBadge}(${obs.afterLabId ?? obs.afterBadgeText.trim()}) across ${obs.navigatedPathname}`
      : failures.join("; "),
  };
}

export interface TrainingCompletionPdfObservation {
  httpStatus: number;
  contentDisposition?: string | null;
  pdfBytes: Uint8Array;
  extractedText: string;
  minBytes?: number;
  requireNoStale400Version?: boolean;
  requireNoMarkdownBackticks?: boolean;
  expectedSubstrings?: readonly string[];
}

/**
 * Verifies exported `oscar-training-completion-record.pdf` integrity and typography:
 * starts with `%PDF-`, >= 4 KiB, includes `TRAINING SANDBOX — NON-OPERATIONAL`,
 * does NOT include hardcoded stale `OSCAR 4.0.0`, and contains zero raw Markdown backticks.
 */
export function assessTrainingCompletionPdf(
  obs: TrainingCompletionPdfObservation,
): OracleAssessment {
  const failures: string[] = [];
  const minBytes = obs.minBytes ?? 4096;

  if (obs.httpStatus !== 200) {
    failures.push(`certificate endpoint returned HTTP ${obs.httpStatus} (expected 200)`);
  }
  if (obs.pdfBytes.byteLength < minBytes) {
    failures.push(`certificate PDF byte length=${obs.pdfBytes.byteLength} (expected >= ${minBytes})`);
  }
  const magic = Buffer.from(obs.pdfBytes.subarray(0, 5)).toString("ascii");
  if (magic !== "%PDF-") {
    failures.push(`certificate PDF header mismatch (expected "%PDF-", observed ${JSON.stringify(magic)})`);
  }
  if (
    obs.contentDisposition &&
    !obs.contentDisposition.toLowerCase().includes("oscar-training-completion-record.pdf")
  ) {
    failures.push(
      `Content-Disposition missing "oscar-training-completion-record.pdf" (got ${JSON.stringify(obs.contentDisposition)})`,
    );
  }

  const normalizedText = obs.extractedText.replace(/\s+/g, " ");
  if (!normalizedText.includes(SANDBOX_PDF_WATERMARK_TEXT)) {
    failures.push(`certificate PDF text missing watermark "${SANDBOX_PDF_WATERMARK_TEXT}"`);
  }

  if (obs.requireNoStale400Version !== false && SANDBOX_PDF_STALE_VERSION_PATTERN.test(normalizedText)) {
    failures.push('certificate PDF contains hardcoded stale "OSCAR 4.0.0" version string');
  }

  if (obs.requireNoMarkdownBackticks !== false && obs.extractedText.includes("`")) {
    failures.push("certificate PDF contains raw Markdown backticks (`) in extracted text / lab titles");
  }

  for (const required of obs.expectedSubstrings ?? []) {
    if (required && !normalizedText.includes(required)) {
      failures.push(`certificate PDF text missing expected content ${JSON.stringify(required)}`);
    }
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `pdfValid=true(bytes=${obs.pdfBytes.byteLength}); watermark=true; noStale400=${obs.requireNoStale400Version !== false}; noBackticks=${obs.requireNoMarkdownBackticks !== false}`
      : failures.join("; "),
  };
}

export interface AcademyGhostRespawnObservation {
  endSessionStatus: number;
  endSessionBody?: Record<string, unknown> | null;
  presenceAfterEndStatus: number;
  presenceAfterEndLocation?: string | null;
  statusAfterPresenceHttpStatus?: number;
  statusAfterPresencePayload?: AcademyPublicStatusPayload | null;
  activeSessionsBeforeEnd?: number;
}

/**
 * Pure oracle verifying that `POST /_academy/api/session/end` followed immediately by a background
 * `POST /sensorhub/oscar/sandbox/presence` beacon returns HTTP `503` without respawning a ghost session.
 */
export function assessAcademyNoGhostSessionRespawn(
  obs: AcademyGhostRespawnObservation,
): OracleAssessment {
  const failures: string[] = [];

  if (obs.endSessionStatus !== 200) {
    failures.push(`POST /_academy/api/session/end expected HTTP 200, observed=${obs.endSessionStatus}`);
  }
  if (obs.endSessionBody) {
    if (obs.endSessionBody.ok === false) {
      failures.push("POST /_academy/api/session/end returned ok=false");
    }
    if (
      typeof obs.endSessionBody.status === "string" &&
      obs.endSessionBody.status.trim().toLowerCase() !== "stopped"
    ) {
      failures.push(
        `POST /_academy/api/session/end expected status="stopped", observed=${JSON.stringify(obs.endSessionBody.status)}`,
      );
    }
  }

  if (obs.presenceAfterEndStatus !== 503) {
    failures.push(
      `background POST /sensorhub/oscar/sandbox/presence immediately after End Session expected HTTP 503 (no ghost respawn), observed=${obs.presenceAfterEndStatus}`,
    );
  }
  if (
    obs.presenceAfterEndLocation &&
    obs.presenceAfterEndLocation.includes("/_academy/starting")
  ) {
    failures.push(
      `background POST /sensorhub/oscar/sandbox/presence redirected to ${obs.presenceAfterEndLocation} (ghost session respawn)`,
    );
  }

  if (obs.statusAfterPresencePayload) {
    const postStatus = (obs.statusAfterPresencePayload.status ?? "").trim().toLowerCase();
    if (postStatus === "starting" || postStatus === "ready") {
      failures.push(
        `ghost session respawned after presence beacon: GET /_academy/api/status reported status="${postStatus}"`,
      );
    }
    if (
      typeof obs.activeSessionsBeforeEnd === "number" &&
      typeof obs.statusAfterPresencePayload.activeSessions === "number" &&
      obs.statusAfterPresencePayload.activeSessions >= obs.activeSessionsBeforeEnd &&
      obs.activeSessionsBeforeEnd > 0
    ) {
      failures.push(
        `activeSessions did not decrease after End Session + presence beacon (before=${obs.activeSessionsBeforeEnd}, after=${obs.statusAfterPresencePayload.activeSessions})`,
      );
    }
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `endStatus=${obs.endSessionStatus}; presenceAfterEndStatus=${obs.presenceAfterEndStatus}; postStatus=${String(obs.statusAfterPresencePayload?.status ?? `http-${String(obs.statusAfterPresenceHttpStatus ?? "n/a")}`)}`
      : failures.join("; "),
  };
}

export interface AcademyHttpTransportResponse {
  status: number;
  headers: Record<string, string | undefined>;
  json: unknown;
}

export interface VerifyAcademyNoGhostSessionRespawnOptions {
  academyBaseUrl: string;
  /** Pre-end session Cookie header (e.g. `OSCAR_ACADEMY_SESSION=...`) simulating a racing tab/keepalive beacon. */
  cookieHeader?: string;
  /** Additional auth headers (e.g. hub/proxy headers) when applicable. */
  extraHeaders?: Record<string, string>;
  /** Active sessions count observed prior to calling End Session, if available. */
  activeSessionsBeforeEnd?: number;
  /** Optional custom HTTP requester; defaults to global `fetch` with `redirect: "manual"`. */
  requestFn?: (args: {
    method: "GET" | "POST";
    url: string;
    headers: Record<string, string>;
    body?: string;
  }) => Promise<AcademyHttpTransportResponse>;
}

async function defaultAcademyRequestFn(args: {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
}): Promise<AcademyHttpTransportResponse> {
  const init: RequestInit = {
    method: args.method,
    headers: args.headers,
    redirect: "manual",
    ...(args.body !== undefined ? {body: args.body} : {}),
  };
  const res = await fetch(args.url, init);
  const headers: Record<string, string | undefined> = {};
  res.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const json: unknown = await res.json().catch(() => null);
  return {status: res.status, headers, json};
}

/**
 * Reusable live/unit verification helper confirming that `POST /_academy/api/session/end`
 * followed immediately by a background `POST /sensorhub/oscar/sandbox/presence` beacon
 * returns HTTP `503` without respawning a ghost session.
 */
export async function verifyAcademyNoGhostSessionRespawn(
  options: VerifyAcademyNoGhostSessionRespawnOptions,
): Promise<OracleAssessment> {
  const baseUrl = options.academyBaseUrl.replace(/\/+$/, "");
  const origin = new URL(baseUrl).origin;
  const requester = options.requestFn ?? defaultAcademyRequestFn;

  const baseHeaders: Record<string, string> = {
    Accept: "application/json",
    Origin: origin,
    ...(options.cookieHeader ? {Cookie: options.cookieHeader} : {}),
    ...(options.extraHeaders ?? {}),
  };

  const endRes = await requester({
    method: "POST",
    url: `${baseUrl}/_academy/api/session/end`,
    headers: {
      ...baseHeaders,
      "X-Requested-With": "XMLHttpRequest",
    },
  });

  // Immediately fire a background presence leave/heartbeat using the pre-end credentials
  // (reproducing an in-flight tab heartbeat or pagehide keepalive beacon).
  const presenceRes = await requester({
    method: "POST",
    url: `${baseUrl}/sensorhub/oscar/sandbox/presence`,
    headers: {
      ...baseHeaders,
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: JSON.stringify({
      tabId: "ghost-respawn-probe-01",
      activeTrack: "operator",
      leaving: true,
    }),
  });

  // Query status WITHOUT ?ensure=1 to verify no ghost container respawned.
  const statusRes = await requester({
    method: "GET",
    url: `${baseUrl}/_academy/api/status`,
    headers: baseHeaders,
  });

  return assessAcademyNoGhostSessionRespawn({
    endSessionStatus: endRes.status,
    endSessionBody:
      endRes.json && typeof endRes.json === "object" && !Array.isArray(endRes.json)
        ? (endRes.json as Record<string, unknown>)
        : null,
    presenceAfterEndStatus: presenceRes.status,
    presenceAfterEndLocation: presenceRes.headers.location ?? null,
    statusAfterPresenceHttpStatus: statusRes.status,
    statusAfterPresencePayload:
      statusRes.json && typeof statusRes.json === "object" && !Array.isArray(statusRes.json)
        ? (statusRes.json as AcademyPublicStatusPayload)
        : null,
    ...(options.activeSessionsBeforeEnd !== undefined
      ? {activeSessionsBeforeEnd: options.activeSessionsBeforeEnd}
      : {}),
  });
}

// ============================================================================
// v4.6.4 (Empanada) Academy Capacity Gauge, Waiting Room, Seat Counter & SHA-256 Certificate Oracles
// ============================================================================

export const ACADEMY_CAPACITY_LIMITING_FACTORS: ReadonlySet<string> = new Set([
  "max_sessions",
  "memory",
  "configured",
  "ram",
  "cpu",
  "disk",
]);

export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
export const RAW_MIB_CAPACITY_LEAK_PATTERN = /\b\d+(?:\.\d+)?\s*MiB\b/i;

export function isV464Release(release: string): boolean {
  return isReleaseAtLeast(release, 4, 6, 4);
}

/**
 * Validates v4.6.4+ multi-resource CapacityGauge fields exposed by `/_academy/api/status`.
 */
export function assessAcademyCapacityGauge(
  payload: AcademyPublicStatusPayload | null | undefined,
): OracleAssessment {
  const failures: string[] = [];
  if (!payload || typeof payload !== "object") {
    return {
      passed: false,
      failures: ["missing /_academy/api/status payload"],
      summary: "missing /_academy/api/status payload",
    };
  }
  const effective = payload.effectiveMaxSessions;
  const configured = payload.configuredMaxSessions;
  const limiting = (payload.limitingFactor ?? "").trim().toLowerCase();

  if (typeof effective !== "number" || !Number.isInteger(effective) || effective < 1) {
    failures.push(`expected effectiveMaxSessions >= 1, observed=${String(effective)}`);
  }
  if (typeof configured !== "number" || !Number.isInteger(configured) || configured < 1) {
    failures.push(`expected configuredMaxSessions >= 1, observed=${String(configured)}`);
  }
  if (typeof effective === "number" && typeof configured === "number" && effective > configured) {
    failures.push(`effectiveMaxSessions (${effective}) exceeded configuredMaxSessions (${configured})`);
  }
  if (!limiting || !ACADEMY_CAPACITY_LIMITING_FACTORS.has(limiting)) {
    failures.push(`unexpected limitingFactor=${JSON.stringify(payload.limitingFactor)}`);
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `effectiveMax=${effective}; configuredMax=${configured}; limitingFactor=${limiting}`
      : failures.join("; "),
  };
}

/**
 * Validates v4.6.4+ bounded FIFO waiting room behavior on HTTP 503 capacity_full
 * and ensures public HTML never leaks internal host MiB telemetry.
 */
export function assessAcademyWaitingRoom(obs: {
  statusPayload: AcademyPublicStatusPayload | null | undefined;
  pageText: string;
}): OracleAssessment {
  const failures: string[] = [];
  const payload = obs.statusPayload;
  if (!payload || payload.status !== "capacity_full") {
    failures.push(`expected status='capacity_full' for waiting room check, observed=${String(payload?.status)}`);
  } else {
    if (typeof payload.queuePosition !== "number" || !Number.isInteger(payload.queuePosition) || payload.queuePosition < 1) {
      failures.push(`expected FIFO waiting-room queuePosition >= 1, observed=${String(payload.queuePosition)}`);
    }
    if (typeof payload.waitingCount !== "number" || !Number.isInteger(payload.waitingCount) || payload.waitingCount < 1) {
      failures.push(`expected FIFO waiting-room waitingCount >= 1, observed=${String(payload.waitingCount)}`);
    }
    if (
      typeof payload.queuePosition === "number" &&
      typeof payload.waitingCount === "number" &&
      payload.queuePosition > payload.waitingCount
    ) {
      failures.push(`queuePosition (${payload.queuePosition}) exceeded waitingCount (${payload.waitingCount})`);
    }
  }
  if (RAW_MIB_CAPACITY_LEAK_PATTERN.test(obs.pageText)) {
    failures.push("public waiting-room / capacity HTML leaked internal host MiB telemetry");
  }

  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `queuePosition=${payload?.queuePosition}; waitingCount=${payload?.waitingCount}; noRawMiBLeak=true`
      : failures.join("; "),
  };
}

/**
 * Validates the v4.6.4+ Training Coach live seat counter (`Seats in use: X / Y`)
 * without exposing any trainee identities.
 */
export function assessAcademyLiveSeatCounter(obs: {
  visible: boolean;
  text: string;
  expectedMinActive?: number;
  expectedEffectiveMax?: number;
}): OracleAssessment {
  const failures: string[] = [];
  if (!obs.visible) {
    failures.push("academy-seats-in-use-line was not visible in Training Coach banner");
  }
  const pair = parseCompletedCountPair(obs.text);
  if (!pair) {
    failures.push(`unable to parse X / Y seat ratio from ${JSON.stringify(obs.text)}`);
  } else {
    const minActive = obs.expectedMinActive ?? 1;
    if (pair.completed < minActive) {
      failures.push(`observed active seats ${pair.completed} < expectedMinActive ${minActive}`);
    }
    if (pair.completed > pair.total) {
      failures.push(`observed active seats ${pair.completed} > effective max ${pair.total}`);
    }
    if (obs.expectedEffectiveMax !== undefined && pair.total !== obs.expectedEffectiveMax) {
      failures.push(`observed seat cap ${pair.total} != expectedEffectiveMax ${obs.expectedEffectiveMax}`);
    }
  }
  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `seatLine=${JSON.stringify(obs.text.trim())}`
      : failures.join("; "),
  };
}

/**
 * Validates v4.6.4+ SHA-256 certificate provenance header (`X-OSCAR-Certificate-SHA256`)
 * and confirms the rendered PDF contains the matching digest fingerprint.
 */
export function assessCertificateSha256Provenance(obs: {
  headerDigest: string | null | undefined;
  extractedPdfText: string;
}): OracleAssessment {
  const failures: string[] = [];
  const digest = (obs.headerDigest ?? "").trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(digest)) {
    failures.push(`invalid or missing X-OSCAR-Certificate-SHA256 header: ${JSON.stringify(obs.headerDigest)}`);
  } else {
    const shortDigest = digest.slice(0, 16);
    const normalizedText = obs.extractedPdfText.toLowerCase().replace(/\s+/g, "");
    if (!normalizedText.includes(shortDigest)) {
      failures.push(`certificate PDF text missing SHA-256 prefix ${shortDigest}`);
    }
  }
  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `sha256=${digest.slice(0, 16)}...`
      : failures.join("; "),
  };
}

/**
 * Formats and validates Academy cold-start timing telemetry for before/after regression tracking.
 */
export function assessAcademyColdStartTiming(obs: {
  userABootSec: number;
  userBBootSec: number;
  maxAllowedBootSec?: number;
}): OracleAssessment {
  const failures: string[] = [];
  const ceiling = obs.maxAllowedBootSec ?? 240;
  if (!Number.isFinite(obs.userABootSec) || obs.userABootSec < 0) {
    failures.push(`invalid userABootSec=${String(obs.userABootSec)}`);
  } else if (obs.userABootSec > ceiling) {
    failures.push(`userABootSec=${obs.userABootSec.toFixed(2)}s exceeded ceiling ${ceiling}s`);
  }
  if (!Number.isFinite(obs.userBBootSec) || obs.userBBootSec < 0) {
    failures.push(`invalid userBBootSec=${String(obs.userBBootSec)}`);
  } else if (obs.userBBootSec > ceiling) {
    failures.push(`userBBootSec=${obs.userBBootSec.toFixed(2)}s exceeded ceiling ${ceiling}s`);
  }
  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary: passed
      ? `bootSec(userA=${obs.userABootSec.toFixed(2)}s,userB=${obs.userBBootSec.toFixed(2)}s)`
      : failures.join("; "),
  };
}
