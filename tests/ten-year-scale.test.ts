import assert from "node:assert/strict";
import test from "node:test";
import {deflateRawSync} from "node:zlib";
import type {BrowserHarness} from "../src/browser.js";
import type {SuiteConfig} from "../src/types.js";
import {
  assessCargoUffScaleStatus,
  assessEmlSchemaEvolutionResponse,
  assessHistoricalLaneLatestResponse,
  assessMultiPassVehicleSearchResponse,
  assessPathTraversalProbes,
  assessTenYearArchiveEligibility,
  assessTenYearReportArtifact,
  assessUnauthenticatedStatusMatrix,
  assessUnboundedVehicleSearchResponse,
  buildTenYearMultiYearReportSpecs,
  extractReportPathFromCommandStatus,
  extractRetainedMediaFramePath,
  extractZipEntries,
  findDatastreamForLane,
  hasValidJpegMagic,
  hasValidPdfMagic,
  hasValidTiffMagic,
  hasValidZipMagic,
  normalizeReportBucketPath,
  runTenYearScaleScenario,
  scanSupportBundleZipForSecrets,
  shouldPreservePreIndexedCargoUff,
  TEN_YEAR_HISTORICAL_BANDS,
  type TenYearScaleCheckMetadata,
  type TenYearScaleContext,
} from "../src/ten-year-scale.js";

/** Builds a minimal valid ZIP archive (supporting Stored=0 and Deflate=8, plus data-descriptor mode). */
function buildSyntheticZip(
  entries: Array<{name: string; content: Buffer; method?: 0 | 8; useDataDescriptor?: boolean}>,
): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const method = entry.method ?? 8;
    const payload = method === 8 ? deflateRawSync(entry.content) : entry.content;
    const flags = entry.useDataDescriptor ? 0x0008 : 0x0000;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(0, 14); // crc32 (unused by reader)
    localHeader.writeUInt32LE(entry.useDataDescriptor ? 0 : payload.length, 18);
    localHeader.writeUInt32LE(entry.useDataDescriptor ? 0 : entry.content.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const dataDescriptor = entry.useDataDescriptor ? Buffer.alloc(16) : Buffer.alloc(0);
    if (entry.useDataDescriptor) {
      dataDescriptor.writeUInt32LE(0x08074b50, 0);
      dataDescriptor.writeUInt32LE(0, 4);
      dataDescriptor.writeUInt32LE(payload.length, 8);
      dataDescriptor.writeUInt32LE(entry.content.length, 12);
    }

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(entry.content.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt32LE(offset, 42);

    localChunks.push(localHeader, nameBytes, payload, dataDescriptor);
    centralChunks.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + payload.length + dataDescriptor.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

test("assessTenYearArchiveEligibility activates on >100k observations or >=365d age and rejects fresh fixtures", () => {
  const nowMs = Date.parse("2026-12-03T12:00:00Z");

  const fresh = assessTenYearArchiveEligibility({
    tenYearObservationCount: 250,
    earliestTimestampIso: "2026-12-02T00:00:00Z",
    nowMs,
  });
  assert.equal(fresh.eligible, false);
  assert.equal(fresh.archiveAgeDays, 1);

  const byCount = assessTenYearArchiveEligibility({
    tenYearObservationCount: 150_000,
    earliestTimestampIso: "2026-12-01T00:00:00Z",
    nowMs,
  });
  assert.equal(byCount.eligible, true);

  const byAge = assessTenYearArchiveEligibility({
    tenYearObservationCount: 5_000,
    earliestTimestampIso: "2025-11-01T00:00:00Z",
    nowMs,
  });
  assert.equal(byAge.eligible, true);
  assert.ok((byAge.archiveAgeDays ?? 0) >= 365);
});

test("shouldPreservePreIndexedCargoUff protects >=1000-archive active indexes while preserving fresh reset path", () => {
  const large = shouldPreservePreIndexedCargoUff({
    enabled: true,
    indexedCount: 55_000,
    truncated: false,
  });
  assert.equal(large.preserve, true);
  assert.equal(large.enabled, true);
  assert.equal(large.indexedCount, 55_000);
  assert.equal(large.truncated, false);

  const smallEnabled = shouldPreservePreIndexedCargoUff({
    enabled: true,
    indexedCount: 5,
    truncated: false,
  });
  assert.equal(smallEnabled.preserve, false);
  assert.equal(smallEnabled.enabled, true);

  const disabledLarge = shouldPreservePreIndexedCargoUff({
    enabled: false,
    indexedCount: 55_000,
    truncated: false,
  });
  assert.equal(disabledLarge.preserve, false);

  const altField = shouldPreservePreIndexedCargoUff({
    enabled: true,
    totalIndexed: 12_000,
    truncated: false,
  });
  assert.equal(altField.preserve, true);
  assert.equal(altField.indexedCount, 12_000);
});

test("assessUnboundedVehicleSearchResponse enforces exact limit, truncated=true, totalMatched>=1000, non-empty vehicleIds, and SLA", () => {
  const passes25 = Array.from({length: 25}, (_, i) => ({
    occupancyObsId: `obs-${i}`,
    vehicleId: `EGHU3972${String(100 + i)}`,
  }));

  const passOk = assessUnboundedVehicleSearchResponse(
    200,
    {passes: passes25, truncated: true, totalMatched: 421_000},
    {expectedLimit: 25, durationMs: 415, maxMs: 25_000},
  );
  assert.equal(passOk.passed, true);
  assert.equal(passOk.nonEmptyVehicleIdCount, 25);

  const missingVehicleId = assessUnboundedVehicleSearchResponse(
    200,
    {
      passes: [...passes25.slice(0, 24), {occupancyObsId: "obs-empty", vehicleId: "   "}],
      truncated: true,
      totalMatched: 421_000,
    },
    {expectedLimit: 25, durationMs: 400, maxMs: 25_000},
  );
  assert.equal(missingVehicleId.passed, false);
  assert.equal(missingVehicleId.nonEmptyVehicleIdCount, 24);

  const slowCliff = assessUnboundedVehicleSearchResponse(
    200,
    {passes: passes25, truncated: true, totalMatched: 421_000},
    {expectedLimit: 25, durationMs: 30_000, maxMs: 25_000},
  );
  assert.equal(slowCliff.passed, false);

  const notTruncated = assessUnboundedVehicleSearchResponse(
    200,
    {passes: passes25, truncated: false, totalMatched: 421_000},
    {expectedLimit: 25, durationMs: 400, maxMs: 25_000},
  );
  assert.equal(notTruncated.passed, false);
});

test("assessMultiPassVehicleSearchResponse validates EGHU multi-pass counts and latency", () => {
  const ok = assessMultiPassVehicleSearchResponse(
    200,
    {passes: [{vehicleId: "EGHU3972694"}, {vehicleId: "EGHU3972694"}, {vehicleId: "EGHU3972694"}], totalMatched: 12},
    {minPasses: 3, durationMs: 850, maxMs: 25_000},
  );
  assert.equal(ok.passed, true);

  const tooFew = assessMultiPassVehicleSearchResponse(
    200,
    {passes: [{vehicleId: "EGHU3972694"}], totalMatched: 1},
    {minPasses: 3, durationMs: 200, maxMs: 25_000},
  );
  assert.equal(tooFew.passed, false);
});

test("assessEmlSchemaEvolutionResponse and assessHistoricalLaneLatestResponse enforce HTTP 200, shape, and latency", () => {
  assert.equal(assessEmlSchemaEvolutionResponse(200, {items: [{id: "a"}]}, 250).passed, true);
  assert.equal(assessEmlSchemaEvolutionResponse(500, {message: "ReaderException"}, 120).passed, false);
  assert.equal(assessEmlSchemaEvolutionResponse(200, {items: []}, 3_500).passed, false);

  assert.equal(
    assessHistoricalLaneLatestResponse(200, {items: [{phenomenonTime: "2025-05-01T10:00:00Z"}]}, 95).passed,
    true,
  );
  assert.equal(assessHistoricalLaneLatestResponse(200, {items: []}, 95).passed, false);
  assert.equal(
    assessHistoricalLaneLatestResponse(200, {items: [{phenomenonTime: "2025-05-01T10:00:00Z"}]}, 1_800).passed,
    false,
  );
});

test("findDatastreamForLane matches lane numbers and Lane42 names across UID/name formats", () => {
  const streams = [
    {id: "ds-1", outputName: "occupancy", systemUid: "urn:osh:system:lane:lane-42", name: "Lane42 - Occupancy"},
    {id: "ds-2", outputName: "emlAnalysis", systemUid: "urn:osh:system:lane:lane-50", name: "Lane50 - EML"},
    {id: "ds-3", outputName: "gammaCounts", systemUid: "urn:osh:system:lane:lane-05", name: "Lane05 - Gamma"},
  ];
  assert.equal(findDatastreamForLane(streams, "Lane42", "occupancy")?.id, "ds-1");
  assert.equal(findDatastreamForLane(streams, 50, "emlAnalysis")?.id, "ds-2");
  assert.equal(findDatastreamForLane(streams, 5, "gammaCounts")?.id, "ds-3");
  assert.equal(findDatastreamForLane(streams, 99, "occupancy"), undefined);
});

test("extractRetainedMediaFramePath and binary magic validators verify JPEG, TIFF, PDF, and ZIP headers", () => {
  const path = extractRetainedMediaFramePath({
    mediaSets: [
      {
        assets: [
          {path: "/media/obs1/cam/frame-01.jpg"},
          {path: "/media/obs1/cam/frame-03.jpg"},
        ],
      },
    ],
  });
  assert.equal(path, "media/obs1/cam/frame-03.jpg");

  const validJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3_000)]);
  assert.equal(hasValidJpegMagic(validJpeg), true);
  assert.equal(hasValidJpegMagic(Buffer.from([0xff, 0xd8, 0x00])), false);

  const leTiff = Buffer.concat([Buffer.from([0x49, 0x49, 0x2a, 0x00]), Buffer.alloc(60_000)]);
  const beTiff = Buffer.concat([Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), Buffer.alloc(60_000)]);
  const badTiff = Buffer.concat([Buffer.from("PNG!"), Buffer.alloc(60_000)]);
  assert.equal(hasValidTiffMagic(leTiff), true);
  assert.equal(hasValidTiffMagic(beTiff), true);
  assert.equal(hasValidTiffMagic(badTiff), false);

  assert.equal(hasValidPdfMagic(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200)])), true);
  assert.equal(hasValidPdfMagic(Buffer.from("<html>error</html>")), false);
  assert.equal(hasValidZipMagic(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200)])), true);
});

