import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {
  assessIngestBoundaryHardeningContract,
  assessLegacyAdminRedirect,
  assessSiteReferenceDocument,
  assessSiteReferenceHtml,
  assessUnifiedAdminApiContract,
  assessWslGuestMemoryPosture,
  findForbiddenRetiredRuntimeJars,
  findForbiddenVaadinJars,
  parseNormalZoneHighOrderBlocks,
  scanPayloadForLeakedSecrets,
  type SiteReferenceJsonShape,
} from "../src/admin-and-site-reference.js";
import {ALL_SCENARIOS} from "../src/config.js";
import {EXECUTION_PHASES, WINDOWS_ACCEPTANCE_SCENARIOS} from "../src/scenarios/phases.js";

function sampleValidSiteReference(): SiteReferenceJsonShape {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-12T20:00:00Z",
    lang: "en",
    dir: "ltr",
    collectionMode: "LIVE",
    level1Overview: {
      siteName: "OSCAR Test Site",
      deploymentName: "OSCAR 4.5.0",
      oscarVersion: "4.5.0",
      deploymentMode: "MODE_1_AIR_GAPPED",
      topologySvg: '<svg xmlns="http://www.w3.org/2000/svg"><g><text>OSCAR</text></g></svg>',
      assetCounts: {
        lanes: 50,
        operationalViews: 5,
        rpms: 50,
        cameras: 50,
        genericModules: 14,
        totalModules: 164,
        accountsTotal: 3,
      },
      healthPosture: {
        overallStatus: "OK",
        modulesRunning: 164,
      },
    },
    level2OperationalViews: [
      {
        viewKey: "east-gate",
        laneCount: 10,
        lanes: [{laneId: "lane-01", laneName: "Lane01", rpmType: "Rapiscan"}],
      },
    ],
    level3DeviceInventory: {
      rpms: [{laneName: "Lane01", driver: "RapiscanRPMDriver", host: "198.51.100.10"}],
      cameras: [
        {
          cameraName: "Lane01-Cam1",
          parentLaneName: "Lane01",
          sanitizedStreamUrl: "rtsp://198.51.100.11:554/stream1",
          authConfigured: true,
          mediaMtxRelayPath: "rtsp://127.0.0.1:8554/cam_01",
        },
      ],
      webRelays: [],
      mobileAndSecondary: [],
      cargoUffShares: [],
      genericSensorsAndModules: [
        {moduleId: "svc-oscar", name: "OSCAR Service", moduleClass: "com.botts.impl.service.oscar.OSCARServiceModule", sanitizedEndpoints: []},
      ],
    },
    level4Infrastructure: {
      host: {osPrettyName: "Ubuntu 24.04.2 LTS", architecture: "x86_64", runtimeMode: "linux-dockerd"},
      storage: {databaseEngine: "PostgreSQL 19 / PostGIS 3.7", storageMode: "PARQUET_PRIMARY"},
      portBoundaryMatrix: [
        {service: "HTTPS Gateway", port: 443, protocol: "TCP"},
        {service: "HTTP Redirect", port: 80, protocol: "TCP"},
        {service: "PostgreSQL", port: 5432, protocol: "TCP"},
      ],
      accounts: [{username: "admin", roles: ["admin"]}],
      quickReference: {
        viewerUrl: "https://oscar.local/",
        adminUrl: "https://oscar.local/admin/",
        cliSiteReferenceCommand: "sudo ./oscar.sh site-reference --format html",
      },
    },
    redactionVerification: {
      applied: true,
      totalRedactions: 12,
      leakedSecretPatternsDetected: 0,
      verifiedZeroSecrets: true,
    },
  };
}

test("Wave 4 registration: site-reference is registered in Phase 1, Windows acceptance, and ALL_SCENARIOS", () => {
  assert.ok((ALL_SCENARIOS as readonly string[]).includes("site-reference"));
  assert.ok(EXECUTION_PHASES[0]?.scenarios.includes("site-reference"));
  assert.ok(WINDOWS_ACCEPTANCE_SCENARIOS.has("site-reference"));
});

