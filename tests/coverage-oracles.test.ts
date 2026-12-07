import assert from "node:assert/strict";
import {resolve} from "node:path";
import test from "node:test";
import {
  assessDashboardLoadAndNextPageLatency,
  assessDashboardWidgetCustomization,
  assessEventLogBackwardPaginationAndScaling,
  assessEventLogOnDemandUpSet,
  assessLaneViewStatusTableFaults,
  assessLiveHlsWanResilience,
  assessLiveVideoStartupAndAdvance,
  assessMapPopupLaneNavigation,
  assessMultiCameraFeedCycle,
  assessViewerCachePolicy,
  canonicalAlarmTransferDocumentJson,
  DASHBOARD_COUNT_QUERY_MAX_MS,
  DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS,
  DASHBOARD_INITIAL_FIRST_ROW_MAX_MS,
  DASHBOARD_NEXT_PAGE_MAX_MS,
  EVENT_LOG_BACKWARD_10X_MAX_MS,
  EVENT_LOG_DEEP_OFFSET_MAX_MS,
  EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS,
  EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS,
  EVENT_LOG_UPSET_EXPAND_MAX_MS,
  importedAlarmChartsRendered,
  LIVE_HLS_MIN_PLAYLIST_SEGMENTS,
  LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
  LIVE_VIDEO_MAX_STARTUP_MS,
  liveLaneTelemetryChartsAdvancing,
  liveLaneTelemetryChartsRendered,
  MAX_MASTER_PLAYLIST_404_RETRIES,
  normalizeHlsStreamKey,
  operationalViewScopePair,
  parseLiveHlsManifestSegments,
  parseLiveHlsMasterVariants,
  scopedUuidOperationalViewChecksEnabled,
  WAN_VIDEO_MAX_STARTUP_MS,
} from "../src/coverage-oracles.js";
import {loadLaneConfigOracle, type LaneConfigOracle} from "../src/lane-config.js";

test("cache policy accepts private immutable assets and a non-cacheable protected error", () => {
  const result = assessViewerCachePolicy({
    authenticatedAsset: {
      status: 200,
      cacheControl: "private, max-age=31536000, immutable",
    },
    serviceWorker: {status: 200, cacheControl: "no-cache"},
    unauthenticatedAsset: {status: 401, cacheControl: ""},
  });

  assert.deepEqual(result, {
    authenticatedAssetValid: true,
    serviceWorkerValid: true,
    unauthenticatedAssetProtected: true,
    unauthenticatedAssetNotCacheable: true,
    passed: true,
  });
});

test("cache policy rejects public or long-lived authentication errors", () => {
  for (const cacheControl of [
    "private, max-age=31536000, immutable",
    "public, no-cache",
    "s-maxage=60",
  ]) {
    const result = assessViewerCachePolicy({
      authenticatedAsset: {status: 200, cacheControl: "private, max-age=31536000, immutable"},
      serviceWorker: {status: 200, cacheControl: "no-cache"},
      unauthenticatedAsset: {status: 401, cacheControl},
    });
    assert.equal(result.unauthenticatedAssetNotCacheable, false, cacheControl);
    assert.equal(result.passed, false, cacheControl);
  }

  const unprotected = assessViewerCachePolicy({
    authenticatedAsset: {status: 200, cacheControl: "private, max-age=31536000, immutable"},
    serviceWorker: {status: 200, cacheControl: "no-cache"},
    unauthenticatedAsset: {status: 200, cacheControl: "no-cache"},
  });
  assert.equal(unprotected.unauthenticatedAssetProtected, false);
  assert.equal(unprotected.passed, false);
});

test("operational-view probe chooses a real member view and a populated non-member view", () => {
  const oracle = loadLaneConfigOracle(resolve("fixtures/oscar-50-lane-config.csv"));
  assert.deepEqual(operationalViewScopePair(oracle, "Lane50"), {
    assignedView: "pedestrian",
    nonMemberView: "east-gate",
  });
  assert.deepEqual(operationalViewScopePair(oracle, "Lane01"), {
    assignedView: "east-gate",
    nonMemberView: "west-gate",
  });
});