test("buildTenYearMultiYearReportSpecs produces all 8 multi-year/format specs including empty-vehicleId All Vehicles", () => {
  const specs = buildTenYearMultiYearReportSpecs({
    nowIso: "2026-12-03T12:00:00Z",
    laneUidForLaneReport: "urn:osh:system:lane:lane-01",
  });
  assert.equal(specs.length, 8);
  const allVehicles = specs.find((s) => s.id === "VEHICLE_INCIDENT_JSON_10yr_ALL_VEHICLES");
  assert.ok(allVehicles);
  assert.equal(allVehicles.reportType, "VEHICLE_INCIDENT_JSON");
  const parsedSpec = JSON.parse(allVehicles.laneUID) as {vehicleId: string; matchMode: string};
  assert.equal(parsedSpec.vehicleId, "");
  assert.equal(parsedSpec.matchMode, "is_not_empty");
  assert.equal(allVehicles.maxLatencyMs, 90_000);

  const validAllVehJson = Buffer.from(JSON.stringify({
    reportType: "VEHICLE_INCIDENT",
    passes: [{occupancyObsId: "obs-1", vehicleId: "EGHU3972694"}],
  }) + " ".repeat(120));
  assert.equal(assessTenYearReportArtifact(allVehicles, validAllVehJson, 12_000).passed, true);
  assert.equal(assessTenYearReportArtifact(allVehicles, validAllVehJson, 95_000).passed, false);

  const emptyAllVehJson = Buffer.from(JSON.stringify({passes: []}) + " ".repeat(120));
  assert.equal(assessTenYearReportArtifact(allVehicles, emptyAllVehJson, 5_000).passed, false);

  const pdfSpec = specs.find((s) => s.id === "RDS_SITE_PDF_10yr")!;
  assert.equal(
    assessTenYearReportArtifact(pdfSpec, Buffer.concat([Buffer.from("%PDF-1.5\n"), Buffer.alloc(256)]), 4_000).passed,
    true,
  );
  assert.equal(
    assessTenYearReportArtifact(pdfSpec, Buffer.alloc(256, 0x41), 4_000).passed,
    false,
  );

  const xlsxSpec = specs.find((s) => s.id === "ADJUDICATION_XLSX_1yr")!;
  assert.equal(
    assessTenYearReportArtifact(xlsxSpec, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(256)]), 4_000).passed,
    true,
  );

  assert.equal(
    extractReportPathFromCommandStatus({results: [{data: {reportPath: "reports/rds_10yr.pdf"}}]}),
    "reports/rds_10yr.pdf",
  );
  assert.equal(normalizeReportBucketPath("reports/rds_10yr.pdf"), "/sensorhub/buckets/reports/rds_10yr.pdf");
  assert.equal(normalizeReportBucketPath("rds_10yr.pdf"), "/sensorhub/buckets/reports/rds_10yr.pdf");
  assert.equal(TEN_YEAR_HISTORICAL_BANDS.length, 4);
});

