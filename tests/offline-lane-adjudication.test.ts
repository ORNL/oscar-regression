import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {
  assessConSysReadPoolIsolation,
  assessOfflineAdjudicationAndRestart,
  assessOfflineLaneAdjudication,
  assessPostRestartLiveAdjudication,
  assessUnhandledControlFastReject,
  buildAdjudicationCommandPayload,
  buildBurstTargetObsIds,
  CONSYS_BURST_COMMAND_COUNT,
  CONSYS_READ_ISOLATION_MAX_MS,
  discoverLaneControlStreamsAndOccupancy,
  extractDirectSubsystems,
  extractLaneSystemHierarchy,
  extractLatestLaneOccupancyObsId,
  isSafeSingleLaneConfirmDialog,
  OFFLINE_ADJUDICATION_MAX_MS,
  parseCommandSubmissionResult,
  parseControlStreamItems,
  runConSysReadPoolIsolationBurst,
  runOfflineLaneAdjudicationAndPoolIsolation,
  selectLaneAdjudicationControlStream,
  selectSafeNonAdjudicationProbe,
  setSensorHubAdminLaneState,
  submitConSysCommand,
  UNHANDLED_CONTROL_FAST_REJECT_MAX_MS,
  type CommandHttpResponseLike,
  type ConSysRequestContextLike,
  type VaadinAdminLocatorLike,
  type VaadinAdminPageLike,
} from "../src/offline-lane-adjudication.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const TEST_BASE_URL = "https://portal.example.test";
const noOpWait = async (): Promise<void> => {};

function jsonResponse(status: number, body: unknown): CommandHttpResponseLike {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status: () => status,
    text: async () => text,
    dispose: async () => {},
  };
}

// ============================================================================
// 1. System hierarchy, control stream discovery, and benign probe selection
// ============================================================================

test("extractLaneSystemHierarchy resolves reserved Lane50 and its subsystems without leaking foreign lanes", () => {
  const systemsPayload = {
    items: [
      {id: "sys-lane01", properties: {uid: "urn:osh:system:lane:lane-01", name: "Lane01"}},
      {id: "sys-lane01-rpm", "parentSystem@id": "sys-lane01", properties: {uid: "urn:osh:system:lane:lane-01:rpm", name: "Lane01 RPM"}},
      {id: "sys-lane05", properties: {uid: "urn:osh:system:lane:lane-05", name: "Lane05"}},
      {id: "sys-lane50", properties: {uid: "urn:osh:system:lane:lane-50", name: "Lane50"}},
      {id: "sys-lane50-rpm", "parentSystem@id": "sys-lane50", properties: {uid: "urn:osh:system:lane:lane-50:rpm", name: "Lane50 RPM"}},
      {
        id: "sys-lane50-cam0",
        "parentSystem@link": {href: "/sensorhub/api/systems/sys-lane50"},
        properties: {uid: "urn:osh:system:lane:lane-50:cam0", name: "Lane50 Cam0"},
      },
      {id: "sys-service", properties: {uid: "urn:osh:service:oscar", name: "OSCAR Service"}},
    ],
  };

  const hierarchy = extractLaneSystemHierarchy(systemsPayload, "Lane50");
  assert.ok(hierarchy);
  assert.equal(hierarchy.laneSystem.id, "sys-lane50");
  assert.equal(hierarchy.laneSystem.uid, "urn:osh:system:lane:lane-50");
  assert.deepEqual(
    hierarchy.subsystems.map((s) => s.id),
    ["sys-lane50-rpm", "sys-lane50-cam0"],
  );

  // Prefix collisions like Lane05 vs Lane50 must not cross-match
  const lane05 = extractLaneSystemHierarchy(systemsPayload, "Lane05");
  assert.ok(lane05);
  assert.equal(lane05.laneSystem.id, "sys-lane05");
  assert.deepEqual(lane05.subsystems, []);

  assert.equal(extractLaneSystemHierarchy(systemsPayload, "Lane99"), null);
});