test("operational-view probe rejects missing lanes and an oracle without a non-member scope", () => {
  const oracle = loadLaneConfigOracle(resolve("fixtures/oscar-50-lane-config.csv"));
  assert.throws(() => operationalViewScopePair(oracle, "Lane99"), /does not contain Lane99/);

  const oneViewOracle: LaneConfigOracle = {
    path: "fixture.csv",
    sha256: "fixture",
    lanes: [{name: "Lane01", uniqueId: "lane-01", operationalViews: ["east-gate"]}],
    lanesByView: new Map([["east-gate", ["Lane01"]]]),
  };
  assert.throws(
    () => operationalViewScopePair(oneViewOracle, "Lane01"),
    /no non-member operational view/,
  );
});

test("scoped UUID checks skip only disabled or auto-detected legacy view workflows", () => {
  assert.equal(scopedUuidOperationalViewChecksEnabled("disabled", true), false);
  assert.equal(scopedUuidOperationalViewChecksEnabled("auto", false), false);
  assert.equal(scopedUuidOperationalViewChecksEnabled("auto", true), true);
  assert.equal(scopedUuidOperationalViewChecksEnabled("required", false), true);
});

test("imported chart oracle requires the expected series color on each visible canvas", () => {
  const gamma = {
    width: 640, height: 320, clientWidth: 640, clientHeight: 320,
    gammaPlotPixels: 40, neutronPlotPixels: 0,
  };
  const neutron = {...gamma, gammaPlotPixels: 0, neutronPlotPixels: 30};
  const legendOnly = {...gamma, gammaPlotPixels: 0};
  assert.equal(importedAlarmChartsRendered(["gamma", "neutron"], [gamma, neutron]), true);
  assert.equal(importedAlarmChartsRendered(["gamma", "neutron"], [gamma]), false);
  assert.equal(importedAlarmChartsRendered(["gamma"], [legendOnly]), false);
  assert.equal(importedAlarmChartsRendered(["gamma", "neutron"], [neutron, gamma]), false);
  assert.equal(importedAlarmChartsRendered([], []), false);
});

test("live lane chart oracle requires painted Gamma and Neutron series, not empty canvases", () => {
  const gamma = {
    width: 640, height: 320, clientWidth: 640, clientHeight: 320,
    gammaPlotPixels: 40, neutronPlotPixels: 0,
  };
  const neutron = {...gamma, gammaPlotPixels: 0, neutronPlotPixels: 30};
  assert.equal(liveLaneTelemetryChartsRendered(gamma, neutron), true);
  assert.equal(liveLaneTelemetryChartsRendered({...gamma, gammaPlotPixels: 0}, neutron), false);
  assert.equal(liveLaneTelemetryChartsRendered(gamma, {...neutron, neutronPlotPixels: 0}), false);
  assert.equal(liveLaneTelemetryChartsRendered({...gamma, clientWidth: 0}, neutron), false);
});

test("canonical alarm document comparison ignores export-only QR metadata", () => {
  const canonical = {
    payload: {schema: "org.oscar.alarm-transfer", event: {observationId: "event-1"}},
    integrity: {algorithm: "SHA-256", digest: "abc"},
    transport: "OSCAR-ALARM:1:payload/digest",
  };
  assert.equal(
    canonicalAlarmTransferDocumentJson({...canonical, qrCharacters: 1170, qrFits: true}),
    canonicalAlarmTransferDocumentJson(canonical),
  );
  assert.notEqual(
    canonicalAlarmTransferDocumentJson(canonical),
    canonicalAlarmTransferDocumentJson({...canonical, transport: `${canonical.transport}-changed`}),
  );
  assert.throws(
    () => canonicalAlarmTransferDocumentJson({payload: canonical.payload}),
    /missing payload, integrity, or transport/,
  );
});

test("liveLaneTelemetryChartsAdvancing requires both Gamma and Neutron canvas digests to advance over time", () => {
  const initialGamma = {
    width: 640, height: 320, clientWidth: 640, clientHeight: 320,
    gammaPlotPixels: 40, neutronPlotPixels: 0, canvasDigest: "a1b2c3d4",
  };
  const initialNeutron = {
    width: 640, height: 320, clientWidth: 640, clientHeight: 320,
    gammaPlotPixels: 0, neutronPlotPixels: 30, canvasDigest: "11223344",
  };
  const nextGamma = {...initialGamma, gammaPlotPixels: 44, canvasDigest: "a1b2c3ff"};
  const nextNeutron = {...initialNeutron, neutronPlotPixels: 33, canvasDigest: "11223399"};

  assert.equal(
    liveLaneTelemetryChartsAdvancing(
      {gamma: initialGamma, neutron: initialNeutron},
      {gamma: nextGamma, neutron: nextNeutron},
    ),
    true,
  );
  // Frozen Gamma chart (same digest) fails
  assert.equal(
    liveLaneTelemetryChartsAdvancing(
      {gamma: initialGamma, neutron: initialNeutron},
      {gamma: initialGamma, neutron: nextNeutron},
    ),
    false,
  );
  // Frozen Neutron chart (same digest) fails
  assert.equal(
    liveLaneTelemetryChartsAdvancing(
      {gamma: initialGamma, neutron: initialNeutron},
      {gamma: nextGamma, neutron: initialNeutron},
    ),
    false,
  );
});