test("pure Node ZIP parser and support bundle secret scanner detect leaks inside deflated and data-descriptor entries", () => {
  const cleanZip = buildSyntheticZip([
    {
      name: "backend/config.redacted.json",
      content: Buffer.from('{"password":"[REDACTED]","ups":{"configured":false}}\n'),
      method: 8,
      useDataDescriptor: true,
    },
    {
      name: "backend/oscar.log",
      content: Buffer.from("INFO OSCAR service started cleanly\n".repeat(40)),
      method: 0,
    },
  ]);

  const entries = extractZipEntries(cleanZip);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.name, "backend/config.redacted.json");
  assert.ok(entries[0]?.content.toString("utf8").includes("[REDACTED]"));

  const cleanScan = scanSupportBundleZipForSecrets(cleanZip, [
    {label: "configured OSCAR_PASSWORD", value: "SyntheticUnitTestPass99!"},
  ]);
  assert.equal(cleanScan.passed, true);
  assert.equal(cleanScan.entryCount, 2);
  assert.equal(cleanScan.findings.length, 0);

  const leakyZip = buildSyntheticZip([
    {
      name: "backend/oscar.log",
      content: Buffer.from("DEBUG leaked SyntheticUnitTestPass99! and POSTGRES_PASSWORD=oops\n"),
      method: 8,
      useDataDescriptor: true,
    },
    {
      name: "backend/key.txt",
      content: Buffer.from("-----BEGIN PRIVATE KEY-----\nabc\n"),
      method: 8,
    },
  ]);
  const leakyScan = scanSupportBundleZipForSecrets(leakyZip, [
    {label: "configured OSCAR_PASSWORD", value: "SyntheticUnitTestPass99!"},
  ]);
  assert.equal(leakyScan.passed, false);
  assert.ok(leakyScan.findings.some((f) => f.markerLabel === "configured OSCAR_PASSWORD"));
  assert.ok(leakyScan.findings.some((f) => f.markerLabel === "POSTGRES_PASSWORD="));
  assert.ok(leakyScan.findings.some((f) => f.markerLabel === "BEGIN PRIVATE KEY"));
  assert.ok(
    leakyScan.findings.every((f) => !f.markerLabel.includes("SyntheticUnitTestPass99!")),
    "findings must never echo raw password values",
  );
});

test("assessCargoUffScaleStatus, assessUnauthenticatedStatusMatrix, and assessPathTraversalProbes fail closed", () => {
  assert.equal(assessCargoUffScaleStatus(200, {enabled: false}, 0).action, "skip");
  assert.equal(assessCargoUffScaleStatus(404, {}, 0).action, "skip");
  assert.equal(assessCargoUffScaleStatus(200, {enabled: false}, 55_000).action, "fail");
  assert.equal(assessCargoUffScaleStatus(200, {enabled: true, indexedCount: 55_000, truncated: true}, 0).action, "fail");
  assert.equal(assessCargoUffScaleStatus(200, {enabled: true, indexedCount: 55_000, truncated: false}, 55_000).action, "run");
  assert.equal(assessCargoUffScaleStatus(200, {enabled: true, indexedCount: 12_000, truncated: false}, 0).action, "run");

  assert.equal(
    assessUnauthenticatedStatusMatrix([
      {path: "/sensorhub/api/systems?limit=1", status: 401},
      {path: "/sensorhub/oscar/diagnostics/ups-status", status: 403},
    ]).passed,
    true,
  );
  assert.equal(
    assessUnauthenticatedStatusMatrix([
      {path: "/sensorhub/api/systems?limit=1", status: 200},
    ]).passed,
    false,
  );

  assert.equal(
    assessPathTraversalProbes([
      {path: "/sensorhub/buckets/videos/..%2F..%2Fetc%2Fpasswd", status: 400, bodyText: "Bad Request"},
      {path: "/sensorhub/buckets/reports/..%2Fconfig.json", status: 404, bodyText: "Not Found"},
    ]).passed,
    true,
  );
  assert.equal(
    assessPathTraversalProbes([
      {path: "/sensorhub/buckets/videos/..%2F..%2Fetc%2Fpasswd", status: 200, bodyText: "root:x:0:0:root:/root:/bin/bash"},
    ]).passed,
    false,
  );
});