test("assessLegacyAdminRedirect enforces 302 -> /admin/ and 404 on legacy Vaadin subpaths", () => {
  const pass = assessLegacyAdminRedirect({
    exactStatus: 302,
    exactLocation: "/admin/",
    slashStatus: 302,
    slashLocation: "https://oscar.local/admin/",
    subPathStatus: 404,
  });
  assert.equal(pass.passed, true);

  const fail = assessLegacyAdminRedirect({
    exactStatus: 200,
    exactLocation: "",
    slashStatus: 302,
    slashLocation: "/login",
    subPathStatus: 200,
  });
  assert.equal(fail.passed, false);
  assert.ok(fail.failures.length >= 3);
});

test("findForbiddenVaadinJars rejects all Vaadin/GWT/Atmosphere/sensorhub-webui JARs and accepts clean distributions", () => {
  assert.deepEqual(
    findForbiddenVaadinJars(["sensorhub-service-oscar-4.5.0.jar", "gson-2.11.0.jar", "duckdb_jdbc-1.4.2.0.jar"]),
    [],
  );
  assert.deepEqual(
    findForbiddenVaadinJars([
      "sensorhub-service-oscar-4.5.0.jar",
      "vaadin-server-8.14.3.jar",
      "gwt-user-2.9.0.jar",
      "atmosphere-runtime-2.4.30.jar",
      "sensorhub-webui-core-2.0.jar",
      "sensorhub-webui-oscar-4.4.9.jar",
    ]),
    [
      "vaadin-server-8.14.3.jar",
      "gwt-user-2.9.0.jar",
      "atmosphere-runtime-2.4.30.jar",
      "sensorhub-webui-core-2.0.jar",
      "sensorhub-webui-oscar-4.4.9.jar",
    ],
  );
});

test("assessSiteReferenceDocument passes on valid 4-level zero-secret payload and fails closed on secret leaks or DuckDB opens", () => {
  const valid = sampleValidSiteReference();
  const ok = assessSiteReferenceDocument(valid, JSON.stringify(valid), {
    minLanes: 1,
    minCameras: 1,
    expectedLang: "en",
    expectedDir: "ltr",
    forbiddenSecretLiterals: ["SuperSecretPass!99"],
    latencyMs: 120,
    maxLatencyMs: 500,
    duckDbOpenDelta: 0,
  });
  assert.equal(ok.passed, true, ok.failures.join("; "));

  // Adversarial leak: camera RTSP userinfo
  const leakedCam = structuredClone(valid);
  (leakedCam.level3DeviceInventory!.cameras![0] as {sanitizedStreamUrl: string}).sanitizedStreamUrl =
    "rtsp://camadmin:SuperSecretPass!99@198.51.100.11:554/stream1";
  const failLeak = assessSiteReferenceDocument(leakedCam, JSON.stringify(leakedCam), {
    forbiddenSecretLiterals: ["SuperSecretPass!99"],
  });
  assert.equal(failLeak.passed, false);
  assert.ok(failLeak.failures.some((f) => f.includes("userinfo") || f.includes("secret")));

  // DuckDB cold-tier open forbidden on interactive site-reference
  const failDuck = assessSiteReferenceDocument(valid, JSON.stringify(valid), {duckDbOpenDelta: 1});
  assert.equal(failDuck.passed, false);
  assert.ok(failDuck.failures.some((f) => f.includes("DuckDB")));
});

test("assessSiteReferenceHtml verifies LTR/RTL, inline SVG, zero <script>, zero CDNs, and zero secret leaks", () => {
  const rtlHtml = '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"></head><body><svg><g/></svg></body></html>';
  assert.equal(assessSiteReferenceHtml(rtlHtml, {expectedLang: "ar", expectedDir: "rtl"}).passed, true);

  const scriptHtml = '<!DOCTYPE html><html lang="en" dir="ltr"><body><svg></svg><script>alert(1)</script></body></html>';
  const bad = assessSiteReferenceHtml(scriptHtml, {expectedLang: "en", expectedDir: "ltr"});
  assert.equal(bad.passed, false);
  assert.ok(bad.failures.some((f) => f.includes("<script>")));

  assert.ok(scanPayloadForLeakedSecrets("-----BEGIN PRIVATE KEY-----").length > 0);
  assert.ok(scanPayloadForLeakedSecrets("PBKDF2WithHmacSHA256:abc").length > 0);
});