test("assessLiveVideoStartupAndAdvance enforces bounded cold startup latency, master.m3u8 404 budget, and active playback", () => {
  assert.equal(LIVE_VIDEO_MAX_STARTUP_MS, 5_000);
  assert.equal(LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS, 8_000);
  assert.equal(WAN_VIDEO_MAX_STARTUP_MS, 6_000);
  assert.equal(MAX_MASTER_PLAYLIST_404_RETRIES, 2);

  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: false,
      advanced: true,
      startupMs: 850,
    }),
    true,
  );
  // Exact inclusive startup and master.m3u8 404 retry boundaries pass
  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: false,
      advanced: true,
      startupMs: LIVE_VIDEO_MAX_STARTUP_MS,
      master404Count: MAX_MASTER_PLAYLIST_404_RETRIES,
    }),
    true,
  );
  // Startup regression (e.g. liveSyncDurationCount=3 or multi-second holdback) fails against LIVE_VIDEO_MAX_STARTUP_MS
  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: false,
      advanced: true,
      startupMs: LIVE_VIDEO_MAX_STARTUP_MS + 1,
    }),
    false,
  );
  // Multi-second master.m3u8 404 holdback storm fails even if playback later starts
  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: false,
      advanced: true,
      startupMs: 1_200,
      master404Count: MAX_MASTER_PLAYLIST_404_RETRIES + 1,
    }),
    false,
  );
  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: false,
      advanced: true,
      startupMs: 1_200,
      master404Count: -1,
    }),
    false,
  );
  // Cold multi-camera / multi-lane switch allows LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS
  assert.equal(
    assessLiveVideoStartupAndAdvance(
      {
        readyState: 4,
        width: 640,
        height: 480,
        paused: false,
        advanced: true,
        startupMs: 7_500,
      },
      LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
    ),
    true,
  );
  assert.equal(
    assessLiveVideoStartupAndAdvance(
      {
        readyState: 4,
        width: 640,
        height: 480,
        paused: false,
        advanced: true,
        startupMs: LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS + 1,
      },
      LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
    ),
    false,
  );
  assert.equal(
    assessLiveVideoStartupAndAdvance({
      readyState: 4,
      width: 640,
      height: 480,
      paused: true,
      advanced: true,
      startupMs: 500,
    }),
    false,
  );
});

test("assessMultiCameraFeedCycle validates 3-camera lanes (emulator + 2 Axis streams) with distinct manifests", () => {
  const feeds = [
    {index: 0, m3u8Url: "https://host/live/cam0/index.m3u8", readyState: 4, width: 1280, height: 720, advanced: true},
    {index: 1, m3u8Url: "https://host/live/cam1/index.m3u8", readyState: 4, width: 640, height: 480, advanced: true},
    {index: 2, m3u8Url: "https://host/live/cam2/index.m3u8", readyState: 4, width: 1920, height: 1080, advanced: true},
  ];
  assert.equal(assessMultiCameraFeedCycle(3, feeds), true);
  // Duplicate manifest URL fails
  assert.equal(
    assessMultiCameraFeedCycle(3, [
      feeds[0]!,
      {...feeds[1]!, m3u8Url: feeds[0]!.m3u8Url},
      feeds[2]!,
    ]),
    false,
  );
  // Stalled camera fails
  assert.equal(
    assessMultiCameraFeedCycle(3, [
      feeds[0]!,
      feeds[1]!,
      {...feeds[2]!, advanced: false},
    ]),
    false,
  );
});

