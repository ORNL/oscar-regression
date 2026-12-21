/**
 * Pure oracles and verification helpers for OSCAR 4.5.0 Wave 4:
 *   - Unified Next.js `/admin/` Console & `/sensorhub/oscar/admin/*` REST API
 *   - 4-Level Zero-Secret Site Architecture & Network Reference Exporter
 *   - Complete EOL Vaadin 8 Removal (`/sensorhub/admin` 302 -> `/admin/`, 0 Vaadin JARs)
 */

export interface LegacyAdminRedirectObservation {
  readonly exactStatus: number;
  readonly exactLocation: string;
  readonly slashStatus: number;
  readonly slashLocation: string;
  readonly subPathStatus: number;
}

export interface SiteReferenceAssessment {
  readonly passed: boolean;
  readonly failures: string[];
  readonly summary: string;
}

export interface SiteReferenceJsonShape {
  readonly schemaVersion?: number;
  readonly generatedAt?: string;
  readonly lang?: string;
  readonly dir?: string;
  readonly collectionMode?: string;
  readonly level1Overview?: {
    readonly siteName?: string;
    readonly deploymentName?: string;
    readonly oscarVersion?: string;
    readonly deploymentMode?: string;
    readonly topologySvg?: string;
    readonly assetCounts?: {
      readonly lanes?: number;
      readonly operationalViews?: number;
      readonly rpms?: number;
      readonly cameras?: number;
      readonly genericModules?: number;
      readonly totalModules?: number;
      readonly accountsTotal?: number;
    };
    readonly healthPosture?: {
      readonly overallStatus?: string;
      readonly modulesRunning?: number;
    };
  };
  readonly level2OperationalViews?: ReadonlyArray<{
    readonly viewKey?: string;
    readonly laneCount?: number;
    readonly lanes?: ReadonlyArray<{
      readonly laneId?: string;
      readonly laneName?: string;
      readonly rpmType?: string;
    }>;
  }>;
  readonly level3DeviceInventory?: {
    readonly rpms?: ReadonlyArray<{
      readonly laneName?: string;
      readonly driver?: string;
      readonly host?: string;
    }>;
    readonly cameras?: ReadonlyArray<{
      readonly cameraName?: string;
      readonly parentLaneName?: string;
      readonly sanitizedStreamUrl?: string;
      readonly lowBitrateStreamUrl?: string;
      readonly authConfigured?: boolean;
      readonly mediaMtxRelayPath?: string;
    }>;
    readonly webRelays?: ReadonlyArray<Record<string, unknown>>;
    readonly mobileAndSecondary?: ReadonlyArray<Record<string, unknown>>;
    readonly cargoUffShares?: ReadonlyArray<Record<string, unknown>>;
    readonly genericSensorsAndModules?: ReadonlyArray<{
      readonly moduleId?: string;
      readonly name?: string;
      readonly moduleClass?: string;
      readonly sanitizedEndpoints?: ReadonlyArray<string>;
    }>;
  };
  readonly level4Infrastructure?: {
    readonly host?: {
      readonly osPrettyName?: string;
      readonly architecture?: string;
      readonly runtimeMode?: string;
    };
    readonly storage?: {
      readonly databaseEngine?: string;
      readonly storageMode?: string;
    };
    readonly portBoundaryMatrix?: ReadonlyArray<{
      readonly service?: string;
      readonly port?: number;
      readonly protocol?: string;
    }>;
    readonly accounts?: ReadonlyArray<{
      readonly username?: string;
      readonly roles?: ReadonlyArray<string>;
      readonly password?: unknown;
      readonly passwordHash?: unknown;
    }>;
    readonly quickReference?: {
      readonly viewerUrl?: string;
      readonly adminUrl?: string;
      readonly cliSiteReferenceCommand?: string;
    };
  };
  readonly redactionVerification?: {
    readonly applied?: boolean;
    readonly totalRedactions?: number;
    readonly leakedSecretPatternsDetected?: number;
    readonly verifiedZeroSecrets?: boolean;
  };
}