test("assessUnifiedAdminApiContract verifies RBAC/CSRF/security-realm lock/secret masking/README contract", () => {
  const ok = assessUnifiedAdminApiContract({
    modulesStatus: 200,
    moduleCount: 25,
    providersStatus: 200,
    hasMobileDetectorProvider: true,
    csrfRejectedStatus: 403,
    securityRealmMutationStatus: 403,
    readmeStatus: 200,
    readmeNonEmpty: true,
    readmeLang: "es",
    schemaHasSecretMaskIntact: true,
  });
  assert.equal(ok.passed, true);

  const fail = assessUnifiedAdminApiContract({
    modulesStatus: 200,
    moduleCount: 10,
    providersStatus: 200,
    hasMobileDetectorProvider: false,
    csrfRejectedStatus: 200,
    securityRealmMutationStatus: 200,
    readmeStatus: 404,
    readmeNonEmpty: false,
    readmeLang: "",
    schemaHasSecretMaskIntact: false,
  });
  assert.equal(fail.passed, false);
  assert.equal(fail.failures.length, 5);
});

test("Zero legacy Vaadin 8 DOM selectors remain in migrated regression scenario sources", () => {
  for (const rel of [
    "src/scenarios/navigation-and-health.ts",
    "src/scenarios/eml-and-ocr.ts",
    "src/scenarios/sandbox-webrelay-federation.ts",
    "src/offline-lane-adjudication.ts",
  ]) {
    const src = readFileSync(resolve(rel), "utf8");
    assert.equal(
      /\.v-accordion|\.v-contextmenu|\.gwt-MenuItem|\.v-Notification/.test(src),
      false,
      `${rel} still contains retired Vaadin 8 selectors`,
    );
  }
  const sandboxSrc = readFileSync(resolve("src/scenarios/sandbox-webrelay-federation.ts"), "utf8");
  assert.ok(sandboxSrc.includes("sandbox-admin-native-container"), "training-sandbox must check native React split pane");
  assert.ok(sandboxSrc.includes("admin-workspace-sandbox"), "training-sandbox must verify embedded AdminWorkspace");
  assert.ok(sandboxSrc.includes("legacyIframeCount === 0"), "training-sandbox must enforce zero legacy iframes");
});

test("findForbiddenRetiredRuntimeJars catches retired H2, occupancy, video, rtpcam, and Vaadin JARs", () => {
  const sample = [
    "sensorhub-core-2.0.jar",
    "sensorhub-datastore-postgis-2.0.jar",
    "sensorhub-datastore-h2-2.0.jar",
    "sensorhub-service-video-1.3.0.jar",
    "sensorhub-process-occupancy-1.0.jar",
    "sensorhub-driver-rtpcam-1.0.jar",
    "isoparser-1.1.22.jar",
    "vaadin-server-8.14.jar",
  ];
  assert.deepEqual(findForbiddenRetiredRuntimeJars(sample), [
    "sensorhub-datastore-h2-2.0.jar",
    "sensorhub-service-video-1.3.0.jar",
    "sensorhub-process-occupancy-1.0.jar",
    "sensorhub-driver-rtpcam-1.0.jar",
    "isoparser-1.1.22.jar",
    "vaadin-server-8.14.jar",
  ]);
  assert.deepEqual(findForbiddenRetiredRuntimeJars(["sensorhub-core-2.0.jar", "sensorhub-datastore-postgis-2.0.jar"]), []);
});

test("findForbiddenRetiredRuntimeJars with includeV4522Drivers rejects retired proximity, zwave, tstar, kromek, d5-occupancy, pi4j, and jSerialComm JARs", () => {
  const v4522Sample = [
    "sensorhub-core-2.0.jar",
    "sensorhub-driver-rs350-1.0.jar",
    "sensorhub-driver-phone-1.0.jar",
    "sensorhub-driver-proximity-1.0.jar",
    "sensorhub-driver-zwave-1.0.jar",
    "sensorhub-driver-zwave-door-1.0.jar",
    "sensorhub-driver-tstar-1.0.jar",
    "sensorhub-driver-kromek-d3s-1.0.jar",
    "sensorhub-driver-kromek-d5-1.0.jar",
    "sensorhub-process-d5-occupancy-1.0.jar",
    "pi4j-core-1.2.jar",
    "jSerialComm-2.11.4.jar",
  ];
  assert.deepEqual(findForbiddenRetiredRuntimeJars(v4522Sample), []);
  assert.deepEqual(findForbiddenRetiredRuntimeJars(v4522Sample, {includeV4522Drivers: true}), [
    "sensorhub-driver-proximity-1.0.jar",
    "sensorhub-driver-zwave-1.0.jar",
    "sensorhub-driver-zwave-door-1.0.jar",
    "sensorhub-driver-tstar-1.0.jar",
    "sensorhub-driver-kromek-d3s-1.0.jar",
    "sensorhub-driver-kromek-d5-1.0.jar",
    "sensorhub-process-d5-occupancy-1.0.jar",
    "pi4j-core-1.2.jar",
    "jSerialComm-2.11.4.jar",
  ]);
});