test("selectLaneAdjudicationControlStream & selectSafeNonAdjudicationProbe strictly scope to reserved Lane50 and only allow benign probes", () => {
  const lane50 = {id: "sys-lane50", uid: "urn:osh:system:lane:lane-50", name: "Lane50"};
  const subsystems = [
    {id: "sys-lane50-rpm", uid: "urn:osh:system:lane:lane-50:rpm", name: "Lane50 RPM"},
    {id: "sys-lane50-cam0", uid: "urn:osh:system:lane:lane-50:cam0", name: "Lane50 Cam0"},
  ];

  const streams = parseControlStreamItems({
    items: [
      {
        id: "cs-lane42-adj",
        inputName: "adjudicationControl",
        "system@link": {uid: "urn:osh:system:lane:lane-42", href: "/sensorhub/api/systems/sys-lane42"},
        controlledProperties: [{definition: "http://www.opengis.net/def/property/rad/Adjudication"}],
      },
      {
        id: "cs-lane50-adj",
        inputName: "adjudicationControl",
        "system@link": {uid: "urn:osh:system:lane:lane-50", href: "/sensorhub/api/systems/sys-lane50"},
        controlledProperties: [{definition: "http://www.opengis.net/def/property/rad/Adjudication"}],
      },
      {
        id: "cs-lane50-relay",
        inputName: "laneRelay",
        "system@link": {uid: "urn:osh:system:lane:lane-50", href: "/sensorhub/api/systems/sys-lane50"},
      },
      {
        id: "cs-lane50-file",
        inputName: "ffmpegFileControl",
        "system@link": {uid: "urn:osh:system:lane:lane-50:cam0", href: "/sensorhub/api/systems/sys-lane50-cam0"},
      },
      {
        id: "cs-lane50-tamper",
        inputName: "manualTamper",
        "system@link": {uid: "urn:osh:system:lane:lane-50:rpm", href: "/sensorhub/api/systems/sys-lane50-rpm"},
        controlledProperties: [{definition: "http://www.opengis.net/def/property/rad/TamperStatus"}],
      },
      {
        id: "cs-lane50-hls",
        inputName: "ffmpegHlsControl",
        "system@link": {uid: "urn:osh:system:lane:lane-50:cam0", href: "/sensorhub/api/systems/sys-lane50-cam0"},
        controlledProperties: [{definition: "http://sensorml.com/ont/swe/property/StreamControl"}],
      },
    ],
  });

  const adj = selectLaneAdjudicationControlStream(streams, lane50);
  assert.ok(adj);
  assert.equal(adj.id, "cs-lane50-adj");

  // Prefers benign ffmpegHlsControl(endStream)
  const probe1 = selectSafeNonAdjudicationProbe(streams, lane50, subsystems);
  assert.ok(probe1);
  assert.equal(probe1.controlStreamId, "cs-lane50-hls");
  assert.deepEqual(probe1.payload, {parameters: {streamControl: "endStream"}});

  // Falls back to benign manualTamper(false) when HLS control is absent
  const withoutHls = streams.filter((s) => s.id !== "cs-lane50-hls");
  const probe2 = selectSafeNonAdjudicationProbe(withoutHls, lane50, subsystems);
  assert.ok(probe2);
  assert.equal(probe2.controlStreamId, "cs-lane50-tamper");
  assert.deepEqual(probe2.payload, {parameters: false});

  // Never picks hardware relay, file recorder, adjudication, or foreign-lane control streams
  const unsafeOnly = withoutHls.filter((s) => s.id !== "cs-lane50-tamper");
  assert.equal(selectSafeNonAdjudicationProbe(unsafeOnly, lane50, subsystems), null);
});

// ============================================================================
// 2. Payload builders, observation lookup, and command response parser
// ============================================================================

test("buildAdjudicationCommandPayload, buildBurstTargetObsIds, parseCommandSubmissionResult, and extractLatestLaneOccupancyObsId match ConSys contracts", () => {
  const payload = buildAdjudicationCommandPayload({
    occupancyObsId: "obs-lane50-1",
    adjudicationCode: 9,
    feedback: "Offline lane regression test",
    vehicleId: "REG-OFFLINE-01",
  });
  assert.deepEqual(payload, {
    parameters: {
      feedback: "Offline lane regression test",
      adjudicationCode: 9,
      isotopesCount: 0,
      isotopes: [],
      secondaryInspectionStatus: "NONE",
      filePathCount: 0,
      filePaths: [],
      occupancyObsId: "obs-lane50-1",
      vehicleId: "REG-OFFLINE-01",
    },
  });

  // Deduplicates and cycles strictly within provided disposable Lane50 IDs
  assert.deepEqual(
    buildBurstTargetObsIds(["obs-a", undefined, "obs-b", "obs-a", "obs-c"], 6),
    ["obs-a", "obs-b", "obs-c", "obs-a", "obs-b", "obs-c"],
  );
  assert.deepEqual(buildBurstTargetObsIds([], 6), []);

  // Parses completed ConSys status response
  const okCmd = parseCommandSubmissionResult(
    200,
    JSON.stringify({"command@id": "cmd-123", statusCode: "COMPLETED", reportTime: "2026-12-06T20:00:00Z"}),
    145,
  );
  assert.equal(okCmd.httpStatus, 200);
  assert.equal(okCmd.statusCode, "COMPLETED");
  assert.equal(okCmd.commandId, "cmd-123");
  assert.equal(okCmd.latencyMs, 145);

  // Parses RestApiServlet sendError JSON fast-reject
  const rejCmd = parseCommandSubmissionResult(
    500,
    '{\n  "status": 500,\n  "message": "Command rejected: Receiving system is disabled"\n}',
    28,
  );
  assert.equal(rejCmd.httpStatus, 500);
  assert.equal(rejCmd.message, "Command rejected: Receiving system is disabled");

  // Matches freshly triggered occupancy by count + timestamp while respecting exclusion set
  const triggerMs = Date.parse("2026-12-06T20:10:00.000Z");
  const obsPayload = {
    items: [
      {id: "obs-already-seen", phenomenonTime: "2026-12-06T20:10:05.000Z", result: {occupancyCount: 7}},
      {id: "obs-fresh-7", phenomenonTime: "2026-12-06T20:10:06.000Z", result: {occupancyCount: 7}},
      {id: "obs-old-7", phenomenonTime: "2024-01-01T00:00:00.000Z", result: {occupancyCount: 7}},
    ],
  };
  assert.equal(
    extractLatestLaneOccupancyObsId(obsPayload, 7, triggerMs, new Set(["obs-already-seen"])),
    "obs-fresh-7",
  );
  assert.equal(
    extractLatestLaneOccupancyObsId(obsPayload, 7, triggerMs, new Set(["obs-already-seen", "obs-fresh-7"])),
    null,
  );
});