test("assessDashboardWidgetCustomization and assessLaneViewStatusTableFaults validate widget state and fault rows", () => {
  assert.equal(
    assessDashboardWidgetCustomization({
      initialAllVisible: true,
      laneStatusHiddenInDom: true,
      storedWhenLaneStatusHidden: {laneStatus: false, eventTable: true, quickView: true},
      allHiddenResetPromptVisible: true,
      restoredAfterResetInDom: true,
      storedAfterReset: {laneStatus: true, eventTable: true, quickView: true},
    }),
    true,
  );
  assert.equal(
    assessDashboardWidgetCustomization({
      initialAllVisible: true,
      laneStatusHiddenInDom: true,
      storedWhenLaneStatusHidden: {laneStatus: true, eventTable: true, quickView: true},
      allHiddenResetPromptVisible: true,
      restoredAfterResetInDom: true,
      storedAfterReset: {laneStatus: true, eventTable: true, quickView: true},
    }),
    false,
  );
  // OSCAR v4.1.0+ collapsed-by-default Lane Status exception strip
  assert.equal(
    assessDashboardWidgetCustomization({
      initialAllVisible: false,
      defaultLaneStatusCollapsed: true,
      collapsedStripVisibleInitially: true,
      expandedAfterClick: true,
      collapsedStripVisibleAfterReset: true,
      laneStatusHiddenInDom: true,
      storedWhenLaneStatusHidden: {laneStatus: false, eventTable: true, quickView: true},
      allHiddenResetPromptVisible: true,
      restoredAfterResetInDom: true,
      storedAfterReset: {laneStatus: false, eventTable: true, quickView: true},
    }),
    true,
  );
  assert.equal(
    assessDashboardWidgetCustomization({
      initialAllVisible: false,
      defaultLaneStatusCollapsed: true,
      collapsedStripVisibleInitially: true,
      expandedAfterClick: false,
      collapsedStripVisibleAfterReset: true,
      laneStatusHiddenInDom: true,
      storedWhenLaneStatusHidden: {laneStatus: false, eventTable: true, quickView: true},
      allHiddenResetPromptVisible: true,
      restoredAfterResetInDom: true,
      storedAfterReset: {laneStatus: false, eventTable: true, quickView: true},
    }),
    false,
  );

  const expectedFaults = [
    "Fault - Gamma High",
    "Fault - Gamma Low",
    "Fault - Neutron High",
    "Tamper",
  ];
  const validRows = [
    {status: "Fault — Gamma High", timestamp: "11/8/2026, 11:30:01 PM"},
    {status: "Fault - Gamma Low", timestamp: "11/8/2026, 11:30:15 PM"},
    {status: "Fault — Neutron High", timestamp: "11/8/2026, 11:30:30 PM"},
    {status: "Tamper", timestamp: "11/8/2026, 11:30:45 PM"},
  ];
  assert.equal(assessLaneViewStatusTableFaults(validRows, expectedFaults), true);
  assert.equal(
    assessLaneViewStatusTableFaults(
      [{status: "Tamper", timestamp: "Invalid Date"}, ...validRows.slice(0, 3)],
      expectedFaults,
    ),
    false,
  );
});

test("assessDashboardLoadAndNextPageLatency enforces Dashboard load, datastreams, count, and Next-page SLOs", () => {
  const healthy = {
    hasAlarms: true,
    firstRowMs: 1850,
    datastreamsCollectionCalls: 1,
    maxDatastreamsCollectionMs: 260,
    maxCountQueryMs: 380,
    nextPageAvailable: true,
    nextPageRenderMs: 240,
    nextPageCountRequests: 0,
    page2DistinctFromPage1: true,
    obs5xxCount: 0,
  };
  assert.equal(assessDashboardLoadAndNextPageLatency(healthy).passed, true);

  // Catches 6,176 ms slow Dashboard initial load
  assert.equal(
    assessDashboardLoadAndNextPageLatency({
      ...healthy,
      firstRowMs: DASHBOARD_INITIAL_FIRST_ROW_MAX_MS + 500,
    }).passed,
    false,
  );

  // Catches multi-page datastreams waterfall (>1 call per node) or slow correlated EXISTS subquery
  assert.equal(
    assessDashboardLoadAndNextPageLatency({...healthy, datastreamsCollectionCalls: 2}).passed,
    false,
  );
  assert.equal(
    assessDashboardLoadAndNextPageLatency({
      ...healthy,
      maxDatastreamsCollectionMs: DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS + 100,
    }).passed,
    false,
  );

  // Catches 6,206 ms unpushed overlay count scan
  assert.equal(
    assessDashboardLoadAndNextPageLatency({
      ...healthy,
      maxCountQueryMs: DASHBOARD_COUNT_QUERY_MAX_MS + 100,
    }).passed,
    false,
  );

  // Catches 2,561 ms Next-arrow click latency or un-prewarmed interactive count waterfall
  assert.equal(
    assessDashboardLoadAndNextPageLatency({
      ...healthy,
      nextPageRenderMs: DASHBOARD_NEXT_PAGE_MAX_MS + 100,
    }).passed,
    false,
  );
  assert.equal(
    assessDashboardLoadAndNextPageLatency({...healthy, nextPageCountRequests: 3}).passed,
    false,
  );
});