test("parseNormalZoneHighOrderBlocks inspects Normal zone specifically so DMA32 cannot mask starvation", () => {
  const starvedBuddy = [
    "Node 0, zone    DMA32   1079   3930   3038   2025    809    391    186     25      3      0      0 ",
    "Node 0, zone   Normal   9793   5052   2181    965    461    185     39      1      0      0      0 ",
  ].join("\n");
  assert.equal(parseNormalZoneHighOrderBlocks(starvedBuddy), 1);
  const bad = assessWslGuestMemoryPosture({
    minFreeKbytes: 65536,
    normalHighOrderBlocks: parseNormalZoneHighOrderBlocks(starvedBuddy),
    timerEnabled: "disabled",
  });
  assert.equal(bad.passed, false);
  assert.equal(bad.failures.length, 3);

  const healthyBuddy = [
    "Node 0, zone    DMA32   6960   5631   4457   3422   2298   1608   1071    725    373    222    116 ",
    "Node 0, zone   Normal  17531  18022  14108  10908   7665   4764   2851   1599    702    266     88 ",
  ].join("\n");
  assert.equal(parseNormalZoneHighOrderBlocks(healthyBuddy), 2655);
  const good = assessWslGuestMemoryPosture({
    minFreeKbytes: 131072,
    normalHighOrderBlocks: parseNormalZoneHighOrderBlocks(healthyBuddy),
    timerEnabled: "enabled",
  });
  assert.equal(good.passed, true);
});

test("Unified Admin module selector targets module name element and EML upload targets active EML panel", () => {
  const offlineSrc = readFileSync(resolve("src/offline-lane-adjudication.ts"), "utf8");
  assert.ok(
    offlineSrc.includes('td:first-child p, td:first-child .MuiTypography-body2'),
    "offline-lane-adjudication must match module name element rather than full td containing Subsystems toggle",
  );
  const emlSrc = readFileSync(resolve("src/scenarios/eml-and-ocr.ts"), "utf8");
  assert.ok(
    emlSrc.includes('[id$="-panel-eml"]'),
    "eml-and-ocr must target the active EML tabpanel file input rather than page.locator(file).first()",
  );
});

test("assessIngestBoundaryHardeningContract enforces all v4.5.20 security invariants", () => {
  const baseline = {
    unpairedLaneUploadStatus: 403,
    unpairedMetadataFlagged: true,
    tokenMintStatus: 201,
    tokenPrefixValid: true,
    pairingPayloadValid: true,
    pairedMetadataFlagged: true,
    ownLaneGetStatus: 200,
    bearerIssuedSetCookie: false,
    crossLaneBearerStatus: 403,
    apiEscapeBearerStatus: 403,
    xxeN42EventStatus: 400,
    xxeNotPersisted: true,
    rateLimitStatus: 429,
    retryAfterPresent: true,
    revokedBearerStatus: 401,
    sitemapPolyglotStatus: 400,
    emlEndpointStatus: 200,
    emlLoaded: true,
    emlVerificationMode: "audit-only",
    emlPolicyFlagsPresent: true,
  };
  assert.equal(assessIngestBoundaryHardeningContract(baseline).passed, true);
  assert.equal(
    assessIngestBoundaryHardeningContract({...baseline, emlLoaded: false, emlVerificationMode: ""}).passed,
    true,
  );

  const broken = assessIngestBoundaryHardeningContract({
    ...baseline,
    unpairedLaneUploadStatus: 200,
    bearerIssuedSetCookie: true,
    crossLaneBearerStatus: 200,
    xxeN42EventStatus: 201,
    xxeNotPersisted: false,
    rateLimitStatus: 400,
    retryAfterPresent: false,
    revokedBearerStatus: 200,
    sitemapPolyglotStatus: 200,
    emlVerificationMode: "unknown",
  });
  assert.equal(broken.passed, false);
  assert.ok(broken.failures.length >= 8);
});