// ============================================================================
// 3. SensorHub Admin Vaadin stop/start safety guard & mock Vaadin UI flow
// ============================================================================

test("isSafeSingleLaneConfirmDialog accepts exact single-lane Stop/Start and blocks multi-select, wrong lane, or destructive actions", () => {
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop Lane50?", "Lane50", "stop"), true);
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to start Lane50?", "Lane50", "start"), true);
  // Multi-select guard
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop 2 modules?", "Lane50", "stop"), false);
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop 50 modules?", "Lane50", "stop"), false);
  // Wrong lane / substring guard
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop Lane49?", "Lane50", "stop"), false);
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop Lane500?", "Lane50", "stop"), false);
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to stop Lane5?", "Lane50", "stop"), false);
  // Wrong action guard
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to start Lane50?", "Lane50", "stop"), false);
  assert.equal(isSafeSingleLaneConfirmDialog("Are you sure you want to remove Lane50?", "Lane50", "stop"), false);
});

interface MockVaadinState {
  laneState: string;
  selected: boolean;
  menuOpen: boolean;
  confirmOpen: boolean;
  confirmText: string;
  notificationVisible: boolean;
  rightClickMissesRemaining: number;
  yesClicks: number;
  noClicks: number;
  scrollTop: number;
  targetScrollTop: number;
}

function createMockVaadinAdminPage(initial: Partial<MockVaadinState> = {}): {
  page: VaadinAdminPageLike;
  state: MockVaadinState;
} {
  const state: MockVaadinState = {
    laneState: "Started",
    selected: false,
    menuOpen: false,
    confirmOpen: false,
    confirmText: "",
    notificationVisible: false,
    rightClickMissesRemaining: 0,
    yesClicks: 0,
    noClicks: 0,
    scrollTop: 0,
    targetScrollTop: 0,
    ...initial,
  };

  const makeLocator = (selector: string, textFilter?: RegExp): VaadinAdminLocatorLike => {
    const loc: VaadinAdminLocatorLike = {
      locator(childSelector: string) {
        return makeLocator(`${selector} >> ${childSelector}`);
      },
      filter(opts) {
        return makeLocator(selector, opts.hasText ?? textFilter);
      },
      first() {
        return loc;
      },
      nth(index: number) {
        return makeLocator(`${selector}[nth=${index}]`, textFilter);
      },
      async count() {
        if (selector === ".v-accordion-item-open") return 1;
        if (selector === ".v-accordion-item-open .v-table-cell-wrapper") {
          return state.scrollTop >= state.targetScrollTop ? 1 : 0;
        }
        return 1;
      },
      async isVisible() {
        if (selector === ".v-Notification") return state.notificationVisible;
        if (selector === ".v-label") return state.selected;
        if (selector === ".v-contextmenu .gwt-MenuItem") return state.menuOpen;
        if (selector === ".v-window") return state.confirmOpen;
        if (selector.includes(".v-window") && textFilter?.source.includes("No")) return state.confirmOpen;
        if (selector.includes(".v-window") && textFilter?.source.includes("Yes")) return state.confirmOpen;
        return true;
      },
      async innerText() {
        if (selector.includes("[nth=1]")) return state.laneState;
        if (selector === ".v-window") return state.confirmText;
        return "";
      },
      async boundingBox() {
        if (selector === ".v-accordion-item-open .v-table-body") {
          return {x: 0, y: 100, width: 300, height: 400};
        }
        if (selector === ".v-accordion-item-open .v-table-cell-wrapper") {
          if (state.scrollTop < state.targetScrollTop) return null;
          return {x: 10, y: 200, width: 180, height: 24};
        }
        return {x: 0, y: 0, width: 100, height: 30};
      },
      async click() {
        if (selector === ".v-Notification") {
          state.notificationVisible = false;
          return;
        }
        if (selector === ".v-contextmenu .gwt-MenuItem") {
          state.menuOpen = false;
          state.confirmOpen = true;
          if (!state.confirmText) {
            const verb = textFilter?.test("Stop") ? "stop" : "start";
            state.confirmText = `Are you sure you want to ${verb} Lane50?`;
          }
          return;
        }
        if (selector.includes(".v-window") && textFilter?.test("Yes")) {
          state.yesClicks += 1;
          state.confirmOpen = false;
          state.laneState = /\bstop\b/i.test(state.confirmText) ? "Stopped" : "Started";
          state.confirmText = "";
          return;
        }
        if (selector.includes(".v-window") && textFilter?.test("No")) {
          state.noClicks += 1;
          state.confirmOpen = false;
          return;
        }
      },
      async waitFor(opts) {
        const want = opts?.state ?? "visible";
        const visible = await loc.isVisible();
        if (want === "visible" && !visible) throw new Error(`locator ${selector} not visible`);
        if (want === "hidden" && visible) throw new Error(`locator ${selector} still visible`);
      },
      async evaluate<R, Arg = void>(fn: (el: HTMLElement, arg: Arg) => R, arg?: Arg): Promise<R> {
        const fakeEl = {
          get scrollTop() {
            return state.scrollTop;
          },
          set scrollTop(v: number) {
            state.scrollTop = Math.min(Math.max(0, v), Math.max(420, state.targetScrollTop));
          },
        } as unknown as HTMLElement;
        return fn(fakeEl, arg as Arg);
      },
    };
    return loc;
  };

  const page: VaadinAdminPageLike = {
    locator: (selector) => makeLocator(selector),
    mouse: {
      async click(_x, _y, opts) {
        if (opts?.button === "right") {
          if (state.rightClickMissesRemaining > 0) {
            state.rightClickMissesRemaining -= 1;
            state.menuOpen = false;
            return;
          }
          state.menuOpen = true;
        } else {
          state.selected = true;
        }
      },
    },
    keyboard: {
      async press() {
        state.confirmOpen = false;
      },
    },
  };

  return {page, state};
}