function createMockConfig(overrides: Partial<SuiteConfig> = {}): SuiteConfig {
  return {
    profile: "smoke",
    oscarBaseUrl: "https://192.0.2.10",
    oscarUsername: "admin",
    oscarPassword: "SyntheticPassword123!",
    targetHost: "192.0.2.10",
    targetAcknowledgement: "192.0.2.10",
    rpmEmulatorUrl: "http://192.0.2.20:8000",
    rpmEmulatorHost: "192.0.2.20",
    rpmEmulatorAcknowledgement: "",
    rpmLaneMappingAcknowledgement: "",
    testRpmId: "rpm-50",
    testLaneLabel: "Lane50",
    expectedLaneCount: 50,
    expectedCameraCount: 50,
    expectedOnlineLanes: [],
    operationalViewWorkflow: "auto",
    oscarLaneConfigPath: "fixtures/oscar-50-lane-config.csv",
    headless: true,
    metricsIntervalMs: 5_000,
    uiTimeoutMs: 5_000,
    eventTimeoutMs: 10_000,
    extendedOccupancySeconds: 150,
    eventUuidWorkflow: "auto",
    alarmTransferCameraWorkflow: "auto",
    emlWorkflow: "auto",
    spectroscopicWorkflow: "auto",
    vehicleOcrWorkflow: "auto",
    expectedVehicleOcrContainer: "EGHU3972694",
    cargoUffWorkflow: "auto",
    cargoUffSamplesDirectory: "uff-samples",
    trainingSandboxWorkflow: "auto",
    academyWorkflow: "disabled",
    academyMaxSessions: 2,
    academyAgentCheck: false,
    laneWebRelayWorkflow: "auto",
    federationWorkflow: "auto",
    subsystemDiagnosticsWorkflow: "auto",
    storageWorkflow: "disabled",
    storageExpectedRelease: "4.0.4",
    storageBackupWorkflow: "disabled",
    storageBackupMode: "disabled",
    storageTargetAcknowledgement: "",
    restoreTargetAcknowledgement: "",
    restoreDisposableAcknowledgement: "",
    restoreDataLossAcknowledgement: "",
    restorePathsAcknowledgement: "",
    storageDatabaseScope: 4,
    storageHotRetentionDays: 1,
    storageArchiveTimeoutMs: 2_700_000,
    storageProbeTimeoutMs: 1_800_000,
    storageRestoreProbeTimeoutMs: 7_200_000,
    tenYearScaleWorkflow: "auto",
    tenYearVehicleSearchMaxMs: 25_000,
    tenYearReportPollTimeoutMs: 320_000,
    tenYearExpectUffMin: 0,
    tenYearOfflineLaneName: "Lane42",
    tenYearRunMultiYearReports: false,
    windowsStopQuiescenceWorkflow: "disabled",
    windowsStopQuiescenceWindowMs: 20_000,
    resultsRoot: "results",
    scenarioFilter: new Set(["ten-year-scale"]),
    ...overrides,
  };
}

test("runTenYearScaleScenario respects disabled, auto-skip on fresh fixtures, and required fail-closed modes", async () => {
  // 1. Disabled mode skips immediately without opening a browser page
  const disabledOutcomes: Array<{action: string; status: string}> = [];
  const disabledCtx: TenYearScaleContext = {
    config: createMockConfig({tenYearScaleWorkflow: "disabled"}),
    browser: {} as BrowserHarness,
    viewerUrl: (p) => `https://192.0.2.10${p}`,
    goto: async () => 200,
    screenshotOnFailure: async () => "",
    applyLaneEventFilter: async () => {},
    selectMui: async () => {},
    check: async () => undefined,
    skip: (meta) => disabledOutcomes.push({action: meta.action, status: "skipped"}),
    recordOutcome: (meta, _obs, status) => disabledOutcomes.push({action: meta.action, status}),
  };
  await runTenYearScaleScenario(disabledCtx);
  assert.equal(disabledOutcomes.length, 1);
  assert.equal(disabledOutcomes[0]?.status, "skipped");

  // Helper to build a fresh-fixture mock page
  const makeFreshBrowser = () => {
    const mockReq = {
      get: async (url: string) => {
        const body = url.includes("/datastreams")
          ? JSON.stringify({
            items: [{
              id: "occ-1",
              outputName: "occupancy",
              "system@link": {uid: "urn:osh:system:lane:lane-01"},
              phenomenonTime: [new Date(Date.now() - 3_600_000).toISOString(), new Date().toISOString()],
            }],
          })
          : url.includes("/controlstreams")
            ? JSON.stringify({items: []})
            : JSON.stringify({count: 42});
        return {
          status: () => 200,
          ok: () => true,
          text: async () => body,
          body: async () => Buffer.from(body),
          dispose: async () => {},
        };
      },
    };
    const mockPage = {
      context: () => ({request: mockReq}),
      close: async () => {},
    };
    return {
      oscarPage: async () => mockPage,
    } as unknown as BrowserHarness;
  };

  // 2. Auto mode skips cleanly on a fresh fixture
  const autoOutcomes: Array<{meta: TenYearScaleCheckMetadata; status: string; observed: string}> = [];
  await runTenYearScaleScenario({
    ...disabledCtx,
    config: createMockConfig({tenYearScaleWorkflow: "auto"}),
    browser: makeFreshBrowser(),
    skip: (meta, reason) => autoOutcomes.push({meta, status: "skipped", observed: reason}),
    recordOutcome: (meta, observed, status) => autoOutcomes.push({meta, status, observed}),
  });
  assert.equal(autoOutcomes.length, 1);
  assert.equal(autoOutcomes[0]?.status, "skipped");
  assert.match(autoOutcomes[0]?.observed ?? "", /skipped in auto mode/);

  // 3. Required mode fails closed on a fresh fixture
  const reqOutcomes: Array<{meta: TenYearScaleCheckMetadata; status: string; observed: string}> = [];
  await runTenYearScaleScenario({
    ...disabledCtx,
    config: createMockConfig({tenYearScaleWorkflow: "required"}),
    browser: makeFreshBrowser(),
    skip: (meta, reason) => reqOutcomes.push({meta, status: "skipped", observed: reason}),
    recordOutcome: (meta, observed, status) => reqOutcomes.push({meta, status, observed}),
  });
  assert.equal(reqOutcomes.length, 1);
  assert.equal(reqOutcomes[0]?.status, "incorrect");
  assert.match(reqOutcomes[0]?.observed ?? "", /TEN_YEAR_SCALE_WORKFLOW=required/);
});