const FORBIDDEN_SECRET_PATTERNS: ReadonlyArray<{readonly label: string; readonly re: RegExp}> = [
  {label: "PEM private key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/},
  {label: "PBKDF2/bcrypt password hash", re: /\b(?:PBKDF2WithHmac|pbkdf2:|bcrypt:|\$2[aby]\$\d{2}\$)/i},
  {label: "RTSP/HTTP/SMB URI userinfo credentials", re: /(?:rtsp|rtsps|http|https|smb|jdbc:[a-z0-9]+):\/\/[^\s"'<>/@]+:[^\s"'<>/@]+@/i},
  {label: "Authorization Bearer/Basic header", re: /\bAuthorization\s*:\s*(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/i},
  {label: "OSCAR session cookie", re: /\b(?:OSCAR_SESSION|JSESSIONID)=[A-Za-z0-9._~+/=-]{12,}/i},
];

export const VAADIN_FORBIDDEN_JAR_RE = /^(?:vaadin|gwt|atmosphere|sensorhub-webui-).*\.jar$/i;
export const RETIRED_RUNTIME_FORBIDDEN_JAR_RE =
  /^(?:vaadin|gwt|atmosphere|sensorhub-webui-|sensorhub-datastore-h2|sensorhub-service-video|sensorhub-process-occupancy|sensorhub-driver-rtpcam|isoparser|mp4parser).*\.jar$/i;
export const RETIRED_V4522_DRIVER_JAR_RE =
  /^(?:sensorhub-driver-(?:proximity|tstar|kromek-d3s|kromek-d5|zwave(?:-[a-z0-9-]+)?)|sensorhub-process-d5-occupancy|pi4j-core|jSerialComm).*\.jar$/i;

export function findForbiddenVaadinJars(jarNames: readonly string[]): string[] {
  return jarNames
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && VAADIN_FORBIDDEN_JAR_RE.test(n));
}

export function findForbiddenRetiredRuntimeJars(
  jarNames: readonly string[],
  options?: {readonly includeV4522Drivers?: boolean},
): string[] {
  return jarNames
    .map((n) => n.trim())
    .filter(
      (n) =>
        n.length > 0 &&
        (RETIRED_RUNTIME_FORBIDDEN_JAR_RE.test(n) ||
          (options?.includeV4522Drivers === true && RETIRED_V4522_DRIVER_JAR_RE.test(n))),
    );
}

export interface WslGuestMemoryPostureObservation {
  readonly minFreeKbytes: number;
  readonly normalHighOrderBlocks: number;
  readonly timerEnabled: string;
}

export function parseNormalZoneHighOrderBlocks(buddyinfoText: string): number {
  let normalSum: number | null = null;
  let totalSum = 0;
  for (const rawLine of buddyinfoText.split(/\r?\n/)) {
    const cols = rawLine.trim().split(/\s+/);
    if (cols.length < 15) continue;
    const hi =
      (Number.parseInt(cols[11] ?? "0", 10) || 0) +
      (Number.parseInt(cols[12] ?? "0", 10) || 0) +
      (Number.parseInt(cols[13] ?? "0", 10) || 0) +
      (Number.parseInt(cols[14] ?? "0", 10) || 0);
    totalSum += hi;
    if (cols[3] === "Normal") {
      normalSum = (normalSum ?? 0) + hi;
    }
  }
  return normalSum ?? totalSum;
}

export function assessWslGuestMemoryPosture(obs: WslGuestMemoryPostureObservation): SiteReferenceAssessment {
  const failures: string[] = [];
  if (obs.minFreeKbytes < 131072) {
    failures.push(`vm.min_free_kbytes expected >=131072, got ${obs.minFreeKbytes}`);
  }
  if (obs.normalHighOrderBlocks < 16) {
    failures.push(`Normal-zone order>=7 contiguous blocks expected >=16, got ${obs.normalHighOrderBlocks}`);
  }
  const timerState = obs.timerEnabled.trim().toLowerCase();
  if (timerState !== "enabled") {
    failures.push(`oscar-wsl-mem-maintenance.timer expected enabled, got "${obs.timerEnabled.trim() || "missing"}"`);
  }
  return {
    passed: failures.length === 0,
    failures,
    summary: `minFreeKbytes=${obs.minFreeKbytes}; normalOrder7Plus=${obs.normalHighOrderBlocks}; timer=${obs.timerEnabled.trim() || "missing"}`,
  };
}

export function scanPayloadForLeakedSecrets(
  payload: string,
  extraForbiddenLiterals: readonly string[] = [],
): string[] {
  const leaks: string[] = [];
  for (const {label, re} of FORBIDDEN_SECRET_PATTERNS) {
    if (re.test(payload)) {
      leaks.push(label);
    }
  }
  for (const rawSecret of extraForbiddenLiterals) {
    const trimmed = rawSecret.trim();
    if (trimmed.length >= 6 && payload.includes(trimmed)) {
      leaks.push(`secret literal (len=${trimmed.length})`);
    }
  }
  return leaks;
}

export function assessLegacyAdminRedirect(obs: LegacyAdminRedirectObservation): SiteReferenceAssessment {
  const failures: string[] = [];
  if (obs.exactStatus !== 302) {
    failures.push(`/sensorhub/admin expected HTTP 302, got ${obs.exactStatus}`);
  }
  if (!obs.exactLocation.endsWith("/admin/")) {
    failures.push(`/sensorhub/admin Location expected */admin/, got "${obs.exactLocation}"`);
  }
  if (obs.slashStatus !== 302) {
    failures.push(`/sensorhub/admin/ expected HTTP 302, got ${obs.slashStatus}`);
  }
  if (!obs.slashLocation.endsWith("/admin/")) {
    failures.push(`/sensorhub/admin/ Location expected */admin/, got "${obs.slashLocation}"`);
  }
  if (obs.subPathStatus !== 404) {
    failures.push(`/sensorhub/admin/UIDL expected HTTP 404, got ${obs.subPathStatus}`);
  }
  return {
    passed: failures.length === 0,
    failures,
    summary: `exact=${obs.exactStatus}->${obs.exactLocation}; slash=${obs.slashStatus}->${obs.slashLocation}; subPath=${obs.subPathStatus}`,
  };
}

export function assessSiteReferenceDocument(
  doc: SiteReferenceJsonShape,
  rawJson: string,
  options: {
    readonly minLanes?: number;
    readonly minCameras?: number;
    readonly expectedLang?: string;
    readonly expectedDir?: "ltr" | "rtl";
    readonly forbiddenSecretLiterals?: readonly string[];
    readonly latencyMs?: number;
    readonly maxLatencyMs?: number;
    readonly duckDbOpenDelta?: number;
  } = {},
): SiteReferenceAssessment {
  const failures: string[] = [];
  const minLanes = options.minLanes ?? 1;
  const minCameras = options.minCameras ?? 0;

  if (doc.schemaVersion !== 1) {
    failures.push(`schemaVersion expected 1, got ${String(doc.schemaVersion)}`);
  }
  if (!doc.generatedAt) {
    failures.push("generatedAt missing");
  }
  if (options.expectedLang && doc.lang !== options.expectedLang) {
    failures.push(`lang expected ${options.expectedLang}, got ${String(doc.lang)}`);
  }
  if (options.expectedDir && doc.dir !== options.expectedDir) {
    failures.push(`dir expected ${options.expectedDir}, got ${String(doc.dir)}`);
  }

  // Redaction verification gate
  if (doc.redactionVerification?.applied !== true) {
    failures.push("redactionVerification.applied must be true");
  }
  if (doc.redactionVerification?.verifiedZeroSecrets !== true) {
    failures.push(`redactionVerification.verifiedZeroSecrets is not true (leaked=${String(doc.redactionVerification?.leakedSecretPatternsDetected)})`);
  }

  // Level 1: Executive Overview + Auto-Generated SVG Topology
  const l1 = doc.level1Overview;
  if (!l1) {
    failures.push("level1Overview missing");
  } else {
    if (!l1.deploymentMode) failures.push("level1Overview.deploymentMode missing");
    if (!l1.oscarVersion) failures.push("level1Overview.oscarVersion missing");
    const svg = l1.topologySvg ?? "";
    if (!svg.includes("<svg") || !svg.includes("</svg>")) {
      failures.push("level1Overview.topologySvg missing inline SVG");
    }
    const laneCount = l1.assetCounts?.lanes ?? 0;
    if (laneCount < minLanes) {
      failures.push(`level1Overview.assetCounts.lanes=${laneCount} < minLanes=${minLanes}`);
    }
  }

  // Level 2: Operational Views / Gates & Lanes
  const l2 = doc.level2OperationalViews ?? [];
  if (minLanes > 0 && l2.length === 0) {
    failures.push("level2OperationalViews is empty");
  }
  const totalL2Lanes = l2.reduce((sum, v) => sum + (v.lanes?.length ?? 0), 0);
  if (totalL2Lanes < minLanes) {
    failures.push(`level2OperationalViews total lanes=${totalL2Lanes} < minLanes=${minLanes}`);
  }

  // Level 3: Complete Network, Sensor & Peripheral Inventory
  const l3 = doc.level3DeviceInventory;
  if (!l3) {
    failures.push("level3DeviceInventory missing");
  } else {
    const rpms = l3.rpms ?? [];
    const cameras = l3.cameras ?? [];
    const generics = l3.genericSensorsAndModules ?? [];
    if (rpms.length < minLanes) {
      failures.push(`level3DeviceInventory.rpms.length=${rpms.length} < minLanes=${minLanes}`);
    }
    if (cameras.length < minCameras) {
      failures.push(`level3DeviceInventory.cameras.length=${cameras.length} < minCameras=${minCameras}`);
    }
    for (const cam of cameras) {
      if (typeof cam.authConfigured !== "boolean") {
        failures.push(`camera "${cam.cameraName ?? "?"}" missing boolean authConfigured`);
        break;
      }
      if (cam.sanitizedStreamUrl && /:[^/@\s]+@/.test(cam.sanitizedStreamUrl)) {
        failures.push(`camera "${cam.cameraName ?? "?"}" leaked userinfo in sanitizedStreamUrl`);
        break;
      }
      if (cam.lowBitrateStreamUrl && /:[^/@\s]+@/.test(cam.lowBitrateStreamUrl)) {
        failures.push(`camera "${cam.cameraName ?? "?"}" leaked userinfo in lowBitrateStreamUrl`);
        break;
      }
    }
    if (generics.length === 0) {
      failures.push("level3DeviceInventory.genericSensorsAndModules catch-all is empty");
    }
  }

  // Level 4: Infrastructure, Storage, Port Boundary, Accounts-by-Role, Quick Reference
  const l4 = doc.level4Infrastructure;
  if (!l4) {
    failures.push("level4Infrastructure missing");
  } else {
    if (!l4.storage?.storageMode) failures.push("level4Infrastructure.storage.storageMode missing");
    if ((l4.portBoundaryMatrix?.length ?? 0) < 3) {
      failures.push(`level4Infrastructure.portBoundaryMatrix too short (${l4.portBoundaryMatrix?.length ?? 0})`);
    }
    const accounts = l4.accounts ?? [];
    if (accounts.length === 0) {
      failures.push("level4Infrastructure.accounts is empty");
    }
    for (const acct of accounts) {
      if ("password" in acct || "passwordHash" in acct) {
        failures.push(`level4Infrastructure.accounts entry "${acct.username ?? "?"}" contains forbidden password field`);
        break;
      }
    }
    if (!l4.quickReference?.adminUrl?.includes("/admin")) {
      failures.push(`level4Infrastructure.quickReference.adminUrl missing /admin: "${String(l4.quickReference?.adminUrl)}"`);
    }
    if (!l4.quickReference?.cliSiteReferenceCommand?.includes("site-reference")) {
      failures.push("level4Infrastructure.quickReference.cliSiteReferenceCommand missing site-reference");
    }
  }

  // Adversarial raw-JSON secret scan
  const leaks = scanPayloadForLeakedSecrets(rawJson, options.forbiddenSecretLiterals);
  for (const leak of leaks) {
    failures.push(`adversarial secret leak detected in JSON: ${leak}`);
  }

  if (options.maxLatencyMs !== undefined && options.latencyMs !== undefined && options.latencyMs > options.maxLatencyMs) {
    failures.push(`latency ${options.latencyMs.toFixed(1)}ms exceeded budget ${options.maxLatencyMs}ms`);
  }
  if (options.duckDbOpenDelta !== undefined && options.duckDbOpenDelta > 0) {
    failures.push(`unexpected DuckDB cold-tier opens during site-reference: delta=${options.duckDbOpenDelta}`);
  }

  const counts = l1?.assetCounts;
  return {
    passed: failures.length === 0,
    failures,
    summary:
      `lanes=${counts?.lanes ?? 0}, views=${l2.length}, rpms=${l3?.rpms?.length ?? 0}, ` +
      `cameras=${l3?.cameras?.length ?? 0}, generic=${l3?.genericSensorsAndModules?.length ?? 0}, ` +
      `ports=${l4?.portBoundaryMatrix?.length ?? 0}, accounts=${l4?.accounts?.length ?? 0}, ` +
      `zeroSecrets=${String(doc.redactionVerification?.verifiedZeroSecrets)}` +
      (options.latencyMs !== undefined ? `, latency=${options.latencyMs.toFixed(0)}ms` : "") +
      (options.duckDbOpenDelta !== undefined ? `, duckDbDelta=${options.duckDbOpenDelta}` : ""),
  };
}

export function assessSiteReferenceHtml(
  html: string,
  options: {
    readonly expectedLang: string;
    readonly expectedDir: "ltr" | "rtl";
    readonly forbiddenSecretLiterals?: readonly string[];
  },
): SiteReferenceAssessment {
  const failures: string[] = [];
  if (!/<!DOCTYPE html>/i.test(html)) {
    failures.push("HTML missing <!DOCTYPE html>");
  }
  const htmlTagRe = new RegExp(`<html\\s+lang="${options.expectedLang}"\\s+dir="${options.expectedDir}"`, "i");
  if (!htmlTagRe.test(html)) {
    failures.push(`HTML missing <html lang="${options.expectedLang}" dir="${options.expectedDir}">`);
  }
  if (!html.includes("<svg") || !html.includes("</svg>")) {
    failures.push("HTML missing inline SVG topology diagram");
  }
  if (/<script\b/i.test(html)) {
    failures.push("HTML must be static and self-contained with zero <script> tags");
  }
  if (/https?:\/\/(?:fonts\.googleapis|cdn\.|unpkg\.com|cdnjs\.)/i.test(html)) {
    failures.push("HTML references forbidden external CDN assets");
  }
  const leaks = scanPayloadForLeakedSecrets(html, options.forbiddenSecretLiterals);
  for (const leak of leaks) {
    failures.push(`adversarial secret leak detected in HTML: ${leak}`);
  }
  return {
    passed: failures.length === 0,
    failures,
    summary: `lang=${options.expectedLang}, dir=${options.expectedDir}, bytes=${html.length}, leaks=${leaks.length}`,
  };
}

export interface UnifiedAdminApiContractObservation {
  readonly modulesStatus: number;
  readonly moduleCount: number;
  readonly providersStatus: number;
  readonly hasMobileDetectorProvider: boolean;
  readonly csrfRejectedStatus: number;
  readonly securityRealmMutationStatus: number;
  readonly readmeStatus: number;
  readonly readmeNonEmpty: boolean;
  readonly readmeLang: string;
  readonly schemaHasSecretMaskIntact: boolean;
}

export function assessUnifiedAdminApiContract(
  obs: UnifiedAdminApiContractObservation,
): SiteReferenceAssessment {
  const failures: string[] = [];
  if (obs.modulesStatus !== 200 || obs.moduleCount < 1) {
    failures.push(`GET /admin/modules expected 200 with >=1 module, got HTTP ${obs.modulesStatus} (count=${obs.moduleCount})`);
  }
  if (obs.providersStatus !== 200 || !obs.hasMobileDetectorProvider) {
    failures.push(`GET /admin/providers expected 200 with MobileDetectorSystem, got HTTP ${obs.providersStatus} (found=${obs.hasMobileDetectorProvider})`);
  }
  if (obs.csrfRejectedStatus !== 403 && obs.csrfRejectedStatus !== 400) {
    failures.push(`POST without X-Requested-With expected 403/400 CSRF rejection, got HTTP ${obs.csrfRejectedStatus}`);
  }
  if (obs.securityRealmMutationStatus !== 403 && obs.securityRealmMutationStatus !== 400) {
    failures.push(`PUT on BasicSecurityRealmConfig expected 403/400 protection, got HTTP ${obs.securityRealmMutationStatus}`);
  }
  if (obs.readmeStatus !== 200 || !obs.readmeNonEmpty) {
    failures.push(`GET /admin/modules/{id}/readme expected 200 non-empty Markdown, got HTTP ${obs.readmeStatus}`);
  }
  if (!obs.schemaHasSecretMaskIntact) {
    failures.push("Module config response leaked a raw secret value instead of hasSecret masking");
  }
  return {
    passed: failures.length === 0,
    failures,
    summary:
      `modules=${obs.moduleCount}, mobileProvider=${obs.hasMobileDetectorProvider}, ` +
      `csrfReject=${obs.csrfRejectedStatus}, secRealmProtect=${obs.securityRealmMutationStatus}, ` +
      `readme=${obs.readmeStatus}(${obs.readmeLang}), secretsMasked=${obs.schemaHasSecretMaskIntact}`,
  };
}

export const VALID_EML_VERIFICATION_MODES = new Set([
  "ed25519-signed",
  "sha256-allowlist",
  "jar-signed",
  "audit-only",
]);

export interface IngestBoundaryHardeningObservation {
  readonly unpairedLaneUploadStatus: number;
  readonly unpairedMetadataFlagged: boolean;
  readonly tokenMintStatus: number;
  readonly tokenPrefixValid: boolean;
  readonly pairingPayloadValid: boolean;
  readonly pairedMetadataFlagged: boolean;
  readonly ownLaneGetStatus: number;
  readonly bearerIssuedSetCookie: boolean;
  readonly crossLaneBearerStatus: number;
  readonly apiEscapeBearerStatus: number;
  readonly xxeN42EventStatus: number;
  readonly xxeNotPersisted: boolean;
  readonly rateLimitStatus: number;
  readonly retryAfterPresent: boolean;
  readonly revokedBearerStatus: number;
  readonly sitemapPolyglotStatus: number;
  readonly emlEndpointStatus: number;
  readonly emlLoaded: boolean;
  readonly emlVerificationMode: string;
  readonly emlPolicyFlagsPresent: boolean;
}

export function assessIngestBoundaryHardeningContract(
  obs: IngestBoundaryHardeningObservation,
): SiteReferenceAssessment {
  const failures: string[] = [];
  if (obs.unpairedLaneUploadStatus !== 403) {
    failures.push(`unpaired phone lane expected HTTP 403 fail-closed, got ${obs.unpairedLaneUploadStatus}`);
  }
  if (!obs.unpairedMetadataFlagged) {
    failures.push("unpaired phone lane metadata did not report paired=false, activeTokenCount=0, hasAllowedUsers=false");
  }
  if (obs.tokenMintStatus !== 201 || !obs.tokenPrefixValid || !obs.pairingPayloadValid) {
    failures.push(
      `POST /admin/mobile-tokens expected 201 with oscar_mob_* token & v1 pairingPayload, got HTTP ${obs.tokenMintStatus} (prefix=${obs.tokenPrefixValid}, payload=${obs.pairingPayloadValid})`,
    );
  }
  if (!obs.pairedMetadataFlagged) {
    failures.push("paired phone lane metadata did not flip to paired=true with activeTokenCount>=1");
  }
  if (obs.ownLaneGetStatus !== 200) {
    failures.push(`lane-bound Bearer GET on own lane expected HTTP 200, got ${obs.ownLaneGetStatus}`);
  }
  if (obs.bearerIssuedSetCookie) {
    failures.push("stateless oscar_mob_* Bearer request unexpectedly emitted Set-Cookie");
  }
  if (obs.crossLaneBearerStatus !== 403) {
    failures.push(`lane-bound Bearer request to another lane expected HTTP 403, got ${obs.crossLaneBearerStatus}`);
  }
  if (obs.apiEscapeBearerStatus !== 403) {
    failures.push(`lane-bound Bearer request to /sensorhub/api/systems expected HTTP 403, got ${obs.apiEscapeBearerStatus}`);
  }
  if (obs.xxeN42EventStatus !== 400 || !obs.xxeNotPersisted) {
    failures.push(
      `XXE N42 event upload expected HTTP 400 with zero ledger persistence, got HTTP ${obs.xxeN42EventStatus} (notPersisted=${obs.xxeNotPersisted})`,
    );
  }
  if (obs.rateLimitStatus !== 429 || !obs.retryAfterPresent) {
    failures.push(
      `mobile event burst expected HTTP 429 with Retry-After header, got HTTP ${obs.rateLimitStatus} (retryAfter=${obs.retryAfterPresent})`,
    );
  }
  if (obs.revokedBearerStatus !== 401) {
    failures.push(`revoked oscar_mob_* Bearer token expected HTTP 401, got ${obs.revokedBearerStatus}`);
  }
  if (obs.sitemapPolyglotStatus !== 400) {
    failures.push(`HTML polyglot disguised as .png site diagram expected HTTP 400, got ${obs.sitemapPolyglotStatus}`);
  }
  const emlModeOk = obs.emlLoaded ? VALID_EML_VERIFICATION_MODES.has(obs.emlVerificationMode) : true;
  if (obs.emlEndpointStatus !== 200 || !obs.emlPolicyFlagsPresent || !emlModeOk) {
    failures.push(
      `GET /sensorhub/oscar/extensions/eml expected HTTP 200 with policy flags and valid verificationMode when loaded, got HTTP ${obs.emlEndpointStatus} (loaded=${obs.emlLoaded}, mode=${obs.emlVerificationMode}, flags=${obs.emlPolicyFlagsPresent})`,
    );
  }
  return {
    passed: failures.length === 0,
    failures,
    summary:
      `unpaired=${obs.unpairedLaneUploadStatus}, token=${obs.tokenMintStatus}, own=${obs.ownLaneGetStatus}, ` +
      `crossLane=${obs.crossLaneBearerStatus}, apiEscape=${obs.apiEscapeBearerStatus}, ` +
      `xxe=${obs.xxeN42EventStatus}(clean=${obs.xxeNotPersisted}), rateLimit=${obs.rateLimitStatus}, ` +
      `revoked=${obs.revokedBearerStatus}, polyglot=${obs.sitemapPolyglotStatus}, eml=${obs.emlLoaded ? obs.emlVerificationMode : "unconfigured"}`,
  };
}