test("setSensorHubAdminLaneState stops & starts reserved Lane50 cleanly, handles idempotency, retries context menu, and aborts unsafe confirm dialogs", async () => {
  // 1. Happy path: scroll + dismiss notification + retry right-click + Stop -> Start
  const happy = createMockVaadinAdminPage({
    laneState: "Started",
    notificationVisible: true,
    rightClickMissesRemaining: 1,
    targetScrollTop: 420,
  });
  const stopRes = await setSensorHubAdminLaneState(happy.page, {
    laneLabel: "Lane50",
    action: "stop",
    wait: noOpWait,
  });
  assert.equal(stopRes.previousState, "Started");
  assert.equal(stopRes.finalState, "Stopped");
  assert.equal(stopRes.transitioned, true);
  assert.equal(happy.state.yesClicks, 1);

  // 2. Idempotent stop when already Stopped
  const alreadyStopped = await setSensorHubAdminLaneState(happy.page, {
    laneLabel: "Lane50",
    action: "stop",
    wait: noOpWait,
  });
  assert.equal(alreadyStopped.transitioned, false);
  assert.equal(happy.state.yesClicks, 1);

  // 3. Restart back to Started
  const startRes = await setSensorHubAdminLaneState(happy.page, {
    laneLabel: "Lane50",
    action: "start",
    wait: noOpWait,
  });
  assert.equal(startRes.previousState, "Stopped");
  assert.equal(startRes.finalState, "Started");
  assert.equal(startRes.transitioned, true);
  assert.equal(happy.state.yesClicks, 2);

  // 4. Safety guard: abort & click No (never Yes!) when ConfirmDialog names multiple modules or another lane
  const multiSelect = createMockVaadinAdminPage({
    laneState: "Started",
    confirmText: "Are you sure you want to stop 50 modules?",
  });
  await assert.rejects(
    () => setSensorHubAdminLaneState(multiSelect.page, {
      laneLabel: "Lane50",
      action: "stop",
      wait: noOpWait,
    }),
    /Aborted SensorHub Admin stop.*50 modules/,
  );
  assert.equal(multiSelect.state.yesClicks, 0);
  assert.equal(multiSelect.state.noClicks, 1);
  assert.equal(multiSelect.state.laneState, "Started");
});

// ============================================================================
// 4. Oracles: offline adjudication, post-restart handoff, fast-reject, pool isolation
// ============================================================================

test("assessOfflineLaneAdjudication & assessPostRestartLiveAdjudication enforce HTTP 200 COMPLETED <10s, adjudicatedIds persistence, and zero receiver collision", () => {
  const okCmd = parseCommandSubmissionResult(200, JSON.stringify({"command@id": "cmd-1", statusCode: "COMPLETED"}), 420);
  const passCombined = assessOfflineAdjudicationAndRestart({
    laneLabel: "Lane50",
    laneStoppedVerified: true,
    offlineObsId: "obs-off-1",
    offlineCommand: okCmd,
    offlineOccupancyAfter: {count: 1, ids: ["cmd-1", "code:9"]},
    expectedOfflineCodeMarker: "code:9",
    laneRestartedVerified: true,
    postRestartObsId: "obs-live-2",
    postRestartCommand: okCmd,
    postRestartOccupancyAfter: {count: 1, ids: ["cmd-2", "code:9"]},
    expectedPostRestartCodeMarker: "code:9",
  });
  assert.equal(passCombined.passed, true, passCombined.summary);

  // 60s hang must fail offline oracle
  const hungOffline = assessOfflineLaneAdjudication({
    laneLabel: "Lane50",
    laneStoppedVerified: true,
    obsId: "obs-off-1",
    command: parseCommandSubmissionResult(202, '{"message":"Command accepted but request timed out"}', 60_010),
    occupancyAfter: {count: 0, ids: []},
    expectedCodeMarker: "code:9",
  });
  assert.equal(hungOffline.passed, false);
  assert.ok(hungOffline.failures.some((f) => f.includes("HTTP 202")));
  assert.ok(hungOffline.failures.some((f) => f.includes(`<${OFFLINE_ADJUDICATION_MAX_MS}ms`)));
  assert.ok(hungOffline.failures.some((f) => f.includes("adjudicatedIds not updated")));

  // Receiver collision on restart must fail post-restart oracle explicitly
  const collisionRestart = assessPostRestartLiveAdjudication({
    laneLabel: "Lane50",
    laneRestartedVerified: true,
    obsId: "obs-live-2",
    command: parseCommandSubmissionResult(500, '{"message":"A command receiver is already connected"}', 55),
    occupancyAfter: {count: 0, ids: []},
    expectedCodeMarker: "code:9",
  });
  assert.equal(collisionRestart.passed, false);
  assert.ok(collisionRestart.failures.some((f) => f.includes("command receiver collision")));
});