test("runTenYearScaleScenario executes all 10-year scale API pathways and multi-year reports cleanly against a mocked 10-year target", async () => {
  const validJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3_000, 0x22)]);
  const validTiff = Buffer.concat([Buffer.from([0x49, 0x49, 0x2a, 0x00]), Buffer.alloc(60_000, 0x11)]);
  const validPdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(300, 0x20)]);
  const validXlsx = buildSyntheticZip([
    {name: "xl/workbook.xml", content: Buffer.from("<workbook/>".repeat(20)), method: 8},
  ]);
  const validCsv = Buffer.from("date,totalAlarms,totalOccupancy\n2026-01-01,10,120\n2026-01-02,12,130\n".repeat(4));
  const validAllVehReport = Buffer.from(
    JSON.stringify({
      reportType: "VEHICLE_INCIDENT",
      passes: [
        {occupancyObsId: "obs-1", vehicleId: "EGHU3972694"},
        {occupancyObsId: "obs-2", vehicleId: "MSCU1234565"},
      ],
    }) + " ".repeat(120),
  );
  const validEventJson = Buffer.from(
    JSON.stringify({reportType: "EVENT", records: [{date: "2017-07-15", alarms: 42}]}) + " ".repeat(120),
  );
  const validBundle = buildSyntheticZip([
    {
      name: "backend/config.redacted.json",
      content: Buffer.from('{"password":"[REDACTED]","storageMode":"PARQUET_PRIMARY"}\n'),
      method: 8,
      useDataDescriptor: true,
    },
    {
      name: "backend/oscar.log",
      // Stored log entry ensures compressed archive length exceeds 2048 bytes just like a real support bundle
      content: Buffer.from(
        Array.from({length: 80}, (_, i) => `2026-12-03T12:${String(i % 60).padStart(2, "0")}:00Z INFO lane-${i} healthy seq=${i * 7919}`).join("\n"),
      ),
      method: 0,
      useDataDescriptor: true,
    },
  ]);

  const makeResp = (status: number, payload: string | Buffer) => {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
    return {
      status: () => status,
      ok: () => status >= 200 && status < 300,
      text: async () => buf.toString("utf8"),
      json: async () => JSON.parse(buf.toString("utf8")),
      body: async () => buf,
      dispose: async () => {},
    };
  };

  const datastreams = [
    {id: "ds-occ-01", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-01"}, phenomenonTime: ["2016-12-01T00:00:00Z", "2026-12-03T00:00:00Z"]},
    {id: "ds-occ-05", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-05"}},
    {id: "ds-gam-05", outputName: "gammaCounts", "system@link": {uid: "urn:osh:system:lane:lane-05"}},
    {id: "ds-occ-15", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-15"}},
    {id: "ds-gam-15", outputName: "gammaCounts", "system@link": {uid: "urn:osh:system:lane:lane-15"}},
    {id: "ds-occ-25", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-25"}},
    {id: "ds-gam-25", outputName: "gammaCounts", "system@link": {uid: "urn:osh:system:lane:lane-25"}},
    {id: "ds-occ-35", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-35"}},
    {id: "ds-gam-35", outputName: "gammaCounts", "system@link": {uid: "urn:osh:system:lane:lane-35"}},
    {id: "ds-occ-42", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-42"}},
    {id: "ds-eml-50", outputName: "emlAnalysis", "system@link": {uid: "urn:osh:system:lane:lane-50"}},
  ];

  const reportPayloadByPath = new Map<string, Buffer>([
    ["/sensorhub/buckets/reports/event-10yr.json", validEventJson],
    ["/sensorhub/buckets/reports/lane-1yr.csv", validCsv],
    ["/sensorhub/buckets/reports/rds-1yr.pdf", validPdf],
    ["/sensorhub/buckets/reports/rds-10yr.pdf", validPdf],
    ["/sensorhub/buckets/reports/adj-1yr.xlsx", validXlsx],
    ["/sensorhub/buckets/reports/adj-det-1yr.csv", validCsv],
    ["/sensorhub/buckets/reports/adj-det-10yr.pdf", validPdf],
    ["/sensorhub/buckets/reports/veh-all-10yr.json", validAllVehReport],
  ]);

  let reportCounter = 0;
  const mockReq = {
    get: async (urlStr: string) => {
      const parsed = new URL(urlStr);
      const pathAndQuery = `${parsed.pathname}${parsed.search}`;
      if (parsed.pathname.includes("..") || urlStr.includes("..%2F")) {
        return makeResp(400, "Bad Request");
      }
      if (reportPayloadByPath.has(parsed.pathname)) {
        return makeResp(200, reportPayloadByPath.get(parsed.pathname)!);
      }
      if (parsed.pathname === "/sensorhub/api/datastreams") {
        return makeResp(200, JSON.stringify({items: datastreams}));
      }
      if (parsed.pathname === "/sensorhub/api/controlstreams") {
        return makeResp(200, JSON.stringify({items: [{id: "cs-rep-1", inputName: "requestReport"}]}));
      }
      if (parsed.pathname === "/sensorhub/api/observations/count") {
        return makeResp(200, JSON.stringify({count: 420_000}));
      }
      if (parsed.pathname === "/sensorhub/buckets/adjudication/vehicle-search") {
        const limit = Number(parsed.searchParams.get("limit") || "25");
        const vid = parsed.searchParams.get("vehicleId");
        const matchMode = parsed.searchParams.get("matchMode") || "contains";
        if (vid === "OOLU" || vid === "OLU0") {
          const totalMatched = vid === "OOLU" ? 420 : 210;
          const count = Math.min(limit, totalMatched);
          return makeResp(200, JSON.stringify({
            totalMatched,
            truncated: totalMatched > limit,
            passes: Array.from({length: count}, (_, i) => ({
              occupancyObsId: `${matchMode}-${i}`,
              vehicleId: `OOLU0${String(100000 + i)}`,
              normalizedVehicleId: `OOLU0${String(100000 + i)}`,
            })),
          }));
        }
        if (vid) {
          return makeResp(200, JSON.stringify({
            totalMatched: 9,
            truncated: false,
            passes: Array.from({length: 5}, (_, i) => ({occupancyObsId: `eghu-${i}`, vehicleId: "EGHU3972694"})),
          }));
        }
        return makeResp(200, JSON.stringify({
          totalMatched: 421_000,
          truncated: true,
          passes: Array.from({length: limit}, (_, i) => ({occupancyObsId: `all-${i}`, vehicleId: `EGHU397${1000 + i}`})),
        }));
      }
      if (parsed.pathname === "/sensorhub/api/observations" && pathAndQuery.includes("ds-eml-50")) {
        return makeResp(200, JSON.stringify({items: [{id: "eml-1", result: {decision: "NON_THREAT"}}]}));
      }
      if (parsed.pathname === "/sensorhub/api/observations" && pathAndQuery.includes("bbox=")) {
        if (parsed.searchParams.has("dataStream")) {
          return makeResp(200, JSON.stringify({items: []}));
        }
        return makeResp(200, JSON.stringify({items: [{id: "gps-1"}, {id: "gps-2"}]}));
      }
      if (parsed.pathname === "/sensorhub/api/datastreams/ds-occ-42/observations") {
        return makeResp(200, JSON.stringify({items: [{id: "l42-1", phenomenonTime: "2025-05-01T12:00:00Z"}]}));
      }
      if (/^\/sensorhub\/api\/datastreams\/ds-occ-\d+\/observations$/.test(parsed.pathname)) {
        return makeResp(200, JSON.stringify({items: [{id: "hist-alarm-1"}]}));
      }
      if (/^\/sensorhub\/api\/datastreams\/ds-gam-\d+\/observations$/.test(parsed.pathname)) {
        return makeResp(200, JSON.stringify({items: [{id: "gam-1"}, {id: "gam-2"}]}));
      }
      if (parsed.pathname === "/sensorhub/buckets/videos/media/hist-alarm-1") {
        return makeResp(200, JSON.stringify({
          mediaSets: [{assets: [{path: "media/hist-alarm-1/cam1/frame-03.jpg"}]}],
        }));
      }
      if (parsed.pathname === "/sensorhub/buckets/videos/media/hist-alarm-1/cam1/frame-03.jpg") {
        return makeResp(200, validJpeg);
      }
      if (parsed.pathname === "/sensorhub/buckets/dailyfiles/dailyfile-slice") {
        const laneUid = parsed.searchParams.get("laneUid") ?? "";
        if (!/^urn:osh:system:lane:lane-\d{2}$/.test(laneUid)) {
          return makeResp(200, "HEADER_ONLY");
        }
        return makeResp(200, "GB,2021-07-15T00:00:00Z,105,12\n");
      }
      if (parsed.pathname === "/sensorhub/oscar/extensions/uff/active") {
        return makeResp(200, JSON.stringify({enabled: true, indexedCount: 55_000, truncated: false}));
      }
      if (parsed.pathname === "/sensorhub/oscar/extensions/uff/search") {
        return makeResp(200, JSON.stringify({matches: [{uffUuid: "uff-uuid-1", containerId: "EGHU3972694"}]}));
      }
      if (parsed.pathname === "/sensorhub/oscar/extensions/uff/case") {
        return makeResp(200, JSON.stringify({xrayFiles: [{entryPath: "scan/xray_high.tiff"}]}));
      }
      if (parsed.pathname === "/sensorhub/oscar/extensions/uff/entry") {
        return makeResp(200, validTiff);
      }
      if (parsed.pathname === "/sensorhub/buckets/reports/support-bundle") {
        return makeResp(200, validBundle);
      }
      if (parsed.pathname === "/sensorhub/oscar/diagnostics/ups-status") {
        return makeResp(200, JSON.stringify({configured: false, status: "UNCONFIGURED"}));
      }
      if (parsed.pathname === "/sensorhub/oscar/diagnostics/tls-status") {
        return makeResp(200, JSON.stringify({downloadAvailable: true}));
      }
      return makeResp(404, "Not Found");
    },
    post: async (_urlStr: string, opts?: {data?: {parameters?: {reportType?: string; startDateTime?: string}}}) => {
      reportCounter++;
      const rt = opts?.data?.parameters?.reportType ?? "";
      const is10yr = (opts?.data?.parameters?.startDateTime ?? "").startsWith("2016");
      const pathByType: Record<string, string> = {
        EVENT_JSON: "reports/event-10yr.json",
        LANE_CSV: "reports/lane-1yr.csv",
        RDS_SITE: is10yr ? "reports/rds-10yr.pdf" : "reports/rds-1yr.pdf",
        ADJUDICATION_XLSX: "reports/adj-1yr.xlsx",
        ADJUDICATION_DETAILS_CSV: "reports/adj-det-1yr.csv",
        ADJUDICATION_DETAILS: "reports/adj-det-10yr.pdf",
        VEHICLE_INCIDENT_JSON: "reports/veh-all-10yr.json",
      };
      return makeResp(200, JSON.stringify({
        "command@id": `cmd-${reportCounter}`,
        statusCode: "COMPLETED",
        results: [{data: {reportPath: pathByType[rt] ?? "reports/unknown.bin"}}],
      }));
    },
  };

  const mockPage = {
    context: () => ({request: mockReq}),
    locator: (selector: string) => ({
      first: () => ({
        waitFor: async () => {
          if (selector === ".MuiDataGrid-root") return;
          throw new Error("no selectable offline row in unit test mock");
        },
      }),
    }),
    route: async () => {},
    unroute: async () => {},
    close: async () => {},
  };

  const mockBrowser = {
    oscarPage: async () => mockPage,
    unauthenticatedOscarGet: async () => ({status: 401, cacheControl: "no-store"}),
  } as unknown as BrowserHarness;

  const outcomes: Array<{category: string; action: string; status: string; observed: string}> = [];
  await runTenYearScaleScenario({
    config: createMockConfig({
      tenYearScaleWorkflow: "required",
      tenYearExpectUffMin: 55_000,
      tenYearRunMultiYearReports: true,
    }),
    browser: mockBrowser,
    viewerUrl: (p) => `https://192.0.2.10${p}`,
    goto: async () => 200,
    screenshotOnFailure: async () => "",
    applyLaneEventFilter: async () => {
      throw new Error("no UI grid in mocked unit run");
    },
    selectMui: async () => {},
    check: async (meta, probe) => {
      const res = await probe();
      outcomes.push({
        category: meta.category,
        action: meta.action,
        status: res.passed ? "correct" : "incorrect",
        observed: res.observed,
      });
      return res.value;
    },
    skip: (meta, reason) => outcomes.push({category: meta.category, action: meta.action, status: "skipped", observed: reason}),
    recordOutcome: (meta, observed, status) => outcomes.push({category: meta.category, action: meta.action, status, observed}),
  });

  const failed = outcomes.filter((o) => o.status === "incorrect");
  assert.deepEqual(failed, [], `Expected zero failed outcomes, got: ${JSON.stringify(failed)}`);
  const passedCount = outcomes.filter((o) => o.status === "correct").length;
  // 1 activation + 3 vehicle-search (exact/wildcard + adversarial OOLU/OLU0/burst) + 1 eml + 1 lane42 + 4 decade bands + 1 alarm count + 1 spatial + 8 reports + 1 uff + 1 support bundle + 1 security = 23 correct checks (+ 1 cleanly skipped UI check)
  assert.equal(passedCount, 23);
  assert.equal(outcomes.filter((o) => o.status === "skipped").length, 1);
  assert.equal(reportCounter, 8);
});

test("runTenYearScaleScenario Check #12 verifies Bulk Adjudication 0-of-1 progress + Cancel abort and fails on 0-of-0 regressions", async () => {
  const runOfflineUiWithProgress = async (progressLabel: string, cancelEnabledDuringRun: boolean) => {
    let running = false;
    let cancelled = false;
    let closed = false;
    let unrouted = false;
    const mockReq = {
      get: async (urlStr: string) => {
        const parsed = new URL(urlStr);
        const make = (status: number, body: string) => ({
          status: () => status,
          ok: () => status >= 200 && status < 300,
          text: async () => body,
          json: async () => JSON.parse(body),
          body: async () => Buffer.from(body),
          dispose: async () => {},
        });
        if (parsed.pathname === "/sensorhub/api/datastreams") {
          return make(200, JSON.stringify({
            items: [
              {id: "ds-occ-42", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-42"}, phenomenonTime: ["2017-01-01T00:00:00Z", "2025-05-01T00:00:00Z"]},
            ],
          }));
        }
        if (parsed.pathname === "/sensorhub/api/controlstreams") return make(200, JSON.stringify({items: []}));
        if (parsed.pathname === "/sensorhub/api/observations/count") return make(200, JSON.stringify({count: 250_000}));
        return make(404, "Not Found");
      },
    };

    const dialogMock = {
      waitFor: async (opts?: {state?: string}) => {
        if (opts?.state === "hidden" && !closed) throw new Error("dialog stayed open");
      },
      getByRole: (_role: string, opts?: {name?: string | RegExp}) => {
        const name = String(opts?.name ?? "");
        if (name === "Adjudicate 1") {
          return {
            isDisabled: async () => true,
            click: async () => { running = true; },
          };
        }
        if (name === "Cancel") {
          return {
            isEnabled: async () => (running ? cancelEnabledDuringRun : true),
            click: async () => { cancelled = true; running = false; },
          };
        }
        if (name === "Close") {
          return {
            isVisible: async () => cancelled,
            waitFor: async () => {
              if (!cancelled) throw new Error("Close never appeared");
            },
            click: async () => { closed = true; },
          };
        }
        throw new Error(`Unexpected dialog button: ${name}`);
      },
      getByTestId: (id: string) => {
        if (id === "bulk-adjudication-progress") {
          return {
            count: async () => (running ? 1 : 0),
            isVisible: async () => running,
            innerText: async () => progressLabel,
          };
        }
        throw new Error(`Unexpected testId: ${id}`);
      },
    };

    const mockPage = {
      context: () => ({request: mockReq}),
      locator: () => ({
        first: () => ({
          waitFor: async () => {},
          check: async () => {},
        }),
      }),
      getByRole: (role: string, opts?: {name?: string | RegExp}) => {
        if (role === "button" && /Adjudicate 1 selected/i.test(String(opts?.name ?? ""))) {
          return {
            first: () => ({
              waitFor: async () => {},
              click: async () => {},
            }),
          };
        }
        if (role === "dialog") return dialogMock;
        throw new Error(`Unexpected role ${role}`);
      },
      route: async () => {},
      unroute: async () => { unrouted = true; },
      close: async () => {},
    };

    const uiOutcomes: Array<{status: string; observed: string}> = [];
    await runTenYearScaleScenario({
      config: createMockConfig({
        tenYearScaleWorkflow: "required",
        tenYearRunMultiYearReports: false,
      }),
      browser: {
        oscarPage: async () => mockPage,
        unauthenticatedOscarGet: async () => ({status: 401, cacheControl: ""}),
      } as unknown as BrowserHarness,
      viewerUrl: (p) => `https://192.0.2.10${p}`,
      goto: async () => 200,
      screenshotOnFailure: async () => "evidence/fail.png",
      applyLaneEventFilter: async () => {},
      selectMui: async () => {},
      check: async () => undefined,
      skip: () => {},
      recordOutcome: (meta, observed, status) => {
        if (meta.category === "ui-resilience") uiOutcomes.push({status, observed});
      },
    });
    return {uiOutcomes, unrouted, closed};
  };

  const healthy = await runOfflineUiWithProgress("Completed 0 of 1", true);
  assert.equal(healthy.uiOutcomes.length, 1);
  assert.equal(healthy.uiOutcomes[0]?.status, "correct");
  assert.equal(healthy.unrouted, true);
  assert.equal(healthy.closed, true);

  const stuckZeroOfZero = await runOfflineUiWithProgress("Completed 0 of 0", false);
  assert.equal(stuckZeroOfZero.uiOutcomes.length, 1);
  assert.equal(stuckZeroOfZero.uiOutcomes[0]?.status, "incorrect");
  assert.equal(stuckZeroOfZero.unrouted, true);
});

test("runTenYearScaleScenario Check #12 falls back to Event Log Unadjudicated filter when Page 0 rows are already adjudicated (0 skips)", async () => {
  const runFallbackScenario = async (mode: "candidate-unadjudicated" | "non-reserved-unadjudicated") => {
    let running = false;
    let cancelled = false;
    let closed = false;
    let unrouted = false;
    let dialogOpen = false;
    let appliedUnadjudicated = false;
    let activeLaneFilter = "";
    let activeLaneOperator = "Equals";
    const comboboxValues: string[] = ["Match ALL (AND)"];
    let pendingBoxIdx = -1;

    const mockReq = {
      get: async (urlStr: string) => {
        const parsed = new URL(urlStr);
        const make = (status: number, body: string) => ({
          status: () => status,
          ok: () => status >= 200 && status < 300,
          text: async () => body,
          json: async () => JSON.parse(body),
          body: async () => Buffer.from(body),
          dispose: async () => {},
        });
        if (parsed.pathname === "/sensorhub/api/datastreams") {
          return make(200, JSON.stringify({
            items: [
              {id: "ds-occ-42", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-42"}, phenomenonTime: ["2017-01-01T00:00:00Z", "2025-05-01T00:00:00Z"]},
            ],
          }));
        }
        if (parsed.pathname === "/sensorhub/api/controlstreams") return make(200, JSON.stringify({items: []}));
        if (parsed.pathname === "/sensorhub/api/observations/count") return make(200, JSON.stringify({count: 250_000}));
        return make(404, "Not Found");
      },
    };

    const rowVisibleNow = (): boolean => {
      if (!appliedUnadjudicated) return false;
      if (mode === "candidate-unadjudicated") {
        return activeLaneOperator === "Equals" && activeLaneFilter === "Lane42";
      }
      return activeLaneOperator === "Does not equal" && activeLaneFilter === "Lane50";
    };

    const filterDialogMock = {
      waitFor: async (opts?: {state?: string}) => {
        if (opts?.state === "hidden" && dialogOpen) throw new Error("filter dialog still open");
      },
      isVisible: async () => dialogOpen,
      getByRole: (role: string, opts?: {name?: string | RegExp}) => {
        const name = String(opts?.name ?? "");
        if (role === "combobox") {
          return {
            nth: (idx: number) => ({
              click: async () => { pendingBoxIdx = idx; },
              innerText: async () => comboboxValues[idx] ?? "",
            }),
          };
        }
        if (role === "button" && /clear all/i.test(name)) {
          return {
            click: async () => {
              comboboxValues.length = 1;
              activeLaneFilter = "";
              activeLaneOperator = "Equals";
              appliedUnadjudicated = false;
            },
          };
        }
        if (role === "button" && /add condition/i.test(name)) {
          return {
            click: async () => {
              comboboxValues.push("Status", "Is any of", "");
            },
          };
        }
        if (role === "button" && /apply filters/i.test(name)) {
          return {
            click: async () => {
              appliedUnadjudicated = comboboxValues.includes("Adjudicated") && comboboxValues.includes("Is empty");
              const laneIdx = comboboxValues.indexOf("Lane ID");
              if (laneIdx >= 0) {
                activeLaneOperator = comboboxValues[laneIdx + 1] ?? "Equals";
                activeLaneFilter = comboboxValues[laneIdx + 2] ?? "";
              }
              dialogOpen = false;
            },
          };
        }
        if (role === "button" && /cancel|close/i.test(name)) {
          return {first: () => ({click: async () => { dialogOpen = false; }})};
        }
        throw new Error(`Unexpected filter dialog role=${role} name=${name}`);
      },
    };

    const bulkDialogMock = {
      waitFor: async (opts?: {state?: string}) => {
        if (opts?.state === "hidden" && !closed) throw new Error("bulk dialog stayed open");
      },
      getByRole: (_role: string, opts?: {name?: string | RegExp}) => {
        const name = String(opts?.name ?? "");
        if (name === "Adjudicate 1") return {isDisabled: async () => true, click: async () => { running = true; }};
        if (name === "Cancel") return {isEnabled: async () => true, click: async () => { cancelled = true; running = false; }};
        if (name === "Close") return {isVisible: async () => cancelled, waitFor: async () => {}, click: async () => { closed = true; }};
        throw new Error(`Unexpected bulk dialog button: ${name}`);
      },
      getByTestId: () => ({
        count: async () => (running ? 1 : 0),
        isVisible: async () => running,
        innerText: async () => "Completed 0 of 1",
      }),
    };

    const mockPage = {
      context: () => ({request: mockReq}),
      locator: (selector: string) => ({
        first: () => ({
          waitFor: async () => {
            if (selector === ".MuiDataGrid-root") return;
            if (!rowVisibleNow()) throw new Error("no enabled checkbox visible yet");
          },
          check: async () => {
            if (!rowVisibleNow()) throw new Error("cannot check absent row");
          },
        }),
      }),
      getByRole: (role: string, opts?: {name?: string | RegExp}) => {
        const name = String(opts?.name ?? "");
        if (role === "button" && /advanced filters/i.test(name)) {
          return {first: () => ({click: async () => { dialogOpen = true; }})};
        }
        if (role === "dialog" && /advanced filters/i.test(name)) return filterDialogMock;
        if (role === "dialog" && /bulk adjudication/i.test(name)) return bulkDialogMock;
        if (role === "option") {
          return {
            click: async () => {
              if (pendingBoxIdx >= 0) {
                comboboxValues[pendingBoxIdx] = name;
                if (name === "Lane ID") comboboxValues[pendingBoxIdx + 1] = "Equals";
              }
            },
          };
        }
        if (role === "listbox") return {isVisible: async () => false};
        if (role === "button" && /Adjudicate 1 selected/i.test(name)) {
          return {first: () => ({waitFor: async () => {}, click: async () => {}})};
        }
        throw new Error(`Unexpected page role=${role} name=${name}`);
      },
      keyboard: {press: async () => {}},
      route: async () => {},
      unroute: async () => { unrouted = true; },
      close: async () => {},
    };

    const uiOutcomes: Array<{status: string; observed: string}> = [];
    const skips: string[] = [];
    await runTenYearScaleScenario({
      config: createMockConfig({
        tenYearScaleWorkflow: "required",
        tenYearRunMultiYearReports: false,
      }),
      browser: {
        oscarPage: async () => mockPage,
        unauthenticatedOscarGet: async () => ({status: 401, cacheControl: ""}),
      } as unknown as BrowserHarness,
      viewerUrl: (p) => `https://192.0.2.10${p}`,
      goto: async () => 200,
      screenshotOnFailure: async () => "",
      applyLaneEventFilter: async () => {
        // Simulate Page 0 already adjudicated on initial pass
        appliedUnadjudicated = false;
      },
      selectMui: async () => {},
      check: async () => undefined,
      skip: (meta, reason) => {
        if (meta.category === "ui-resilience") skips.push(reason);
      },
      recordOutcome: (meta, observed, status) => {
        if (meta.category === "ui-resilience") uiOutcomes.push({status, observed});
      },
    });
    return {uiOutcomes, skips, unrouted, closed};
  };

  const cand = await runFallbackScenario("candidate-unadjudicated");
  assert.deepEqual(cand.skips, []);
  assert.equal(cand.uiOutcomes.length, 1);
  assert.equal(cand.uiOutcomes[0]?.status, "correct");
  assert.equal(cand.unrouted, true);
  assert.equal(cand.closed, true);

  const nonReserved = await runFallbackScenario("non-reserved-unadjudicated");
  assert.deepEqual(nonReserved.skips, []);
  assert.equal(nonReserved.uiOutcomes.length, 1);
  assert.equal(nonReserved.uiOutcomes[0]?.status, "correct");
  assert.match(nonReserved.uiOutcomes[0]?.observed ?? "", /non-Lane50/);
  assert.equal(nonReserved.unrouted, true);
  assert.equal(nonReserved.closed, true);
});