test("assessEventLogOnDemandUpSet requires collapsed zero-cost load and full-filter-set expansion within SLO", () => {
  const healthy = {
    hasEvents: true,
    firstRowMs: 1900,
    sectionPresentOnLoad: true,
    collapsedByDefault: true,
    plotMountedOnLoad: false,
    upSetBatchRequestsOnLoad: 0,
    totalAlarmCount: 250,
    expandRenderMs: 1650,
    plotVisibleAfterExpand: true,
    summarizedOccupancies: 250,
  };
  assert.equal(assessEventLogOnDemandUpSet(healthy).passed, true);

  // Rejects eager UpSet mount or upfront batch query on /event-log load
  assert.equal(
    assessEventLogOnDemandUpSet({...healthy, collapsedByDefault: false}).passed,
    false,
  );
  assert.equal(
    assessEventLogOnDemandUpSet({...healthy, plotMountedOnLoad: true}).passed,
    false,
  );
  assert.equal(
    assessEventLogOnDemandUpSet({...healthy, upSetBatchRequestsOnLoad: 1}).passed,
    false,
  );

  // Rejects slow /event-log initial load or slow UpSet expansion
  assert.equal(
    assessEventLogOnDemandUpSet({
      ...healthy,
      firstRowMs: EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS + 100,
    }).passed,
    false,
  );
  assert.equal(
    assessEventLogOnDemandUpSet({
      ...healthy,
      expandRenderMs: EVENT_LOG_UPSET_EXPAND_MAX_MS + 100,
    }).passed,
    false,
  );

  // Rejects summarizing only the 15 paginated rows on Page 1 when totalAlarmCount > 15
  assert.equal(
    assessEventLogOnDemandUpSet({...healthy, summarizedOccupancies: 15}).passed,
    false,
  );
});

test("assessEventLogBackwardPaginationAndScaling enforces 10x Previous (<) in Priority & Newest-first sorts plus O(1) deep offsets", () => {
  const healthy = {
    totalRows: 1_790_000,
    prioritySort: {
      pagesStepped: 10,
      backwardBurstMs: 420,
      visitedBackwardServerRowQueries: 2,
      settledBackAtPageZero: true,
    },
    newestFirstSort: {
      pagesStepped: 10,
      backwardBurstMs: 390,
      visitedBackwardServerRowQueries: 2,
      settledBackAtPageZero: true,
    },
    deepOffsetProbes: [
      {offset: 405, status: 200, itemCount: 15, durationMs: 120},
      {offset: 150_000, status: 200, itemCount: 15, durationMs: 140},
      {offset: 1_500_000, status: 200, itemCount: 15, durationMs: 165},
    ],
    obs5xxCount: 0,
    unboundedStartEndLookups: 0,
    maxDuplicateOffsetRequests: 1,
    errorBannerShown: false,
    noResultsShown: false,
  };
  assert.equal(assessEventLogBackwardPaginationAndScaling(healthy).passed, true);

  // Catches 33-second 10x Previous (<) delay or serialized un-debounced 10-page request storms in either Priority or Newest-first sort
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({
      ...healthy,
      prioritySort: {...healthy.prioritySort, backwardBurstMs: EVENT_LOG_BACKWARD_10X_MAX_MS + 100},
    }).passed,
    false,
  );
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({
      ...healthy,
      newestFirstSort: {...healthy.newestFirstSort, visitedBackwardServerRowQueries: 9},
    }).passed,
    false,
  );

  // Catches O(N) multi-Parquet or overlay scan regression on deep offsets
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({
      ...healthy,
      deepOffsetProbes: [
        {offset: 1_500_000, status: 200, itemCount: 15, durationMs: EVENT_LOG_DEEP_OFFSET_MAX_MS + 500},
      ],
    }).passed,
    false,
  );

  // Catches live MQTT HTTP 499 prefetch-invalidation storms, unbounded startTime/endTime lookups, or UI error states
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({
      ...healthy,
      maxDuplicateOffsetRequests: EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS + 1,
    }).passed,
    false,
  );
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({...healthy, unboundedStartEndLookups: 1}).passed,
    false,
  );
  assert.equal(
    assessEventLogBackwardPaginationAndScaling({...healthy, errorBannerShown: true}).passed,
    false,
  );
});

