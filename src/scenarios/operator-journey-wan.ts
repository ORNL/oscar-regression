import type {CDPSession, Response} from "playwright";
import {
  MAX_MASTER_PLAYLIST_404_RETRIES,
  parseLiveHlsManifestSegments,
  parseLiveHlsMasterVariants,
  WAN_VIDEO_MAX_STARTUP_MS,
} from "../coverage-oracles.js";
import {
  analyzeHlsSegmentContinuity,
  assessCellularAbrDowngrade,
  assessClickDrivenMapJourney,
  assessDarkModeContrastSweep,
  assessMidStartupAbrStepDown,
  assessSustainedWanHlsPlayback,
  assessViewportSweep,
  assessWanHttpHygiene,
  CELLULAR_ABR_AUDIT_MS,
  CELLULAR_ABR_DOWN_MBPS,
  CELLULAR_ABR_LATENCY_MS,
  CELLULAR_ABR_UP_MBPS,
  DARK_MODE_DESKTOP_VIEWPORT,
  DARK_MODE_MAX_OVERFLOW_PX,
  DARK_MODE_MAX_SURFACE_LUMINANCE,
  DARK_MODE_MIN_CONTRAST_RATIO,
  DARK_MODE_MOBILE_VIEWPORT,
  EXPECTED_HLS_MANIFEST_MEDIA_TYPE,
  findRenderedUiCorruptionTokens,
  GATEWAY_GZIP_MIN_BYTES,
  hasCompressedContentEncoding,
  isGatewayGzipTargetPath,
  isHlsManifestUrl,
  isSensorhubPath,
  MAX_DIRECT_LANE_VIEW_TRENDS_REQUESTS,
  MID_STARTUP_ABR_INITIAL_DOWN_MBPS,
  MID_STARTUP_ABR_INITIAL_LATENCY_MS,
  MID_STARTUP_ABR_INITIAL_UP_MBPS,
  MID_STARTUP_ABR_MIN_ADVANCE_SEC,
  MID_STARTUP_ABR_OBSERVATION_MS,
  MID_STARTUP_ABR_STEPDOWN_DOWN_MBPS,
  MID_STARTUP_ABR_STEPDOWN_LATENCY_MS,
  MID_STARTUP_ABR_STEPDOWN_UP_MBPS,
  OPERATOR_JOURNEY_HEALTH_DWELL_MS,
  OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS,
  OPERATOR_JOURNEY_POPUP_DWELL_MS,
  parseHlsSegmentSample,
  resolveWanEmulationProfile,
  type DarkModePopupButtonSample,
  type DarkModeRouteSample,
  type HlsSegmentSample,
  type ViewportSweepSample,
  type WanHttpResponseSample,
} from "../operator-journey-wan-oracle.js";
import {describeError} from "../util.js";
import type {ScenarioRunnerHost} from "./index.js";

/**
 * End-to-end click-driven operator journey under realistic WAN / Zero-Trust latency & bandwidth:
 * closes the systemic testing gaps exposed by real remote Hub & 5G/LTE WAN evaluations:
 *   1. WAN RTT + throughput emulation (CDP Network.emulateNetworkConditions, or direct real 5G WAN)
 *   2. Click-only human navigation with multi-second dwell under live 50-lane telemetry
 *   3. Sustained 50 s (> 45 s preparation timeout) live HLS playback audit (0 skips, 0 flashes, 0 crashes)
 *   4. Weak-cellular HLS ABR downgrade & interactive Auto/High/Low quality control
 *   5. Live-load dwell + rendered UI corruption sweep on /health and multi-viewport responsive sweep
 *   6. Dark-mode WCAG AA contrast sweep (desktop & 412x915 mobile, Leaflet popup button >= 4.5:1, surface L < 0.15, 0 mobile overflow)
 *   7. WAN HTTP Content-Type hygiene, HTTPS gateway gzip enforcement, <=1 direct /trends guard & reload-cache hygiene
 *   8. Mid-startup ABR bandwidth step-down continuity (10 Mbps -> 1.2 Mbps / 180 ms on master.m3u8 HTTP 200)
 */
