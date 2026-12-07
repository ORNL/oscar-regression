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
  assessSustainedWanHlsPlayback,
  assessViewportSweep,
  CELLULAR_ABR_AUDIT_MS,
  CELLULAR_ABR_DOWN_MBPS,
  CELLULAR_ABR_LATENCY_MS,
  CELLULAR_ABR_UP_MBPS,
  findRenderedUiCorruptionTokens,
  OPERATOR_JOURNEY_HEALTH_DWELL_MS,
  OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS,
  OPERATOR_JOURNEY_POPUP_DWELL_MS,
  parseHlsSegmentSample,
  resolveWanEmulationProfile,
  type HlsSegmentSample,
  type ViewportSweepSample,
} from "../operator-journey-wan-oracle.js";
import {describeError} from "../util.js";
import type {ScenarioRunnerHost} from "./index.js";

/**
 * End-to-end click-driven operator journey under realistic WAN / Zero-Trust latency & bandwidth:
 * closes the 5 systemic testing gaps exposed by real remote Hub evaluations:
 *   1. WAN RTT + throughput emulation (CDP Network.emulateNetworkConditions, or direct real 5G WAN)
 *   2. Click-only human navigation with multi-second dwell under live 50-lane telemetry
 *   3. Sustained 50 s (> 45 s preparation timeout) live HLS playback audit (0 skips, 0 flashes, 0 crashes)
 *   4. Live-load dwell + rendered UI corruption sweep on /health and /lane-view
 *   5. Multi-viewport responsive sweep (360x800 phone, 768x1024 tablet, 1280x800 desktop)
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
}