test("parseLiveHlsManifestSegments and assessLiveHlsWanResilience enforce RFC 8216 depth and no-store .ts segments", () => {
  const manifest = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-MEDIA-SEQUENCE:10",
    "#EXTINF:1.000000,",
    "live10.ts",
    "#EXTINF:1.000000,",
    "live11.ts",
    "#EXTINF:1.000000,",
    "live12.ts",
    "#EXTINF:1.000000,",
    "live13.ts",
  ].join("\n");
  const segments = parseLiveHlsManifestSegments(manifest);
  assert.deepEqual(segments, ["live10.ts", "live11.ts", "live12.ts", "live13.ts"]);
  assert.equal(LIVE_HLS_MIN_PLAYLIST_SEGMENTS, 3);
  assert.equal(assessLiveHlsWanResilience({
    manifestStatus: 200,
    manifestCacheControl: "no-store",
    segmentUris: segments,
    segmentStatus: 200,
    segmentCacheControl: "no-store",
  }), true);
  // Regression guard: legacy hls_list_size=2 fails RFC 8216 minimum depth
  assert.equal(assessLiveHlsWanResilience({
    manifestStatus: 200,
    manifestCacheControl: "no-store",
    segmentUris: segments.slice(0, 2),
    segmentStatus: 200,
    segmentCacheControl: "no-store",
  }), false);
  // Regression guard: missing Cache-Control: no-store on .ts segments fails
  assert.equal(assessLiveHlsWanResilience({
    manifestStatus: 200,
    manifestCacheControl: "no-store",
    segmentUris: segments,
    segmentStatus: 200,
    segmentCacheControl: "",
  }), false);
});

test("assessMapPopupLaneNavigation validates relative popup hrefs and /lane-view/?name= target", () => {
  assert.equal(assessMapPopupLaneNavigation({
    clickedHref: "/lane-view/?name=Lane02",
    clickedLaneName: "Lane02",
    finalUrl: "https://oscar.example/lane-view/?name=Lane02",
  }), true);
  assert.equal(assessMapPopupLaneNavigation({
    clickedHref: "/lane-view/?view=north&name=Lane%2002",
    clickedLaneName: "Lane 02",
    finalUrl: "https://oscar.example/lane-view/?view=north&name=Lane%2002",
  }), true);
  assert.equal(assessMapPopupLaneNavigation({
    clickedHref: "/lane-view/?name=Lane02",
    clickedLaneName: "Lane02",
    finalUrl: "https://oscar.example/map/",
  }), false);
  assert.equal(assessMapPopupLaneNavigation({
    clickedHref: "//evil.example/lane-view/?name=Lane02",
    clickedLaneName: "Lane02",
    finalUrl: "https://oscar.example/lane-view/?name=Lane02",
  }), false);
});

test("parseLiveHlsMasterVariants and normalizeHlsStreamKey handle dual-stream ABR manifests", () => {
  const master = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    '#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=640x480,NAME="High"',
    "live.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=360000,RESOLUTION=480x360,NAME="Low"',
    "low.m3u8",
  ].join("\n");
  assert.deepEqual(parseLiveHlsMasterVariants(master), ["live.m3u8", "low.m3u8"]);
  assert.deepEqual(parseLiveHlsManifestSegments(master), []);

  assert.equal(
    normalizeHlsStreamKey("https://oscar.example/sensorhub/video-files/streams/cam-1/master.m3u8?t=1"),
    "https://oscar.example/sensorhub/video-files/streams/cam-1/",
  );
  assert.equal(
    normalizeHlsStreamKey("https://oscar.example/sensorhub/video-files/streams/cam-1/live.m3u8"),
    normalizeHlsStreamKey("https://oscar.example/sensorhub/video-files/streams/cam-1/low.m3u8"),
  );
  assert.notEqual(
    normalizeHlsStreamKey("https://oscar.example/sensorhub/video-files/streams/cam-1/master.m3u8"),
    normalizeHlsStreamKey("https://oscar.example/sensorhub/video-files/streams/cam-2/master.m3u8"),
  );
});