test("assessUnhandledControlFastReject accepts fast REJECTED (<5s) and rejects 60s hangs, HTTP 202, HTTP 400 parse errors, and HTTP 200 COMPLETED", () => {
  const fastReject = assessUnhandledControlFastReject({
    controlStreamId: "cs-lane50-hls",
    inputName: "ffmpegHlsControl",
    laneStoppedVerified: true,
    response: parseCommandSubmissionResult(
      500,
      '{"status":500,"message":"Command rejected: Receiving system is disabled"}',
      38,
    ),
  });
  assert.equal(fastReject.passed, true, fastReject.summary);

  // Timeout 202 after 60s -> FAIL
  const timeout202 = assessUnhandledControlFastReject({
    controlStreamId: "cs-lane50-hls",
    inputName: "ffmpegHlsControl",
    laneStoppedVerified: true,
    response: parseCommandSubmissionResult(202, '{"message":"timed out"}', 60_005),
  });
  assert.equal(timeout202.passed, false);
  assert.ok(timeout202.failures.some((f) => f.includes("HTTP 202")));
  assert.ok(timeout202.failures.some((f) => f.includes(`<${UNHANDLED_CONTROL_FAST_REJECT_MAX_MS}ms`)));

  // Bad-payload 400 -> FAIL (prevents false positive before reaching CommandStreamTransactionHandler)
  const badPayload400 = assessUnhandledControlFastReject({
    controlStreamId: "cs-lane50-hls",
    inputName: "ffmpegHlsControl",
    laneStoppedVerified: true,
    response: parseCommandSubmissionResult(400, '{"message":"Invalid payload"}', 12),
  });
  assert.equal(badPayload400.passed, false);
  assert.ok(badPayload400.failures.some((f) => f.includes("HTTP 400")));

  // Unexpected HTTP 200 COMPLETED while stopped -> FAIL
  const unexpected200 = assessUnhandledControlFastReject({
    controlStreamId: "cs-lane50-hls",
    inputName: "ffmpegHlsControl",
    laneStoppedVerified: true,
    response: parseCommandSubmissionResult(200, '{"statusCode":"COMPLETED"}', 20),
  });
  assert.equal(unexpected200.passed, false);
});

test("assessConSysReadPoolIsolation & runConSysReadPoolIsolationBurst validate concurrent write burst + 0 HTTP 503s and <5s reads", async () => {
  let postCount = 0;
  let getObsCount = 0;
  let getCountCount = 0;

  const mockRequest: ConSysRequestContextLike = {
    async post() {
      postCount += 1;
      return jsonResponse(200, {"command@id": `cmd-${postCount}`, statusCode: "COMPLETED"});
    },
    async get(url) {
      if (url.includes("/observations/count")) {
        getCountCount += 1;
        return jsonResponse(200, {count: 42});
      }
      getObsCount += 1;
      return jsonResponse(200, {items: []});
    },
  };

  const payloads = Array.from({length: CONSYS_BURST_COMMAND_COUNT}, (_, idx) =>
    buildAdjudicationCommandPayload({
      occupancyObsId: `obs-lane50-${idx + 1}`,
      adjudicationCode: 9,
      feedback: `burst-${idx + 1}`,
      vehicleId: `REG-B-${idx + 1}`,
    }),
  );

  const burst = await runConSysReadPoolIsolationBurst({
    request: mockRequest,
    commandUrl: `${TEST_BASE_URL}/sensorhub/api/controlstreams/cs-lane50-adj/commands`,
    commandPayloads: payloads,
    observationsUrl: `${TEST_BASE_URL}/sensorhub/api/observations?limit=15`,
    observationsCountUrl: `${TEST_BASE_URL}/sensorhub/api/observations/count?f=json`,
    staggerMs: 0,
    wait: noOpWait,
  });

  assert.equal(postCount, CONSYS_BURST_COMMAND_COUNT);
  assert.equal(getObsCount, 2);
  assert.equal(getCountCount, 2);

  const passed = assessConSysReadPoolIsolation(burst);
  assert.equal(passed.passed, true, passed.summary);
  assert.equal(passed.http503Count, 0);
  assert.equal(passed.burstSucceeded, CONSYS_BURST_COMMAND_COUNT);

  // Starvation regression: any HTTP 503 or >=5000ms Dashboard read fails closed
  const starved = assessConSysReadPoolIsolation({
    burstCommands: burst.burstCommands,
    readProbes: [
      {kind: "observations", httpStatus: 503, latencyMs: 120},
      {kind: "observations-count", httpStatus: 200, latencyMs: CONSYS_READ_ISOLATION_MAX_MS},
    ],
  });
  assert.equal(starved.passed, false);
  assert.equal(starved.http503Count, 1);
  assert.ok(starved.failures.some((f) => f.includes("HTTP 503")));
  assert.ok(starved.failures.some((f) => f.includes(`<${CONSYS_READ_ISOLATION_MAX_MS}ms`)));
});

