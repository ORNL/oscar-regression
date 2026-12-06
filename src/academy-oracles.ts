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
    if (
      typeof obs.statusPayload.maxSessions === "number" &&
      obs.statusPayload.maxSessions !== obs.expectedMaxSessions
    ) {
      failures.push(`expected maxSessions=${obs.expectedMaxSessions}, observed=${obs.statusPayload.maxSessions}`);
    }
    if (
      typeof obs.statusPayload.activeSessions === "number" &&
      obs.statusPayload.activeSessions < obs.expectedMaxSessions
    ) {
      failures.push(`expected activeSessions>=${obs.expectedMaxSessions} when capacity_full, observed=${obs.statusPayload.activeSessions}`);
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