export async function operatorJourneyWan(this: ScenarioRunnerHost): Promise<void> {
  const wanProfile = resolveWanEmulationProfile();
  const page = await this.browser.oscarPage();
  let cdp: CDPSession | null = null;
  let wanPageErrors = 0;
  let wanHttp5xx = 0;
  let arrivedLaneName = "";
  let masterManifestObserved = false;
  let laneOpenMaster404Count = 0;

  const onPageError = () => {
    wanPageErrors++;
  };
  const onGeneralResponse = (response: Response) => {
    const status = response.status();
    if (status >= 500) {
      wanHttp5xx++;
    }
    const url = response.url();
    if (/(?:^|\/)master\.m3u8(?:\?|$)/i.test(url)) {
      if (status === 404) {
        laneOpenMaster404Count++;
      } else if (status === 200) {
        masterManifestObserved = true;
      }
    }
  };
  page.on("pageerror", onPageError);
  page.on("response", onGeneralResponse);

  try {
    if (wanProfile.enabled) {
      cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: wanProfile.latencyMs,
        downloadThroughput: wanProfile.downloadBytesPerSec,
        uploadThroughput: wanProfile.uploadBytesPerSec,
      });
    }

    await this.check({
      scenario: "operator-journey-wan",
      category: "wan-journey",
      action: "navigate Dashboard -> Map -> dwell 3s under live telemetry -> View Lane",
      target: wanProfile.enabled
        ? `CDP WAN (${wanProfile.latencyMs}ms RTT, ${Math.round((wanProfile.downloadBytesPerSec * 8) / 1_000_000)}Mbps)`
        : "direct WAN",
      expected: "click-only navigation reaches /map, open lane popup survives 3s live-status dwell, and clicking View Lane opens /lane-view/?name=<lane> with 0 page/5xx errors",
    }, async () => {
      await this.goto(page, "/");
      const mapNav = page.locator('a[href="/map"], a[href="/map/"]').first();
      await mapNav.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await Promise.all([
        page.waitForURL(/\/map\/?(?:\?|$)/, {timeout: this.config.uiTimeoutMs}),
        mapNav.click(),
      ]);

      const markers = page.locator("#mapcontainer .leaflet-marker-icon");
      await markers.first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      const markerCount = await markers.count();
      const onlineLaneSet = new Set(this.config.expectedOnlineLanes);
      const popupButton = page.locator("#mapcontainer .leaflet-popup a.popup-button[data-lane-name]").first();

      let opened = false;
      for (let idx = 0; idx < Math.min(markerCount, 12); idx++) {
        await markers.nth(idx).click({force: true});
        try {
          await popupButton.waitFor({state: "visible", timeout: 1_500});
          const candidateLane = (await popupButton.getAttribute("data-lane-name")) ?? "";
          if (onlineLaneSet.size === 0 || onlineLaneSet.has(candidateLane) || idx >= 5) {
            opened = true;
            break;
          }
        } catch {
          // Try next marker
        }
      }
      if (!opened) {
        throw new Error(`No lane popup opened across ${markerCount} markers under WAN profile`);
      }

      const dwellStart = Date.now();
      await page.waitForTimeout(OPERATOR_JOURNEY_POPUP_DWELL_MS);
      const dwellMs = Date.now() - dwellStart;
      const popupSurvivedDwell = await popupButton.isVisible().catch(() => false);
      const clickedHref = popupSurvivedDwell ? await popupButton.getAttribute("href") : null;
      const clickedLaneName = popupSurvivedDwell ? await popupButton.getAttribute("data-lane-name") : null;
      if (popupSurvivedDwell) {
        laneOpenMaster404Count = 0;
        masterManifestObserved = false;
        await Promise.all([
          page.waitForURL(/\/lane-view\/?(?:\?|$)/, {timeout: this.config.uiTimeoutMs}),
          popupButton.click(),
        ]);
      }
      arrivedLaneName = clickedLaneName ?? "";
      const assessment = assessClickDrivenMapJourney({
        dwellMs,
        popupSurvivedDwell,
        clickedHref,
        clickedLaneName,
        finalUrl: page.url(),
      });
      const passed = assessment.passed && wanPageErrors === 0 && wanHttp5xx === 0;
      return {
        passed,
        observed: `${assessment.summary}; pageErrors=${wanPageErrors}; http5xx=${wanHttp5xx}` +
          (assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""),
      };
    });

    await this.check({
      scenario: "operator-journey-wan",
      category: "wan-video",
      action: "sustain 50s live HLS playback under WAN latency without stalls, skips, or timeout crash",
      target: arrivedLaneName || this.config.testLaneLabel,
      expected: `live video starts within ${WAN_VIDEO_MAX_STARTUP_MS / 1000}s with <= ${MAX_MASTER_PLAYLIST_404_RETRIES} master.m3u8 404 retries, then sustains >=48s playback (>45s timeout) under WAN with >=30s advance, 0 skipped .ts sequences, 0 post-start keyframe flashes, 0 error overlays, >=3 playlist depth, and Cache-Control: no-store on .m3u8 & .ts`,
    }, async () => {
      const tsSamples: HlsSegmentSample[] = [];
      let tsRequestsObserved = 0;
      let tsHttpErrorCount = 0;
      let manifestHttpErrorCount = 0;
      let manifestNoStoreObserved = false;
      let segmentNoStoreObserved = false;
      let maxObservedPlaylistDepth = 0;
      let auditStarted = false;
      const errorsBeforeVideo = wanPageErrors;

      const onHlsResponse = async (response: Response) => {
        const url = response.url();
        const status = response.status();
        const cacheHeader = response.headers()["cache-control"] ?? "";
        if (/\.m3u8(?:\?|$)/i.test(url)) {
          if (status === 200) {
            if (/no-store/i.test(cacheHeader)) manifestNoStoreObserved = true;
            try {
              const body = await response.text();
              const variants = parseLiveHlsMasterVariants(body);
              if (variants.length > 1 || /(?:^|\/)master\.m3u8(?:\?|$)/i.test(url)) {
                masterManifestObserved = true;
              } else {
                const segs = parseLiveHlsManifestSegments(body);
                if (segs.length > maxObservedPlaylistDepth) {
                  maxObservedPlaylistDepth = segs.length;
                }
              }
            } catch {
              // Response body may be evicted on fast navigation
            }
          } else if (auditStarted && status >= 400) {
            manifestHttpErrorCount++;
          }
          return;
        }
        if (/\.ts(?:\?|$)/i.test(url)) {
          if (status === 200) {
            tsRequestsObserved++;
            if (/no-store/i.test(cacheHeader)) segmentNoStoreObserved = true;
            if (auditStarted) {
              const sample = parseHlsSegmentSample(url);
              if (sample !== null) tsSamples.push(sample);
            }
          } else if (auditStarted && status >= 400) {
            tsHttpErrorCount++;
          }
        }
      };

      page.on("response", onHlsResponse);
      try {
        // On scoped hosts (e.g. Windows 11 with a subset of online lanes), switch to the guaranteed
        // online test lane if the clicked map marker happened to belong to a stopped lane.
        if (
          this.config.expectedOnlineLanes.length > 0 &&
          arrivedLaneName &&
          !this.config.expectedOnlineLanes.includes(arrivedLaneName)
        ) {
          laneOpenMaster404Count = 0;
          masterManifestObserved = false;
          arrivedLaneName = this.config.testLaneLabel;
          await this.goto(page, `/lane-view/?name=${encodeURIComponent(this.config.testLaneLabel)}`);
        }

        const video = page.locator("video").first();
        const videoWaitStartMs = Date.now();
        await this.waitForLiveVideoReady(page, `${arrivedLaneName || this.config.testLaneLabel} WAN live HLS`, 15_000);
        // Wait for preparing overlay to clear completely after startup before beginning sustained audit.
        await page.locator('[data-testid="live-video-preparing"]').waitFor({state: "hidden", timeout: 10_000}).catch(() => undefined);
        const startupMs = Date.now() - videoWaitStartMs;

        const startTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
        auditStarted = true;
        const auditBeginMs = Date.now();
        let postStartPreparingOverlayCount = 0;
        let postStartErrorOverlayCount = 0;
        let lastTime = startTime;
        let accumulatedAdvanceSec = 0;

        // Sample every 2 s for 50 s (strictly exceeding HLSVideoComponent's 45 s preparationTimer).
        const targetDurationMs = OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS + 2_000;
        while (Date.now() - auditBeginMs < targetDurationMs) {
          await page.waitForTimeout(2_000);
          const preparingVisible = await page.locator('[data-testid="live-video-preparing"]').isVisible().catch(() => false);
          const errorVisible = await page.locator('[data-testid="live-video-error"]').isVisible().catch(() => false);
          if (preparingVisible) postStartPreparingOverlayCount++;
          if (errorVisible) postStartErrorOverlayCount++;
          const currentTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime).catch(() => lastTime);
          if (Number.isFinite(currentTime) && currentTime > lastTime) {
            accumulatedAdvanceSec += currentTime - lastTime;
          }
          if (Number.isFinite(currentTime)) {
            lastTime = currentTime;
          }
        }

        const auditDurationMs = Date.now() - auditBeginMs;
        const continuity = analyzeHlsSegmentContinuity(tsSamples);
        const assessment = assessSustainedWanHlsPlayback({
          startupMs,
          master404Count: laneOpenMaster404Count,
          auditDurationMs,
          netPlaybackAdvanceSec: accumulatedAdvanceSec,
          tsRequestsObserved,
          tsHttpErrorCount,
          manifestHttpErrorCount,
          skippedSegmentGaps: continuity.skippedSegmentGaps,
          postStartPreparingOverlayCount,
          postStartErrorOverlayCount,
          manifestNoStoreObserved,
          segmentNoStoreObserved,
          maxObservedPlaylistDepth,
          pageErrorCount: wanPageErrors - errorsBeforeVideo,
        });
        return {
          passed: assessment.passed,
          observed: `${assessment.summary}; uniqueTs=${continuity.uniqueCount}; master=${masterManifestObserved}` +
            (continuity.skippedTransitions.length ? `; skipped=${continuity.skippedTransitions.join(",")}` : "") +
            (assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""),
        };
      } finally {
        page.off("response", onHlsResponse);
      }
    });

    await this.check({
      scenario: "operator-journey-wan",
      category: "wan-abr",
      action: `verify weak-cellular (${CELLULAR_ABR_DOWN_MBPS} Mbps / ${CELLULAR_ABR_LATENCY_MS} ms) HLS ABR downgrade and quality selector`,
      target: arrivedLaneName || this.config.testLaneLabel,
      expected: `when a dual-stream substream is configured, throttling to 1.2 Mbps / 180 ms downgrades seamlessly to low.m3u8 + low*.ts (Cache-Control: no-store, 0 low-tier HTTP errors, <= ${MAX_MASTER_PLAYLIST_404_RETRIES} master.m3u8 404 retries) with >=10s smooth playback, 0 keyframe-preparing flashes, 0 error overlays, and interactive Auto/High/Low quality control`,
    }, async () => {
      const qualitySelect = page.locator('[data-testid="live-video-quality-select"]');
      const qualitySelectorVisible = await qualitySelect.isVisible().catch(() => false);
      const dualStreamAvailable = masterManifestObserved || qualitySelectorVisible;
      const errorsBeforeAbr = wanPageErrors;

      let lowPlaylistObserved = false;
      let lowPlaylistNoStoreObserved = false;
      let lowPlaylistHttpErrorCount = 0;
      let lowSegmentsObserved = 0;
      let lowSegmentNoStoreObserved = false;
      let lowSegmentHttpErrorCount = 0;
      let abrMaster404Count = 0;
      let abrCdp: CDPSession | null = cdp;
      let createdTempCdp = false;

      const onAbrResponse = (response: Response) => {
        const url = response.url();
        const status = response.status();
        const cacheHeader = response.headers()["cache-control"] ?? "";
        if (/(?:^|\/)master\.m3u8(?:\?|$)/i.test(url)) {
          if (status === 200) {
            masterManifestObserved = true;
          } else if (status === 404) {
            abrMaster404Count++;
          }
          return;
        }
        if (/(?:^|\/)low\.m3u8(?:\?|$)/i.test(url)) {
          if (status === 200) {
            lowPlaylistObserved = true;
            if (/no-store/i.test(cacheHeader)) lowPlaylistNoStoreObserved = true;
          } else if (status >= 400) {
            lowPlaylistHttpErrorCount++;
          }
          return;
        }
        if (/(?:^|\/)low\d+\.ts(?:\?|$)/i.test(url)) {
          if (status === 200) {
            lowSegmentsObserved++;
            if (/no-store/i.test(cacheHeader)) lowSegmentNoStoreObserved = true;
          } else if (status >= 400) {
            lowSegmentHttpErrorCount++;
          }
        }
      };

      page.on("response", onAbrResponse);
      try {
        if (!abrCdp) {
          abrCdp = await page.context().newCDPSession(page);
          await abrCdp.send("Network.enable");
          createdTempCdp = true;
        }
        await abrCdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: CELLULAR_ABR_LATENCY_MS,
          downloadThroughput: Math.round((CELLULAR_ABR_DOWN_MBPS * 1_000_000) / 8),
          uploadThroughput: Math.round((CELLULAR_ABR_UP_MBPS * 1_000_000) / 8),
        });

        const video = page.locator("video").first();
        let lastTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime).catch(() => 0);
        let accumulatedAdvanceSec = 0;
        let postStartPreparingOverlayCount = 0;
        let postStartErrorOverlayCount = 0;

        const abrStartMs = Date.now();
        while (Date.now() - abrStartMs < CELLULAR_ABR_AUDIT_MS) {
          await page.waitForTimeout(2_000);
          const preparingVisible = await page.locator('[data-testid="live-video-preparing"]').isVisible().catch(() => false);
          const errorVisible = await page.locator('[data-testid="live-video-error"]').isVisible().catch(() => false);
          if (preparingVisible) postStartPreparingOverlayCount++;
          if (errorVisible) postStartErrorOverlayCount++;
          const currentTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime).catch(() => lastTime);
          if (Number.isFinite(currentTime) && currentTime > lastTime) {
            accumulatedAdvanceSec += currentTime - lastTime;
          }
          if (Number.isFinite(currentTime)) {
            lastTime = currentTime;
          }
        }

        let qualityOptionCount = 0;
        let manualSelectLowWorked = false;
        let manualRestoreAutoWorked = false;
        if (qualitySelectorVisible) {
          const optionValues = await qualitySelect.locator("option").evaluateAll((nodes) =>
            nodes.map((node) => (node as HTMLOptionElement).value),
          );
          qualityOptionCount = optionValues.length;
          // Options are ordered [Auto (-1), High, ..., Low]; pick the lowest tier option.
          const lowOptionValue = optionValues[optionValues.length - 1];
          if (lowOptionValue && lowOptionValue !== "-1") {
            await qualitySelect.selectOption(lowOptionValue);
            const selectedLow = await qualitySelect.inputValue().catch(() => "");
            manualSelectLowWorked = selectedLow === lowOptionValue;
            await page.waitForTimeout(1_000);
            await qualitySelect.selectOption("-1");
            const restoredAuto = await qualitySelect.inputValue().catch(() => "");
            manualRestoreAutoWorked = restoredAuto === "-1";
          }
        }

        const assessment = assessCellularAbrDowngrade({
          dualStreamAvailable,
          masterManifestObserved,
          lowPlaylistObserved,
          lowPlaylistNoStoreObserved,
          lowSegmentsObserved,
          lowSegmentNoStoreObserved,
          qualitySelectorVisible,
          qualityOptionCount,
          manualSelectLowWorked,
          manualRestoreAutoWorked,
          netPlaybackAdvanceSec: accumulatedAdvanceSec,
          postStartPreparingOverlayCount,
          postStartErrorOverlayCount,
          pageErrorCount: wanPageErrors - errorsBeforeAbr,
          master404Count: abrMaster404Count,
          lowPlaylistHttpErrorCount,
          lowSegmentHttpErrorCount,
        });
        return {
          passed: assessment.passed,
          observed: assessment.summary +
            (assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""),
        };
      } finally {
        page.off("response", onAbrResponse);
        if (abrCdp) {
          if (createdTempCdp) {
            await abrCdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 0,
              downloadThroughput: -1,
              uploadThroughput: -1,
            }).catch(() => undefined);
            await abrCdp.detach().catch(() => undefined);
          } else {
            await abrCdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: wanProfile.latencyMs,
              downloadThroughput: wanProfile.downloadBytesPerSec,
              uploadThroughput: wanProfile.uploadBytesPerSec,
            }).catch(() => undefined);
          }
        }
      }
    });

    await this.check({
      scenario: "operator-journey-wan",
      category: "wan-ui-integrity",
      action: "dwell on /health under WAN + live polling and sweep visible text for rendered contract leaks",
      target: "/health",
      expected: "click-driven navigation to /health stays interactive after 2s dwell with 0 NaN/undefined/raw-URN/raw-i18n leaks and 0 page/5xx errors",
    }, async () => {
      const healthNav = page.locator('a[href="/health"], a[href="/health/"]').first();
      if (await healthNav.isVisible().catch(() => false)) {
        await Promise.all([
          page.waitForURL(/\/health\/?(?:\?|$)/, {timeout: this.config.uiTimeoutMs}),
          healthNav.click(),
        ]);
      } else {
        await this.goto(page, "/health");
      }
      await page.waitForTimeout(OPERATOR_JOURNEY_HEALTH_DWELL_MS);
      const visibleText = await page.evaluate(() => document.body?.innerText ?? "");
      const corruptions = findRenderedUiCorruptionTokens(visibleText);
      const passed = corruptions.length === 0 && wanPageErrors === 0 && wanHttp5xx === 0;
      return {
        passed,
        observed: `textChars=${visibleText.length}; corruptions=${corruptions.join(",") || "none"}; pageErrors=${wanPageErrors}; http5xx=${wanHttp5xx}`,
      };
    });

    await this.check({
      scenario: "operator-journey-wan",
      category: "responsive",
      action: "sweep phone (360x800), tablet (768x1024), and desktop (1280x800) viewports for overflow and tap targets",
      target: "/ across 3 viewports",
      expected: "0 horizontal overflow across 360px/768px/1280px viewports and >=40x40px visible navbar-language-selector on 360px phone width",
    }, async () => {
      await this.goto(page, "/");
      await page.locator("header.MuiAppBar-root").first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      const viewports: ReadonlyArray<{label: string; width: number; height: number}> = [
        {label: "phone", width: 360, height: 800},
        {label: "tablet", width: 768, height: 1024},
        {label: "desktop", width: 1280, height: 800},
      ];
      const samples: ViewportSweepSample[] = [];
      for (const vp of viewports) {
        await page.setViewportSize({width: vp.width, height: vp.height});
        if (vp.width <= 480) {
          // Wait for MUI useMediaQuery to switch from the desktop FormControl <div> to the
          // compact handheld <button data-testid="navbar-language-selector"> (>= 44x44 px).
          await page.locator('button[data-testid="navbar-language-selector"]')
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
            .catch(() => undefined);
        } else {
          await page.waitForTimeout(400);
        }
        const overflow = await page.evaluate(() =>
          Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
        );
        const sample: ViewportSweepSample = {
          label: vp.label,
          width: vp.width,
          height: vp.height,
          horizontalOverflowPx: overflow,
        };
        if (vp.width <= 480) {
          const langTrigger = page.locator('button[data-testid="navbar-language-selector"]');
          const visible = await langTrigger.isVisible().catch(() => false);
          sample.mobileLanguageSelectorVisible = visible;
          if (visible) {
            const box = await langTrigger.boundingBox();
            sample.mobileLanguageSelectorWidth = Math.round(box?.width ?? 0);
            sample.mobileLanguageSelectorHeight = Math.round(box?.height ?? 0);
          }
        }
        samples.push(sample);
      }
      const assessment = assessViewportSweep(samples);
      return {
        passed: assessment.passed,
        observed: `${assessment.summary}${assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""}`,
      };
    });
  } finally {
    page.off("pageerror", onPageError);
    page.off("response", onGeneralResponse);
    if (cdp) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      }).catch((err: unknown) => {
        console.warn(`[operator-journey-wan] failed to reset CDP network emulation: ${describeError(err)}`);
      });
      await cdp.detach().catch(() => undefined);
    }
    await page.close().catch(() => undefined);
  }

  const activeLane =
    arrivedLaneName &&
    (this.config.expectedOnlineLanes.length === 0 || this.config.expectedOnlineLanes.includes(arrivedLaneName))
      ? arrivedLaneName
      : this.config.testLaneLabel;

  await this.check({
    scenario: "operator-journey-wan",
    category: "dark-mode-contrast",
    action: "sweep desktop and mobile (412x915) dark-mode WCAG AA contrast, dark surface luminance, and mobile overflow",
    target: `/, /map, /event-log/, /lane-view/?name=${activeLane}, /health (colorScheme=dark)`,
    expected: `all 5 routes render dark surfaces (luminance < ${DARK_MODE_MAX_SURFACE_LUMINANCE}) on desktop (${DARK_MODE_DESKTOP_VIEWPORT.width}x${DARK_MODE_DESKTOP_VIEWPORT.height}) and mobile (${DARK_MODE_MOBILE_VIEWPORT.width}x${DARK_MODE_MOBILE_VIEWPORT.height}), /map .popup-button achieves WCAG AA contrast >= ${DARK_MODE_MIN_CONTRAST_RATIO}:1 on a dark surface, mobile horizontal overflow <= ${DARK_MODE_MAX_OVERFLOW_PX}px, and 0 UI corruptions/page/5xx errors`,
  }, async () => {
    const darkRoutes: ReadonlyArray<{label: string; path: string; isMap?: boolean}> = [
      {label: "/", path: "/"},
      {label: "/map", path: "/map", isMap: true},
      {label: "/event-log/", path: "/event-log/"},
      {label: "/lane-view/", path: `/lane-view/?name=${encodeURIComponent(activeLane)}`},
      {label: "/health", path: "/health"},
    ];
    const darkViewports: ReadonlyArray<{label: "desktop" | "mobile"; width: number; height: number}> = [
      {label: "desktop", width: DARK_MODE_DESKTOP_VIEWPORT.width, height: DARK_MODE_DESKTOP_VIEWPORT.height},
      {label: "mobile", width: DARK_MODE_MOBILE_VIEWPORT.width, height: DARK_MODE_MOBILE_VIEWPORT.height},
    ];
    const routeSamples: DarkModeRouteSample[] = [];
    let darkPageErrors = 0;
    let darkHttp5xx = 0;

    await this.browser.withAuthenticatedUserContext(
      this.config.oscarUsername,
      this.config.oscarPassword,
      async (darkCtx) => {
        for (const vp of darkViewports) {
          const darkPage = await darkCtx.newPage();
          const onDarkPageError = () => {
            darkPageErrors++;
          };
          const onDarkResponse = (response: Response) => {
            if (response.status() >= 500) darkHttp5xx++;
          };
          darkPage.on("pageerror", onDarkPageError);
          darkPage.on("response", onDarkResponse);
          try {
            await darkPage.setViewportSize({width: vp.width, height: vp.height});
            for (const route of darkRoutes) {
              await this.goto(darkPage, route.path);
              await darkPage.locator("header.MuiAppBar-root").first()
                .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
                .catch(() => undefined);

              let mapPopupButton: DarkModePopupButtonSample | undefined;
              if (route.isMap) {
                const markers = darkPage.locator("#mapcontainer .leaflet-marker-icon");
                await markers.first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
                const markerCount = await markers.count();
                const popupButtonLoc = darkPage.locator(
                  ".leaflet-popup-content a.popup-button, .leaflet-popup-content .popup-button",
                ).first();
                let opened = false;
                for (let idx = 0; idx < Math.min(markerCount, 12); idx++) {
                  await markers.nth(idx).click({force: true});
                  try {
                    await popupButtonLoc.waitFor({state: "visible", timeout: 1_500});
                    opened = true;
                    break;
                  } catch {
                    // Try next marker
                  }
                }
                if (opened) {
                  // Allow Leaflet pan animation and 100ms CSS color transition to finish.
                  await darkPage.waitForTimeout(300);
                  mapPopupButton = await darkPage.evaluate(() => {
                    const btn = document.querySelector(
                      ".leaflet-popup-content a.popup-button, .leaflet-popup-content .popup-button",
                    ) as HTMLElement | null;
                    if (!btn) {
                      return {
                        found: false,
                        foregroundColor: "",
                        backgroundStack: [] as string[],
                        popupSurfaceBackgroundStack: [] as string[],
                      };
                    }
                    const foregroundColor = window.getComputedStyle(btn).color;
                    const backgroundStack: string[] = [];
                    let cur: HTMLElement | null = btn;
                    while (cur) {
                      backgroundStack.push(window.getComputedStyle(cur).backgroundColor);
                      cur = cur.parentElement;
                    }
                    const wrapper = btn.closest(".leaflet-popup-content-wrapper") as HTMLElement | null;
                    const popupSurfaceBackgroundStack: string[] = [];
                    let wrapperCur: HTMLElement | null = wrapper;
                    while (wrapperCur) {
                      popupSurfaceBackgroundStack.push(window.getComputedStyle(wrapperCur).backgroundColor);
                      wrapperCur = wrapperCur.parentElement;
                    }
                    return {
                      found: true,
                      foregroundColor,
                      backgroundStack,
                      popupSurfaceBackgroundStack,
                    };
                  });
                } else {
                  mapPopupButton = {
                    found: false,
                    foregroundColor: "",
                    backgroundStack: [],
                    popupSurfaceBackgroundStack: [],
                  };
                }
              } else {
                await darkPage.waitForTimeout(400);
              }

              const layoutSnapshot = await darkPage.evaluate(() => {
                const surfaceBackgroundStack: string[] = [];
                const surfaceRoot = (document.querySelector("main") as HTMLElement | null) ?? document.body;
                let cur: HTMLElement | null = surfaceRoot;
                while (cur) {
                  surfaceBackgroundStack.push(window.getComputedStyle(cur).backgroundColor);
                  cur = cur.parentElement;
                }
                const horizontalOverflowPx = Math.max(
                  0,
                  Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth),
                );
                const visibleText = document.body?.innerText ?? "";
                return {surfaceBackgroundStack, horizontalOverflowPx, visibleText};
              });

              routeSamples.push({
                route: route.label,
                viewportLabel: vp.label,
                width: vp.width,
                height: vp.height,
                surfaceBackgroundStack: layoutSnapshot.surfaceBackgroundStack,
                horizontalOverflowPx: layoutSnapshot.horizontalOverflowPx,
                ...(mapPopupButton ? {mapPopupButton} : {}),
                corruptionTokens: findRenderedUiCorruptionTokens(layoutSnapshot.visibleText),
              });
            }
          } finally {
            darkPage.off("pageerror", onDarkPageError);
            darkPage.off("response", onDarkResponse);
            await darkPage.close().catch(() => undefined);
          }
        }
      },
      {colorScheme: "dark", viewport: DARK_MODE_DESKTOP_VIEWPORT},
    );

    const assessment = assessDarkModeContrastSweep({
      routes: routeSamples,
      pageErrorCount: darkPageErrors,
      http5xxCount: darkHttp5xx,
    });
    return {
      passed: assessment.passed,
      observed: `${assessment.summary}${assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""}`,
    };
  });

  await this.check({
    scenario: "operator-journey-wan",
    category: "wan-http-hygiene",
    action: "verify /sensorhub/ RFC 9110 Content-Type, .m3u8 MIME, HTTPS gateway gzip, <=1 direct /trends fetch, and reload-cache hygiene",
    target: `/lane-view/?name=${activeLane}`,
    expected: `0 invalid /sensorhub/ HTTP 200 Content-Types (e.g. literal "auto"), every .m3u8 returns ${EXPECTED_HLS_MANIFEST_MEDIA_TYPE}, HTTPS /datastreams/.../schema and /diagnostics/.../trends >=${GATEWAY_GZIP_MIN_BYTES}B return gzip/br/zstd, <=${MAX_DIRECT_LANE_VIEW_TRENDS_REQUESTS} /diagnostics/lanes/.../trends request on direct load, and clean session reload with 0 errors`,
  }, async () => {
    interface CapturedCdpResponse extends WanHttpResponseSample {
      contentLengthHeader?: number;
    }

    const initialCdpRecords: CapturedCdpResponse[] = [];
    const reloadCdpRecords: CapturedCdpResponse[] = [];
    const cdpByRequestId = new Map<string, CapturedCdpResponse>();
    let phase: "initial" | "reload" = "initial";
    let initialPageErrorCount = 0;
    let initialHttp5xxCount = 0;
    let reloadCompleted = false;
    let reloadPageErrorCount = 0;
    let reloadHttp5xxCount = 0;
    let reloadMetadataErrorCount = 0;

    await this.browser.withAuthenticatedUserContext(
      this.config.oscarUsername,
      this.config.oscarPassword,
      async (hygieneCtx) => {
        const hygienePage = await hygieneCtx.newPage();
        const hygieneCdp = await hygieneCtx.newCDPSession(hygienePage);
        const pendingBodyReads: Promise<void>[] = [];

        const onHygienePageError = () => {
          if (phase === "initial") initialPageErrorCount++;
          else reloadPageErrorCount++;
        };
        const onCdpResponseReceived = (event: {
          requestId: string;
          response: {
            url: string;
            status: number;
            headers?: Record<string, unknown>;
            fromDiskCache?: boolean;
            fromServiceWorker?: boolean;
          };
        }) => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(event.response.headers ?? {})) {
            headers[k.toLowerCase()] = String(v);
          }
          const rawLen = headers["content-length"];
          const parsedLen = rawLen !== undefined && /^\d+$/.test(rawLen.trim())
            ? Number.parseInt(rawLen.trim(), 10)
            : undefined;
          const entry: CapturedCdpResponse = {
            url: event.response.url,
            status: event.response.status,
            contentType: headers["content-type"] ?? "",
            contentEncoding: headers["content-encoding"] ?? "",
            fromCache: Boolean(event.response.fromDiskCache || event.response.fromServiceWorker),
            ...(parsedLen !== undefined ? {contentLengthHeader: parsedLen} : {}),
          };
          cdpByRequestId.set(event.requestId, entry);
          if (phase === "initial") {
            initialCdpRecords.push(entry);
            if (entry.status >= 500) initialHttp5xxCount++;
          } else {
            reloadCdpRecords.push(entry);
            if (entry.status >= 500) reloadHttp5xxCount++;
            if (
              entry.status >= 400 &&
              isSensorhubPath(entry.url) &&
              !(entry.status === 404 && (isHlsManifestUrl(entry.url) || /\/sensorhub\/buckets\//i.test(entry.url)))
            ) {
              reloadMetadataErrorCount++;
            }
          }
        };
        const onCdpLoadingFinished = (event: {requestId: string; encodedDataLength: number}) => {
          const entry = cdpByRequestId.get(event.requestId);
          if (!entry) return;
          entry.wireBytes = event.encodedDataLength;
          if (entry.status === 200 && !entry.fromCache && isGatewayGzipTargetPath(entry.url)) {
            const readPromise = hygieneCdp
              .send("Network.getResponseBody", {requestId: event.requestId})
              .then((res) => {
                entry.uncompressedBytes = res.base64Encoded
                  ? Buffer.from(res.body, "base64").byteLength
                  : Buffer.byteLength(res.body, "utf8");
              })
              .catch(() => {
                if (!hasCompressedContentEncoding(entry.contentEncoding) && entry.contentLengthHeader !== undefined) {
                  entry.uncompressedBytes = entry.contentLengthHeader;
                }
              });
            pendingBodyReads.push(readPromise);
          }
        };

        hygienePage.on("pageerror", onHygienePageError);
        hygieneCdp.on("Network.responseReceived", onCdpResponseReceived);
        hygieneCdp.on("Network.loadingFinished", onCdpLoadingFinished);
        try {
          await hygieneCdp.send("Network.enable");
          if (wanProfile.enabled) {
            await hygieneCdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: wanProfile.latencyMs,
              downloadThroughput: wanProfile.downloadBytesPerSec,
              uploadThroughput: wanProfile.uploadBytesPerSec,
            });
          }

          await this.goto(hygienePage, `/lane-view/?name=${encodeURIComponent(activeLane)}`);
          await hygienePage.locator("header.MuiAppBar-root").first()
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await this.waitForLiveVideoReady(hygienePage, `${activeLane} WAN HTTP hygiene initial load`, 15_000)
            .catch(() => undefined);
          // Allow Redux lane label -> URN hydration & schema/trends fetches to settle completely.
          await hygienePage.waitForTimeout(3_000);
          await Promise.allSettled(pendingBodyReads);

          phase = "reload";
          pendingBodyReads.length = 0;
          const reloadResponse = await hygienePage.reload({waitUntil: "domcontentloaded"});
          const reloadStatus = reloadResponse?.status() ?? 0;
          await hygienePage.locator("header.MuiAppBar-root").first()
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await this.waitForLiveVideoReady(hygienePage, `${activeLane} WAN HTTP hygiene reload`, 15_000)
            .catch(() => undefined);
          await hygienePage.waitForTimeout(2_000);
          await Promise.allSettled(pendingBodyReads);
          const reloadVisibleText = await hygienePage.evaluate(() => document.body?.innerText ?? "");
          const reloadCorruptions = findRenderedUiCorruptionTokens(reloadVisibleText);
          reloadCompleted = reloadStatus >= 200 && reloadStatus < 400 && reloadCorruptions.length === 0;
        } finally {
          hygienePage.off("pageerror", onHygienePageError);
          hygieneCdp.off("Network.responseReceived", onCdpResponseReceived);
          hygieneCdp.off("Network.loadingFinished", onCdpLoadingFinished);
          await hygieneCdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          }).catch(() => undefined);
          await hygieneCdp.detach().catch(() => undefined);
          await hygienePage.close().catch(() => undefined);
        }
      },
    );

    const assessment = assessWanHttpHygiene({
      initialResponses: initialCdpRecords,
      initialPageErrorCount,
      initialHttp5xxCount,
      reloadCompleted,
      reloadResponses: reloadCdpRecords,
      reloadPageErrorCount,
      reloadHttp5xxCount,
      reloadMetadataErrorCount,
    });
    return {
      passed: assessment.passed,
      observed: `${assessment.summary}${assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""}`,
    };
  });

  await this.check({
    scenario: "operator-journey-wan",
    category: "mid-startup-abr-stepdown",
    action: `step down CDP bandwidth (${MID_STARTUP_ABR_INITIAL_DOWN_MBPS} Mbps -> ${MID_STARTUP_ABR_STEPDOWN_DOWN_MBPS} Mbps / ${MID_STARTUP_ABR_STEPDOWN_LATENCY_MS} ms) right on master.m3u8 HTTP 200`,
    target: activeLane,
    expected: `<video> starts playing without wedging in readyState=4/paused=true across mid-startup bandwidth step-down, stays unpaused with readyState>=2, advances >=${MID_STARTUP_ABR_MIN_ADVANCE_SEC}s over ${MID_STARTUP_ABR_OBSERVATION_MS / 1000}s, and incurs 0 fatal errors`,
  }, async () => {
    let dualStreamLane = false;
    let stepDownTriggered = false;
    let startupSucceeded = false;
    let finalPaused = true;
    let finalReadyState = 0;
    let wedgedReadyState4PausedSamples = 0;
    let observationDurationMs = 0;
    let netPlaybackAdvanceSec = 0;
    let lowPlaylistObserved = false;
    let lowSegmentsObserved = 0;
    let fatalErrorOverlayCount = 0;
    let stepDownPageErrors = 0;
    let stepDownHttp5xx = 0;

    await this.browser.withAuthenticatedUserContext(
      this.config.oscarUsername,
      this.config.oscarPassword,
      async (stepDownCtx) => {
        const stepDownPage = await stepDownCtx.newPage();
        const stepDownCdp = await stepDownCtx.newCDPSession(stepDownPage);
        let stepDownPromise: Promise<void> | null = null;
        const pendingManifestReads: Promise<void>[] = [];

        const onStepDownPageError = () => {
          stepDownPageErrors++;
        };
        const triggerWeakLteStepDown = () => {
          if (stepDownTriggered) return;
          stepDownTriggered = true;
          stepDownPromise = stepDownCdp
            .send("Network.emulateNetworkConditions", {
              offline: false,
              latency: MID_STARTUP_ABR_STEPDOWN_LATENCY_MS,
              downloadThroughput: Math.round((MID_STARTUP_ABR_STEPDOWN_DOWN_MBPS * 1_000_000) / 8),
              uploadThroughput: Math.round((MID_STARTUP_ABR_STEPDOWN_UP_MBPS * 1_000_000) / 8),
            })
            .then(() => undefined, () => undefined);
        };
        const onStepDownResponse = (response: Response) => {
          const url = response.url();
          const status = response.status();
          if (status >= 500) {
            stepDownHttp5xx++;
          }
          if (status !== 200) return;
          if (/(?:^|\/)master\.m3u8(?:\?|$)/i.test(url)) {
            triggerWeakLteStepDown();
            pendingManifestReads.push(
              response
                .text()
                .then((body) => {
                  const variants = parseLiveHlsMasterVariants(body);
                  if (variants.length >= 2 || (/live\.m3u8/i.test(body) && /low\.m3u8/i.test(body))) {
                    dualStreamLane = true;
                  }
                })
                .catch(() => undefined),
            );
            return;
          }
          if (/(?:^|\/)live\.m3u8(?:\?|$)/i.test(url)) {
            // Single-stream lanes do not emit master.m3u8; still enforce mid-startup step-down continuity.
            triggerWeakLteStepDown();
            return;
          }
          if (/(?:^|\/)low\.m3u8(?:\?|$)/i.test(url)) {
            lowPlaylistObserved = true;
            return;
          }
          if (/(?:^|\/)low\d+\.ts(?:\?|$)/i.test(url)) {
            lowSegmentsObserved++;
          }
        };

        stepDownPage.on("pageerror", onStepDownPageError);
        stepDownPage.on("response", onStepDownResponse);
        try {
          await stepDownCdp.send("Network.enable");
          await stepDownCdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: MID_STARTUP_ABR_INITIAL_LATENCY_MS,
            downloadThroughput: Math.round((MID_STARTUP_ABR_INITIAL_DOWN_MBPS * 1_000_000) / 8),
            uploadThroughput: Math.round((MID_STARTUP_ABR_INITIAL_UP_MBPS * 1_000_000) / 8),
          });

          await this.goto(stepDownPage, `/lane-view/?name=${encodeURIComponent(activeLane)}`);
          const video = stepDownPage.locator("video").first();
          await video.waitFor({state: "attached", timeout: this.config.uiTimeoutMs});

          const startupDeadlineMs = Date.now() + 25_000;
          let lastState = {paused: true, readyState: 0, currentTime: 0, videoWidth: 0, videoHeight: 0};
          while (Date.now() < startupDeadlineMs) {
            const errVisible = await stepDownPage.locator('[data-testid="live-video-error"]').isVisible().catch(() => false);
            if (errVisible) {
              fatalErrorOverlayCount++;
              break;
            }
            lastState = await video.evaluate((el: HTMLVideoElement) => ({
              paused: el.paused,
              readyState: el.readyState,
              currentTime: el.currentTime,
              videoWidth: el.videoWidth,
              videoHeight: el.videoHeight,
            })).catch(() => ({paused: true, readyState: 0, currentTime: 0, videoWidth: 0, videoHeight: 0}));
            if (!lastState.paused && lastState.readyState >= 2 && lastState.videoWidth > 0 && lastState.videoHeight > 0) {
              startupSucceeded = true;
              break;
            }
            await stepDownPage.waitForTimeout(500);
          }

          if (stepDownPromise) {
            await stepDownPromise;
          }
          await Promise.allSettled(pendingManifestReads);

          if (!startupSucceeded && lastState.readyState >= 4 && lastState.paused) {
            wedgedReadyState4PausedSamples++;
          }

          let lastTime = Number.isFinite(lastState.currentTime) ? lastState.currentTime : 0;
          finalPaused = lastState.paused;
          finalReadyState = lastState.readyState;

          const obsStartMs = Date.now();
          while (Date.now() - obsStartMs < MID_STARTUP_ABR_OBSERVATION_MS) {
            await stepDownPage.waitForTimeout(1_000);
            const errVisible = await stepDownPage.locator('[data-testid="live-video-error"]').isVisible().catch(() => false);
            if (errVisible) fatalErrorOverlayCount++;
            const sample = await video.evaluate((el: HTMLVideoElement) => ({
              paused: el.paused,
              readyState: el.readyState,
              currentTime: el.currentTime,
            })).catch(() => ({paused: true, readyState: 0, currentTime: lastTime}));
            finalPaused = sample.paused;
            finalReadyState = sample.readyState;
            if (sample.readyState >= 4 && sample.paused) {
              wedgedReadyState4PausedSamples++;
            }
            if (Number.isFinite(sample.currentTime) && sample.currentTime > lastTime) {
              netPlaybackAdvanceSec += sample.currentTime - lastTime;
            }
            if (Number.isFinite(sample.currentTime)) {
              lastTime = sample.currentTime;
            }
          }
          observationDurationMs = Date.now() - obsStartMs;
        } finally {
          stepDownPage.off("pageerror", onStepDownPageError);
          stepDownPage.off("response", onStepDownResponse);
          await stepDownCdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          }).catch(() => undefined);
          await stepDownCdp.detach().catch(() => undefined);
          await stepDownPage.close().catch(() => undefined);
        }
      },
    );

    const assessment = assessMidStartupAbrStepDown({
      dualStreamLane,
      stepDownTriggered,
      startupSucceeded,
      finalPaused,
      finalReadyState,
      wedgedReadyState4PausedSamples,
      observationDurationMs,
      netPlaybackAdvanceSec,
      lowPlaylistObserved,
      lowSegmentsObserved,
      fatalErrorOverlayCount,
      pageErrorCount: stepDownPageErrors,
      http5xxCount: stepDownHttp5xx,
    });
    return {
      passed: assessment.passed,
      observed: `${assessment.summary}${assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""}`,
    };
  });
}