// ============================================================================
// 5. End-to-end orchestration & guaranteed finally restart on error
// ============================================================================

function createDiscoveryMockRequest(options: {
  includeNonAdjProbe?: boolean;
  failOfflinePost?: boolean;
} = {}): {
  request: ConSysRequestContextLike;
  adjudicatedByObsId: Map<string, string[]>;
  postedUrls: string[];
} {
  const includeNonAdjProbe = options.includeNonAdjProbe ?? true;
  const adjudicatedByObsId = new Map<string, string[]>();
  const postedUrls: string[] = [];

  const request: ConSysRequestContextLike = {
    async get(url) {
      if (url.includes("/sensorhub/api/systems?")) {
        return jsonResponse(200, {
          items: [
            {id: "sys-lane50", properties: {uid: "urn:osh:system:lane:lane-50", name: "Lane50"}},
            {id: "sys-lane50-cam0", "parentSystem@id": "sys-lane50", properties: {uid: "urn:osh:system:lane:lane-50:cam0", name: "Lane50 Cam0"}},
          ],
        });
      }
      if (url.includes("/systems/sys-lane50/controlstreams")) {
        return jsonResponse(200, {
          items: [
            {
              id: "cs-lane50-adj",
              inputName: "adjudicationControl",
              "system@link": {uid: "urn:osh:system:lane:lane-50"},
              controlledProperties: [{definition: "http://www.opengis.net/def/property/rad/Adjudication"}],
            },
          ],
        });
      }
      if (url.includes("/systems/sys-lane50-cam0/controlstreams")) {
        return jsonResponse(200, {
          items: includeNonAdjProbe
            ? [
                {
                  id: "cs-lane50-hls",
                  inputName: "ffmpegHlsControl",
                  "system@link": {uid: "urn:osh:system:lane:lane-50:cam0"},
                },
              ]
            : [],
        });
      }
      if (url.includes("/sensorhub/api/datastreams?")) {
        return jsonResponse(200, {
          items: [
            {id: "ds-occ-42", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-42"}},
            {id: "ds-occ-50", outputName: "occupancy", "system@link": {uid: "urn:osh:system:lane:lane-50"}},
          ],
        });
      }
      if (url.includes("/sensorhub/api/observations/count")) {
        return jsonResponse(200, {count: 10});
      }
      if (url.includes("/sensorhub/api/observations?")) {
        return jsonResponse(200, {items: []});
      }
      return jsonResponse(404, {message: "not found"});
    },
    async post(url, opts) {
      postedUrls.push(url);
      if (url.includes("/controlstreams/cs-lane50-hls/commands")) {
        return jsonResponse(500, {status: 500, message: "Command rejected: Receiving system is disabled"});
      }
      if (url.includes("/controlstreams/cs-lane50-adj/commands")) {
        if (options.failOfflinePost && postedUrls.length === 1) {
          throw new Error("simulated offline command failure");
        }
        const obsId = String((opts?.data as {parameters?: {occupancyObsId?: string}})?.parameters?.occupancyObsId ?? "");
        const prev = adjudicatedByObsId.get(obsId) ?? [];
        adjudicatedByObsId.set(obsId, [...prev, `cmd-${postedUrls.length}`, "code:9"]);
        return jsonResponse(200, {"command@id": `cmd-${postedUrls.length}`, statusCode: "COMPLETED"});
      }
      return jsonResponse(404, {message: "unknown controlstream"});
    },
  };

  return {request, adjudicatedByObsId, postedUrls};
}

test("runOfflineLaneAdjudicationAndPoolIsolation executes all 4 v4.3.0 checks cleanly and skips optional fast-reject when absent", async () => {
  for (const includeNonAdjProbe of [true, false]) {
    const {request, adjudicatedByObsId} = createDiscoveryMockRequest({includeNonAdjProbe});
    const actions: string[] = [];
    const results: Array<{action: string; passed: boolean}> = [];
    const skipped: string[] = [];
    let adminClosed = false;
    let alarmSeq = 0;

    const mockAdmin = createMockVaadinAdminPage();
    await runOfflineLaneAdjudicationAndPoolIsolation({
      laneLabel: "Lane50",
      runId: "20261206-run-00001",
      uiTimeoutMs: 5_000,
      eventTimeoutMs: 5_000,
      request,
      viewerUrl: (path) => `${TEST_BASE_URL}${path}`,
      initialDisposableObsIds: ["obs-init-1", "obs-bulk-1", "obs-bulk-2", "obs-prov-1"],
      getAdditionalDisposableObsIds: () => ["obs-prov-2"],
      resolvedAlarmEventIds: new Set<string>(),
      openAdminPage: async () => ({
        ...mockAdmin.page,
        close: async () => { adminClosed = true; },
      }),
      navigateAdminPage: async () => {},
      getPreStopClientCount: async () => 1,
      triggerDisposableNeutronAlarm: async (label) => {
        alarmSeq += 1;
        return {occupancyCount: 100 + alarmSeq, obsId: `obs-${label}-${alarmSeq}`};
      },
      readObservationAdjudicatedIds: async (obsId) => {
        const ids = adjudicatedByObsId.get(obsId) ?? [];
        return {count: ids.filter((id) => !id.startsWith("code:")).length, ids};
      },
      waitForLaneOnlineAfterRestart: async () => true,
      check: async (meta, fn) => {
        const out = await fn();
        results.push({action: meta.action, passed: out.passed});
        return out;
      },
      skip: (meta) => { skipped.push(meta.action); },
      recordFailureOutcome: (meta, observed) => {
        throw new Error(`unexpected failure outcome ${meta.action}: ${observed}`);
      },
      reportError: (_s, _src, err) => { throw err; },
      setLaneState: async (_p, opts) => {
        actions.push(`${opts.action}:${opts.laneLabel}`);
        return {
          laneLabel: opts.laneLabel,
          action: opts.action,
          previousState: opts.action === "stop" ? "Started" : "Stopped",
          finalState: opts.action === "stop" ? "Stopped" : "Started",
          transitioned: true,
          confirmDialogText: `Are you sure you want to ${opts.action} ${opts.laneLabel}?`,
        };
      },
      wait: noOpWait,
    });

    assert.deepEqual(actions, ["stop:Lane50", "start:Lane50"]);
    assert.equal(adminClosed, true);
    assert.ok(results.every((r) => r.passed), `expected all checks to pass: ${JSON.stringify(results)}`);
    assert.equal(results.length, includeNonAdjProbe ? 4 : 3);
    assert.equal(skipped.length, includeNonAdjProbe ? 0 : 1);
    // Zero non-Lane50 historical observation IDs were ever mutated
    for (const obsId of adjudicatedByObsId.keys()) {
      assert.ok(
        obsId.startsWith("obs-"),
        `unexpected non-disposable obsId mutated: ${obsId}`,
      );
    }
  }
});

test("runOfflineLaneAdjudicationAndPoolIsolation ALWAYS restarts Lane50 (with reload fallback) and closes adminPage in finally even when offline check throws", async () => {
  const {request} = createDiscoveryMockRequest({includeNonAdjProbe: true});
  const laneStateCalls: Array<{action: string; reloaded: boolean}> = [];
  let adminClosed = false;
  let onlineWaitCalled = false;

  const mockAdmin = createMockVaadinAdminPage();
  await assert.rejects(
    () => runOfflineLaneAdjudicationAndPoolIsolation({
      laneLabel: "Lane50",
      runId: "20261206-run-00002",
      uiTimeoutMs: 5_000,
      eventTimeoutMs: 5_000,
      request,
      viewerUrl: (path) => `${TEST_BASE_URL}${path}`,
      initialDisposableObsIds: [],
      getAdditionalDisposableObsIds: () => [],
      resolvedAlarmEventIds: new Set<string>(),
      openAdminPage: async () => ({
        ...mockAdmin.page,
        close: async () => { adminClosed = true; },
      }),
      navigateAdminPage: async () => {},
      getPreStopClientCount: async () => 1,
      triggerDisposableNeutronAlarm: async () => ({occupancyCount: 1, obsId: "obs-off-err"}),
      readObservationAdjudicatedIds: async () => ({count: 0, ids: []}),
      waitForLaneOnlineAfterRestart: async () => {
        onlineWaitCalled = true;
        return true;
      },
      check: async () => {
        throw new Error("simulated crash while Lane50 is stopped");
      },
      skip: () => {},
      recordFailureOutcome: () => {},
      reportError: () => {},
      setLaneState: async (_p, opts) => {
        laneStateCalls.push({action: opts.action, reloaded: Boolean(opts.navigateToAdmin)});
        // Fail first start attempt without reload to verify reload retry in finally
        if (opts.action === "start" && !opts.navigateToAdmin) {
          throw new Error("stale vaadin session");
        }
        return {
          laneLabel: opts.laneLabel,
          action: opts.action,
          previousState: opts.action === "stop" ? "Started" : "Stopped",
          finalState: opts.action === "stop" ? "Stopped" : "Started",
          transitioned: true,
          confirmDialogText: "",
        };
      },
      wait: noOpWait,
    }),
    /simulated crash while Lane50 is stopped/,
  );

  assert.deepEqual(laneStateCalls, [
    {action: "stop", reloaded: true},
    {action: "start", reloaded: false},
    {action: "start", reloaded: true},
  ]);
  assert.equal(onlineWaitCalled, true);
  assert.equal(adminClosed, true);
});

test("discoverLaneControlStreamsAndOccupancy & submitConSysCommand handle transport errors gracefully", async () => {
  const {request} = createDiscoveryMockRequest({includeNonAdjProbe: true});
  const discovery = await discoverLaneControlStreamsAndOccupancy({
    request,
    viewerUrl: (path) => `${TEST_BASE_URL}${path}`,
    laneLabel: "Lane50",
  });
  assert.ok(discovery);
  assert.equal(discovery.adjControlStream?.id, "cs-lane50-adj");
  assert.equal(discovery.safeNonAdjProbe?.controlStreamId, "cs-lane50-hls");
  assert.deepEqual(discovery.laneOccupancyStreamIds, ["ds-occ-50"]);
  assert.deepEqual(discovery.dashboardOccupancyStreamIds, ["ds-occ-42", "ds-occ-50"]);

  const failingReq: ConSysRequestContextLike = {
    async post() { throw new Error("socket hang up"); },
    async get() { throw new Error("socket hang up"); },
  };
  const errObs = await submitConSysCommand(
    failingReq,
    `${TEST_BASE_URL}/sensorhub/api/controlstreams/cs-lane50-adj/commands`,
    {parameters: {}},
    5_000,
  );
  assert.equal(errObs.httpStatus, 0);
  assert.match(errObs.transportError ?? "", /socket hang up/);
});

test("rpm-and-adjudication.ts wires v4.3.0 offline-lane adjudication behind isV430Release within 3,500-line modular limit", () => {
  const src = readFileSync(resolve(REPO_ROOT, "src/scenarios/rpm-and-adjudication.ts"), "utf8");
  const lines = src.split("\n").length;
  assert.ok(lines <= 3_500, `rpm-and-adjudication.ts exceeded 3,500-line modular cap (${lines})`);
  assert.match(src, /if \(isV430Release\(this\.config\.storageExpectedRelease\)\)/);
  assert.match(src, /verifyOfflineLaneAdjudicationAndConSysPoolIsolation\.call\(/);
  assert.match(src, /runOfflineLaneAdjudicationAndPoolIsolation\(/);
});

test("extractDirectSubsystems & extractLaneSystemHierarchy discover real ConSys urn:osh:sensor:* subsystems without parentSystem@id", () => {
  const realSystemsPayload = {
    items: [
      {id: "0g10", properties: {uid: "urn:osh:system:lane:lane-50", name: "Lane50"}},
      {id: "0g1g", properties: {uid: "urn:osh:sensor:rapiscan:lane-50", name: "Lane50 - RPM"}, links: []},
      {id: "0g20", properties: {uid: "urn:osh:sensor:ffmpeg:lane:lane-50:0", name: "Lane50 - Camera 0"}, links: []},
      {id: "0g99", properties: {uid: "urn:osh:sensor:rapiscan:lane-05", name: "Lane05 - RPM"}, links: []},
      {id: "0g9a", properties: {uid: "urn:osh:sensor:ffmpeg:lane:lane-05:0", name: "Lane05 - Camera 0"}, links: []},
    ],
  };

  const hierarchy = extractLaneSystemHierarchy(realSystemsPayload, "Lane50");
  assert.ok(hierarchy);
  assert.equal(hierarchy.laneSystem.id, "0g10");
  assert.deepEqual(
    hierarchy.subsystems.map((s) => s.id).sort(),
    ["0g1g", "0g20"],
  );

  // Direct /systems/0g10/subsystems endpoint omits parentSystem@id and may repeat camera entries
  const directSubs = extractDirectSubsystems(
    {
      items: [
        {id: "0g20", properties: {uid: "urn:osh:sensor:ffmpeg:lane:lane-50:0", name: "Lane50 - Camera 0"}, links: []},
        {id: "0g1g", properties: {uid: "urn:osh:sensor:rapiscan:lane-50", name: "Lane50 - RPM"}, links: []},
        {id: "0g20", properties: {uid: "urn:osh:sensor:ffmpeg:lane:lane-50:0", name: "Lane50 - Camera 0"}, links: []},
      ],
    },
    hierarchy.laneSystem,
  );
  assert.deepEqual(directSubs.map((s) => s.id), ["0g20", "0g1g"]);

  const streams = parseControlStreamItems({
    items: [
      {id: "0g2g", inputName: "ffmpegFileControl", "system@id": "0g20"},
      {id: "0g30", inputName: "ffmpegHlsControl", "system@id": "0g20"},
      {id: "0g20", inputName: "manualTamper", "system@id": "0g1g"},
    ],
  });
  const probe = selectSafeNonAdjudicationProbe(streams, hierarchy.laneSystem, directSubs);
  assert.ok(probe);
  assert.equal(probe.controlStreamId, "0g30");
  assert.equal(probe.inputName, "ffmpegHlsControl");
});
