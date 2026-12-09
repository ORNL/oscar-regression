package org.ornl.oscar.seeder;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.duckdb.DuckDBAppender;
import org.duckdb.DuckDBConnection;
import org.sensorhub.impl.datastore.postgis.archive.ArchiveCatalog;
import org.sensorhub.impl.datastore.postgis.archive.OcrBloomFilter;
import org.sensorhub.impl.datastore.postgis.archive.SeederArchiveBridge;
import org.sensorhub.impl.datastore.postgis.archive.SpatialEnvelopeExtractor;

import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Stage 1: Generates the complete 10-year searchable event plane (120+
 * {@code MONTHLY_EVENTS} including multi-part holiday rollovers, 30
 * {@code DAILY_EVENTS}, 46 {@code RAW_EVENTS}, 12 late-arriving overlapping
 * generations, and a 7-day Year-1 legacy {@code archive_version=1 RAW_GATED}
 * slice) plus cross-linked retained media sets, OCR crops, adjudication
 * artifacts ({@code .n42}, WebID JSON, {@code .uffref.json}), historical
 * {@code reports/}, {@code oscar-identity.json}, {@code uff_schedule.tsv},
 * {@code ten-year-ground-truth.json}, and PostgreSQL {@code COPY} TSVs.
 */
public final class EventAndBucketsGenerator {

    public static final long IDS_PER_DAY = 8_500_000L;
    public static final long EVENT_IDS_PER_DAY = 500_000L;

    private static final String[] NORM_ISOTOPES = {"K-40", "Ra-226", "Th-232", "K-40", "Ra-226"};
    private static final String[] NORM_COMMODITIES = {
            "Potash fertilizer shipment (K-40)", "Glazed ceramic tiles (Ra-226/Th-232)",
            "Granite countertop slabs (Th-232)", "Fresh banana reefer container (K-40)",
            "Bentonite cat litter pallets (Ra-226)"
    };
    private static final String[] MEDICAL_ISOTOPES = {"Tc-99m", "I-131", "F-18", "Lu-177"};
    private static final String[] CALIBRATION_ISOTOPES = {"Cs-137", "Co-60", "Cf-252"};
    private static final String[] OPERATORS = {
            "admin", "j.martinez", "k.patel", "m.chen", "r.brooks", "s.kovalenko",
            "t.okonkwo", "a.alvarez", "d.foster", "l.nguyen", "c.henderson", "e.wright"
    };

    private record EventWindowTask(
            String profile,
            int archiveVersion,
            LocalDate startDate,
            LocalDate endDateExclusive,
            Instant windowStart,
            Instant windowEnd,
            boolean isOverlappingBackfill,
            int partIndex) {}

    public record MediaSample(Path[] frames, String[] sha256s, long[] bytes) {}

    private EventAndBucketsGenerator() {}

    public static void generateAll(
            TenYearTimeline timeline,
            CatalogMetadata meta,
            Path seedDir,
            Path archiveRoot,
            Path oscarStateRoot,
            Path tsvDir,
            int threads) throws Exception {
        generateAll(timeline, meta, seedDir, archiveRoot, oscarStateRoot, tsvDir, threads, StorageLayout.SHARDED_V44, 0);
    }

    public static void generateAll(
            TenYearTimeline timeline,
            CatalogMetadata meta,
            Path seedDir,
            Path archiveRoot,
            Path oscarStateRoot,
            Path tsvDir,
            int threads,
            StorageLayout layout,
            int seedMediaQueueCount) throws Exception {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        Files.createDirectories(tsvDir);
        Files.createDirectories(archiveRoot.resolve("datasets/observations"));
        Path filesRoot = oscarStateRoot.resolve("files");
        Path videosBucket = filesRoot.resolve("videos");
        Path mediaEventsRoot = effectiveLayout.isShardedV44()
                ? videosBucket.resolve("retained-media/v2/events")
                : videosBucket.resolve("retained-media/v1/events");
        Path mediaIndexRoot = videosBucket.resolve("retained-media/v1/retention-processed-index");
        Path ocrCropsRoot = filesRoot.resolve("ocr/crops");
        Path adjBucket = filesRoot.resolve("adjudication");
        Path reportsBucket = filesRoot.resolve("reports");
        Path spreadsheetsBucket = filesRoot.resolve("spreadsheets");
        Path sitemapBucket = filesRoot.resolve("sitemap");
        for (Path p : List.of(videosBucket, mediaEventsRoot, mediaIndexRoot, ocrCropsRoot, adjBucket, reportsBucket, spreadsheetsBucket, sitemapBucket)) {
            Files.createDirectories(p);
        }

        // Copy real media & template files onto the btrfs filesystem once so cp --reflink=always shares zero-copy blocks!
        Path reflinkPool = oscarStateRoot.resolve(".seeder-reflink-pool");
        Files.createDirectories(reflinkPool);
        List<MediaSample> mediaSamples = loadAndStageMediaSamples(seedDir, reflinkPool);
        List<Path> ocrCropPool = stageSeedFiles(seedDir.resolve("ocr"), reflinkPool.resolve("ocr"), ".jpg");
        List<Path> n42Pool = stageSeedFiles(seedDir.resolve("adjudication"), reflinkPool.resolve("n42"), ".n42");
        List<Path> reportPdfPool = stageSeedFiles(seedDir.resolve("reports"), reflinkPool.resolve("reports"), ".pdf");
        List<Path> reportJsonPool = stageSeedFiles(seedDir.resolve("reports"), reflinkPool.resolve("reports_json"), ".json");

        // Stage realistic oscar_state config.json, 25 rolling backups, identity store (180 users), & read state
        stageOscarStateFiles(seedDir, oscarStateRoot, adjBucket);

        // Build complete 10-year list of event generations:
        //  - 2016-12-01..2016-12-07: legacy archive_version=1 RAW_GATED (7d x 8 3-hour blocks = 56 legacy v1 gens to test mixed v1/v2!)
        //  - 2016-12-08..2026-10-31: MONTHLY_EVENTS (splitting 2022-11 & 2025-11 into 2 disjoint multi-part rollovers!)
        //  - 2026-11-01..2026-11-30: 30 DAILY_EVENTS
        //  - 2026-12-01: 46 RAW_EVENTS (00:00..23:00)
        //  - Plus 12 late-arriving overlapping RAW_EVENTS generations across Years 2-9
        List<EventWindowTask> tasks = buildWindowTasks();
        System.out.printf(Locale.ROOT, "[Events] Built %d event generation tasks across 10 years%n", tasks.size());

        // Per-task TSV outputs merged cleanly at the end -> 100% lock-free parallelism
        Path partsTsvDir = tsvDir.resolve("event_parts");
        Files.createDirectories(partsTsvDir);

        AtomicLong cmdIdGen = new AtomicLong(1000L);
        AtomicLong cmdStatusIdGen = new AtomicLong(1000L);
        AtomicLong totalEventRows = new AtomicLong();
        AtomicLong totalAlarms = new AtomicLong();
        AtomicLong totalAdjudications = new AtomicLong();
        AtomicLong totalMediaSets = new AtomicLong();
        AtomicLong totalUffScheduled = new AtomicLong();
        AtomicInteger tasksDone = new AtomicInteger();

        // Capture verified ground-truth anchors across Years 1..10
        ConcurrentLinkedQueue<Map<String, Object>> groundTruthEvents = new ConcurrentLinkedQueue<>();
        ConcurrentLinkedQueue<String> uffScheduleLines = new ConcurrentLinkedQueue<>();
        ConcurrentLinkedQueue<String> holdLines = new ConcurrentLinkedQueue<>();
        ConcurrentLinkedQueue<String> overlayLines = new ConcurrentLinkedQueue<>();
        ConcurrentLinkedQueue<String> mutableObsLines = new ConcurrentLinkedQueue<>();
        ConcurrentHashMap<Long, LatestRec> latestByStream = new ConcurrentHashMap<>();

        long t0 = System.currentTimeMillis();
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        List<Future<?>> futures = new ArrayList<>();

        for (int idx = 0; idx < tasks.size(); idx++) {
            final int taskIdx = idx;
            final EventWindowTask task = tasks.get(idx);
            futures.add(pool.submit(() -> {
                try {
                    processEventTask(
                            taskIdx, task, timeline, meta,
                            archiveRoot, videosBucket, effectiveLayout, ocrCropsRoot, adjBucket,
                            mediaSamples, ocrCropPool, n42Pool,
                            partsTsvDir, cmdIdGen, cmdStatusIdGen,
                            totalEventRows, totalAlarms, totalAdjudications, totalMediaSets, totalUffScheduled,
                            groundTruthEvents, uffScheduleLines, holdLines, overlayLines, mutableObsLines,
                            latestByStream);
                    int done = tasksDone.incrementAndGet();
                    if (done % 25 == 0 || done == tasks.size()) {
                        double sec = (System.currentTimeMillis() - t0) / 1000.0;
                        System.out.printf(Locale.ROOT,
                                "[Events] %d/%d gens | %,d rows | %,d alarms | %,d adjs | %,d media | %,d UFF | %.1fs%n",
                                done, tasks.size(), totalEventRows.get(), totalAlarms.get(),
                                totalAdjudications.get(), totalMediaSets.get(), totalUffScheduled.get(), sec);
                    }
                } catch (Exception e) {
                    throw new RuntimeException("Event task " + taskIdx + " failed: " + task, e);
                }
            }));
        }
        for (Future<?> f : futures) {
            f.get();
        }
        pool.shutdown();

        // Write secondary buckets & lifecycle tables:
        //  1) ~12,000 historical reports in reports/ bucket (sharded YYYY/MM/ in v4.4.0 layout!)
        generateHistoricalReports(reportsBucket, reportPdfPool, reportJsonPool, 12_000, threads, effectiveLayout);
        //  2) 5-minute retention-processed-index/ files in videos/retained-media/v1/
        generateRetentionIndexFiles(mediaIndexRoot, 720);
        //  2b) Optional sharded catalog-queue/items/00..ff and pressure-queue/items/00..ff
        if (seedMediaQueueCount > 0) {
            seedShardedMediaQueues(videosBucket, effectiveLayout, seedMediaQueueCount);
        }
        //  3) 3,652 daily oscar_backup_epoch rows + 120 monthly oscar_deletion_plan / ledger rows
        writeBackupAndDeletionTsvs(tsvDir, totalEventRows.get(), effectiveLayout);
        //  4) Merge per-task TSVs + write overlays, holds, mutable obs, latest, uff_schedule.tsv, ground-truth.json
        mergeEventTsvs(partsTsvDir, tsvDir, tasks.size(), holdLines, overlayLines, mutableObsLines, latestByStream);

        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("uff_schedule.tsv"), StandardCharsets.UTF_8)) {
            w.write("uff_uuid\tscan_ts\tscanner_id\tcontainer_num\tnoisy_ocr\tlane\tocc_obs_id\tuff_version\tlinked_adj\n");
            for (String line : uffScheduleLines) {
                w.write(line);
                w.write('\n');
            }
        }

        Map<String, Object> gt = new LinkedHashMap<>();
        gt.put("generatedAt", Instant.now().toString());
        gt.put("spanStart", TenYearTimeline.START_INSTANT.toString());
        gt.put("spanEnd", TenYearTimeline.END_INSTANT.toString());
        gt.put("totalEventRows", totalEventRows.get());
        gt.put("totalAlarms", totalAlarms.get());
        gt.put("totalAdjudications", totalAdjudications.get());
        gt.put("totalMediaSets", totalMediaSets.get());
        gt.put("totalUffScheduled", totalUffScheduled.get());
        gt.put("pmtDrifts", timeline.pmtDrifts);
        gt.put("tamperFaults", timeline.tamperFaults);
        gt.put("extendedOccupancyFaults", timeline.extendedOccupancyFaults);
        gt.put("photoEyeChatterFaults", timeline.photoEyeChatterFaults);
        gt.put("he3NeutronFaults", timeline.he3NeutronFaults);
        gt.put("laneOutages", timeline.laneOutages);
        gt.put("powerCutsCount", timeline.powerCuts.size());
        gt.put("rainStormsCount", timeline.rainStorms.size());
        gt.put("frequentContainers", TenYearTimeline.FREQUENT_CONTAINERS);
        gt.put("sampleCrossLinkedAlarms", new ArrayList<>(groundTruthEvents));
        Files.writeString(tsvDir.resolve("ten-year-ground-truth.json"),
                CatalogMetadata.PRETTY_GSON.toJson(gt), StandardCharsets.UTF_8);

        // Clean temporary reflink pool & per-task TSV shards
        deleteQuietly(reflinkPool);
        deleteQuietly(partsTsvDir);
        System.out.printf(Locale.ROOT, "[Events] Complete in %.1fs%n", (System.currentTimeMillis() - t0) / 1000.0);
    }

    private static List<EventWindowTask> buildWindowTasks() {
        List<EventWindowTask> tasks = new ArrayList<>();
        // 1. Legacy v1 RAW_GATED first 7 days (2016-12-01..2016-12-07) — 8 3-hour windows/day = 56 legacy v1 gens
        for (int d = 0; d < 7; d++) {
            LocalDate date = TenYearTimeline.START_DATE.plusDays(d);
            for (int h = 0; h < 24; h += 3) {
                Instant s = date.atTime(h, 0).toInstant(ZoneOffset.UTC);
                Instant e = s.plus(3, ChronoUnit.HOURS);
                tasks.add(new EventWindowTask("RAW_GATED", 1, date, date.plusDays(1), s, e, false, h / 3));
            }
        }
        // 2. MONTHLY_EVENTS from 2016-12-08 through 2026-10-31 (119 months; split peak months 2022-11 & 2025-11!)
        YearMonth ym = YearMonth.of(2016, 12);
        YearMonth lastMonthly = YearMonth.of(2026, 10);
        while (!ym.isAfter(lastMonthly)) {
            LocalDate mStart = ym.equals(YearMonth.of(2016, 12)) ? LocalDate.of(2016, 12, 8) : ym.atDay(1);
            LocalDate mEndExcl = ym.plusMonths(1).atDay(1);
            if (ym.equals(YearMonth.of(2022, 11)) || ym.equals(YearMonth.of(2025, 11))) {
                LocalDate mid = ym.atDay(16);
                tasks.add(new EventWindowTask("MONTHLY_EVENTS", 2, mStart, mid,
                        mStart.atStartOfDay().toInstant(ZoneOffset.UTC),
                        mid.atStartOfDay().toInstant(ZoneOffset.UTC), false, 1));
                tasks.add(new EventWindowTask("MONTHLY_EVENTS", 2, mid, mEndExcl,
                        mid.atStartOfDay().toInstant(ZoneOffset.UTC),
                        mEndExcl.atStartOfDay().toInstant(ZoneOffset.UTC), false, 2));
            } else {
                tasks.add(new EventWindowTask("MONTHLY_EVENTS", 2, mStart, mEndExcl,
                        mStart.atStartOfDay().toInstant(ZoneOffset.UTC),
                        mEndExcl.atStartOfDay().toInstant(ZoneOffset.UTC), false, 0));
            }
            ym = ym.plusMonths(1);
        }
        // 3. DAILY_EVENTS for final completed month (2026-11-01..2026-11-30 = 30 days)
        for (int d = 0; d < 30; d++) {
            LocalDate date = LocalDate.of(2026, 11, 1).plusDays(d);
            tasks.add(new EventWindowTask("DAILY_EVENTS", 2, date, date.plusDays(1),
                    date.atStartOfDay().toInstant(ZoneOffset.UTC),
                    date.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC), false, 0));
        }
        // 4. RAW_EVENTS for current final day 2026-12-01 (46 closed 30-min windows 00:00..23:00)
        LocalDate finalDay = LocalDate.of(2026, 12, 1);
        for (int w = 0; w < 46; w++) {
            Instant s = finalDay.atStartOfDay().toInstant(ZoneOffset.UTC).plus(w * 30L, ChronoUnit.MINUTES);
            tasks.add(new EventWindowTask("RAW_EVENTS", 2, finalDay, finalDay.plusDays(1),
                    s, s.plus(30, ChronoUnit.MINUTES), false, w));
        }
        // 5. 12 late-arriving overlapping backfill RAW_EVENTS across Years 2-9
        for (int i = 0; i < 12; i++) {
            LocalDate d = LocalDate.of(2018 + (i * 8) / 12, 1 + ((i * 5) % 12), 14);
            Instant s = d.atTime(9, 0).toInstant(ZoneOffset.UTC);
            tasks.add(new EventWindowTask("RAW_EVENTS", 2, d, d.plusDays(1),
                    s, s.plus(30, ChronoUnit.MINUTES), true, 90 + i));
        }
        return tasks;
    }

    private record LatestRec(long dsId, UUID genId, long obsId, Long foiId, Instant phenTime, Instant resTime, String json, String profile, String schemaSha) {}

    private static void processEventTask(
            int taskIdx,
            EventWindowTask task,
            TenYearTimeline timeline,
            CatalogMetadata meta,
            Path archiveRoot,
            Path videosBucket,
            StorageLayout layout,
            Path ocrCropsRoot,
            Path adjBucket,
            List<MediaSample> mediaSamples,
            List<Path> ocrCropPool,
            List<Path> n42Pool,
            Path partsTsvDir,
            AtomicLong cmdIdGen,
            AtomicLong cmdStatusIdGen,
            AtomicLong totalEventRows,
            AtomicLong totalAlarms,
            AtomicLong totalAdjudications,
            AtomicLong totalMediaSets,
            AtomicLong totalUffScheduled,
            ConcurrentLinkedQueue<Map<String, Object>> groundTruthEvents,
            ConcurrentLinkedQueue<String> uffScheduleLines,
            ConcurrentLinkedQueue<String> holdLines,
            ConcurrentLinkedQueue<String> overlayLines,
            ConcurrentLinkedQueue<String> mutableObsLines,
            ConcurrentHashMap<Long, LatestRec> latestByStream) throws Exception {

        UUID jobId = UUID.nameUUIDFromBytes(("oscar-10yr-event-job:" + taskIdx + ":" + task.profile() + ":" + task.windowStart() + ":" + task.partIndex()).getBytes(StandardCharsets.UTF_8));
        UUID genId = UUID.nameUUIDFromBytes(("oscar-archive-generation-v1:" + jobId).getBytes(StandardCharsets.UTF_8));
        LocalDate partDate = task.windowStart().atZone(ZoneOffset.UTC).toLocalDate();
        Path relDir = Path.of("datasets/observations/date=" + partDate + "/profile=" + task.profile());
        Path absDir = archiveRoot.resolve(relDir);
        Files.createDirectories(absDir);

        String pqName = "generation-" + genId + ".parquet";
        String mfName = "generation-" + genId + ".manifest.json";
        String scName = "generation-" + genId + ".schemas.json.gz";
        Path pqPath = absDir.resolve(pqName);
        Path mfPath = absDir.resolve(mfName);
        Path scPath = absDir.resolve(scName);
        String pqRel = relDir.resolve(pqName).toString();
        String mfRel = relDir.resolve(mfName).toString();
        String scRel = relDir.resolve(scName).toString();

        boolean projectedV2 = task.archiveVersion() >= 2;
        Random rng = new Random(0x5EED10L + taskIdx * 7919L);

        Map<Long, SeederArchiveBridge.StreamAccumulator> accByStream = new HashMap<>();
        Map<String, Long> eventLocators = new LinkedHashMap<>();
        TreeSet<Long> seenStreams = new TreeSet<>();

        long minId = Long.MAX_VALUE;
        long maxId = Long.MIN_VALUE;
        long rowCount = 0;
        Instant minResTime = null;
        Instant maxResTime = null;

        List<String> cmdRows = new ArrayList<>();
        List<String> cmdStatusRows = new ArrayList<>();

        // Keep 1 candidate alarm per generation for cold overlay injection (across Years 1..9)
        boolean wantOverlay = (task.profile().equals("MONTHLY_EVENTS") && (taskIdx % 1 == 0))
                || (task.profile().equals("DAILY_EVENTS") && (taskIdx % 2 == 0));
        boolean overlayPicked = false;
        long overlayObsId = 0;
        long overlayDsId = 0;
        Long overlayFoiId = null;
        Instant overlayPhen = null;
        String overlayBaseJson = null;
        int overlayBaseMask = 0;
        int overlayLane = 0;

        try (Connection conn = DriverManager.getConnection("jdbc:duckdb:");
             Statement st = conn.createStatement()) {
            st.execute("SET threads = 1");
            st.execute("SET memory_limit = '512MB'");
            if (projectedV2) {
                st.execute("CREATE TABLE ev_rows (" +
                        "id_scope INTEGER, id_value BIGINT, datastream_scope INTEGER, datastream_id BIGINT, " +
                        "foi_scope INTEGER, foi_id BIGINT, phenomenon_time TIMESTAMP, result_time TIMESTAMP, " +
                        "result_json VARCHAR, archive_version INTEGER, profile VARCHAR, " +
                        "ocr_norm VARCHAR, occ_obs_id VARCHAR, event_id VARCHAR, adj_code INTEGER, adj_count INTEGER, " +
                        "gamma_alarm BOOLEAN, neutron_alarm BOOLEAN, max_gamma DOUBLE, max_neutron DOUBLE)");
            } else {
                st.execute("CREATE TABLE ev_rows (" +
                        "id_scope INTEGER, id_value BIGINT, datastream_scope INTEGER, datastream_id BIGINT, " +
                        "foi_scope INTEGER, foi_id BIGINT, phenomenon_time TIMESTAMP, result_time TIMESTAMP, " +
                        "result_json VARCHAR, archive_version INTEGER, profile VARCHAR)");
            }

            DuckDBConnection duckConn = conn.unwrap(DuckDBConnection.class);
            try (DuckDBAppender app = duckConn.createAppender(DuckDBConnection.DEFAULT_SCHEMA, "ev_rows")) {
                LocalDate curDate = task.startDate();
                while (curDate.isBefore(task.endDateExclusive())) {
                    int dayIdx = (int) ChronoUnit.DAYS.between(TenYearTimeline.START_DATE, curDate);
                    long dayBaseId = dayIdx * IDS_PER_DAY + (task.isOverlappingBackfill() ? 450_000L : 1L)
                            + (task.profile().equals("RAW_EVENTS") && !task.isOverlappingBackfill() ? task.partIndex() * 8_000L : 0L)
                            + (task.profile().equals("RAW_GATED") ? task.partIndex() * 40_000L : 0L);
                    long nextId = dayBaseId;

                    int activeLanes = timeline.activeLaneCount(curDate);
                    boolean ocrOn = timeline.isOcrEnabled(curDate);
                    boolean uffOn = timeline.isCargoUffActive(curDate);
                    boolean isPeak = timeline.isPeakRolloverMonth(curDate.getYear(), curDate.getMonthValue());
                    boolean isWithin30d = ChronoUnit.DAYS.between(curDate, TenYearTimeline.END_DATE_EXCLUSIVE) <= 30;
                    boolean isWithin365d = ChronoUnit.DAYS.between(curDate, TenYearTimeline.END_DATE_EXCLUSIVE) <= 365;
                    boolean isFinalDay = curDate.equals(LocalDate.of(2026, 12, 1));

                    long winStartSec = Math.max(curDate.atStartOfDay().toEpochSecond(ZoneOffset.UTC), task.windowStart().getEpochSecond());
                    long winEndSec = Math.min(curDate.plusDays(1).atStartOfDay().toEpochSecond(ZoneOffset.UTC), task.windowEnd().getEpochSecond());
                    if (winEndSec <= winStartSec) {
                        curDate = curDate.plusDays(1);
                        continue;
                    }
                    double dayFraction = (winEndSec - winStartSec) / 86400.0;

                    // Leave siteStatistics for live StatisticsOutput to compute exact allTime/monthly/weekly/daily
                    // observations matching RADHelper.createSiteStatistics() on startup.

                    // Power-cut Sensor Location restart rows in ONLY oscar.obs (if power cut occurred today)
                    if (!task.isOverlappingBackfill()) {
                        for (TenYearTimeline.PowerCutWindow pc : timeline.powerCuts) {
                            if (pc.end().getEpochSecond() >= winStartSec && pc.end().getEpochSecond() < winEndSec) {
                                for (int l = 1; l <= Math.min(activeLanes, 10); l++) {
                                    Long locDs = meta.laneStreams.getOrDefault(l, Map.of()).get("sensorLocation");
                                    if (locDs != null) {
                                        long mutId = nextId++;
                                        double lat = 35.880 + (l % 10) * 0.001;
                                        double lon = -84.160 + (l / 10) * 0.002;
                                        String locJson = String.format(Locale.ROOT,
                                                "{\"time\":\"%s\",\"location\":{\"lat\":%.5f,\"lon\":%.5f,\"alt\":260.0}}",
                                                pc.end(), lat, lon);
                                        mutableObsLines.add(mutId + "\t" + locDs + "\t\\N\t" + formatPgTs(pc.end()) + "\t" + formatPgTs(pc.end()) + "\t" + CatalogMetadata.pgCopyEscape(locJson) + "\t\\N");
                                    }
                                }
                            }
                        }
                    }

                    for (int lane = 1; lane <= activeLanes; lane++) {
                        Map<String, Long> lMap = meta.laneStreams.get(lane);
                        if (lMap == null) continue;
                        Long occDs = lMap.get("occupancy");
                        if (occDs == null) continue;
                        Long emlDs = lMap.get("emlAnalysis");
                        Long ocrDs = lMap.get("vehicleOcr");
                        Long tamperDs = lMap.get("tamper");
                        Long webIdDs = lMap.get("webIdAnalysis");
                        Long n42Ds = lMap.get("n42Report");
                        Long foiId = meta.laneFoiId.get(lane);
                        Long adjCmdDs = meta.laneAdjCmdStream.get(lane);
                        String cam0Uid = meta.laneCam0Uid.getOrDefault(lane, String.format("urn:osh:sensor:ffmpeg:lane:lane-%02d:0", lane));

                        // Skip completely offline lanes (e.g. Lane 42 18-month rebuild)
                        if (timeline.isLaneOffline(lane, curDate, Instant.ofEpochSecond((winStartSec + winEndSec) / 2))
                                && timeline.isLaneOffline(lane, curDate, Instant.ofEpochSecond(winStartSec + 60))) {
                            continue;
                        }

                        // Broken / flapping tamper indicator events + v4.1.0 diagnostic study tampers
                        TenYearTimeline.FaultWindow tamperFw = timeline.activeTamperFault(lane, curDate);
                        if (tamperFw != null && tamperDs != null) {
                            int flips = Math.max(1, (int) Math.round(("TAMPER_STUCK".equals(tamperFw.kind()) ? 4 : 18) * dayFraction));
                            for (int f = 0; f < flips; f++) {
                                long tsSec = winStartSec + rng.nextInt((int) Math.max(1, winEndSec - winStartSec));
                                Instant tTs = Instant.ofEpochSecond(tsSec);
                                if (timeline.isPowerCut(tTs)) continue;
                                boolean tVal = "TAMPER_STUCK".equals(tamperFw.kind()) || (f % 2 == 0);
                                long tid = nextId++;
                                String tJson = String.format(Locale.ROOT, "{\"samplingTime\":\"%s\",\"tamperStatus\":%s}", tTs, tVal);
                                appendRow(app, projectedV2, tid, tamperDs, foiId, tTs, tTs, tJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, tid);
                                maxId = Math.max(maxId, tid);
                                rowCount++;
                                if (minResTime == null || tTs.isBefore(minResTime)) minResTime = tTs;
                                if (maxResTime == null || tTs.isAfter(maxResTime)) maxResTime = tTs;
                            }
                        }
                        if (!task.isOverlappingBackfill() && tamperDs != null) {
                            // Lane19 <30s chattering tamper pairs (DIAG-TAMPER-FLAP)
                            if (timeline.isLane19DiagnosticStudyDay(lane, curDate)) {
                                int pairs = isFinalDay ? 12 : 6;
                                for (int k = 0; k < pairs; k++) {
                                    Instant tOpen = curDate.atTime((k * 2) % 23, 11, (k % 4) * 10).toInstant(ZoneOffset.UTC);
                                    if (tOpen.getEpochSecond() < winStartSec || tOpen.getEpochSecond() >= winEndSec) continue;
                                    Instant tClose = tOpen.plusSeconds(9 + (k % 10));
                                    for (int stIdx = 0; stIdx < 2; stIdx++) {
                                        Instant tTs = stIdx == 0 ? tOpen : tClose;
                                        long tid = nextId++;
                                        appendRow(app, projectedV2, tid, tamperDs, foiId, tTs, tTs,
                                                String.format(Locale.ROOT, "{\"samplingTime\":\"%s\",\"tamperStatus\":%s}", tTs, stIdx == 0),
                                                task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                                latestByStream, genId, meta);
                                        minId = Math.min(minId, tid); maxId = Math.max(maxId, tid); rowCount++;
                                        if (minResTime == null || tTs.isBefore(minResTime)) minResTime = tTs;
                                        if (maxResTime == null || tTs.isAfter(maxResTime)) maxResTime = tTs;
                                    }
                                }
                            }
                            // Lanes 01-05 simultaneous AC power-loss tamper onset (<=30s) on Day -3 (DIAG-POWER-LOSS-TAMPER)
                            if (timeline.isPowerLossTamperStudyDay(lane, curDate)) {
                                Instant onset = curDate.atTime(3, 0, 0).toInstant(ZoneOffset.UTC).plusMillis((lane - 1) * 900L);
                                Instant clear = (lane <= 2)
                                        ? curDate.atTime(4, 30, lane * 2).toInstant(ZoneOffset.UTC)
                                        : curDate.atTime(4, 1, 5 + lane).toInstant(ZoneOffset.UTC);
                                if (onset.getEpochSecond() >= winStartSec && onset.getEpochSecond() < winEndSec) {
                                    long tid1 = nextId++;
                                    appendRow(app, projectedV2, tid1, tamperDs, foiId, onset, onset,
                                            "{\"samplingTime\":\"" + onset + "\",\"tamperStatus\":true}",
                                            task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                            latestByStream, genId, meta);
                                    minId = Math.min(minId, tid1); maxId = Math.max(maxId, tid1); rowCount++;
                                }
                                if (clear.getEpochSecond() >= winStartSec && clear.getEpochSecond() < winEndSec) {
                                    long tid2 = nextId++;
                                    appendRow(app, projectedV2, tid2, tamperDs, foiId, clear, clear,
                                            "{\"samplingTime\":\"" + clear + "\",\"tamperStatus\":false}",
                                            task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                            latestByStream, genId, meta);
                                    minId = Math.min(minId, tid2); maxId = Math.max(maxId, tid2); rowCount++;
                                }
                            }
                            // Lane07 pre-alignment tamper on Day -1 22:10Z
                            if (lane == 7 && ChronoUnit.DAYS.between(curDate, TenYearTimeline.END_DATE_EXCLUSIVE) == 1) {
                                Instant openTs = curDate.atTime(22, 10, 0).toInstant(ZoneOffset.UTC);
                                if (openTs.getEpochSecond() >= winStartSec && openTs.getEpochSecond() < winEndSec) {
                                    long tid1 = nextId++;
                                    long tid2 = nextId++;
                                    appendRow(app, projectedV2, tid1, tamperDs, foiId, openTs, openTs,
                                            "{\"samplingTime\":\"" + openTs + "\",\"tamperStatus\":true}",
                                            task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                            latestByStream, genId, meta);
                                    Instant closeTs = openTs.plusSeconds(180);
                                    appendRow(app, projectedV2, tid2, tamperDs, foiId, closeTs, closeTs,
                                            "{\"samplingTime\":\"" + closeTs + "\",\"tamperStatus\":false}",
                                            task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                            latestByStream, genId, meta);
                                    minId = Math.min(minId, tid1); maxId = Math.max(maxId, tid2); rowCount += 2;
                                }
                            }
                        }

                        // Lane19 ghost <1s occupancies (36 on final day vs 2/d baseline) & mid-day GX reset (DIAG-OCC-SPEED-ANOMALY / DIAG-CONFIG-OR-REBOOT)
                        if (!task.isOverlappingBackfill() && timeline.isLane19DiagnosticStudyDay(lane, curDate)) {
                            int ghostCount = isFinalDay ? 36 : 2;
                            double bgG19 = timeline.gammaBackground(lane, curDate, Instant.ofEpochSecond(winStartSec));
                            double bgN19 = timeline.neutronBackground(lane, curDate);
                            for (int g = 0; g < ghostCount; g++) {
                                Instant gStart = curDate.atTime(6 + (g % 15), (g * 3) % 55, 5).toInstant(ZoneOffset.UTC);
                                if (gStart.getEpochSecond() < winStartSec || gStart.getEpochSecond() >= winEndSec) continue;
                                Instant gEnd = gStart.plusMillis(400);
                                long gid = nextId++;
                                String gJson = buildOccupancyJson(gStart, gEnd, bgG19 * 1.04, bgN19, false, false,
                                        bgN19, 10 + g, List.of(), List.of(), List.of(), null);
                                appendRow(app, projectedV2, gid, occDs, foiId, gEnd, gEnd, gJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, gid); maxId = Math.max(maxId, gid); rowCount++;
                            }
                            Instant resetStart = curDate.atTime(14, 5, 0).toInstant(ZoneOffset.UTC);
                            if (resetStart.getEpochSecond() >= winStartSec && resetStart.getEpochSecond() < winEndSec) {
                                long rid = nextId++;
                                Instant rEnd = resetStart.plusSeconds(9);
                                String rJson = buildOccupancyJson(resetStart, rEnd, bgG19 * 1.05, bgN19, false, false,
                                        bgN19, 1, List.of(), List.of(), List.of(), null);
                                appendRow(app, projectedV2, rid, occDs, foiId, rEnd, rEnd, rJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, rid); maxId = Math.max(maxId, rid); rowCount++;
                            }
                        }

                        // Lane12 sub-threshold gamma alarms paired with suppression dips (DIAG-GAMMA-SUPPRESSION)
                        if (!task.isOverlappingBackfill() && lane == 12 && timeline.isHealthStudyWindow(curDate)) {
                            for (int sh : new int[]{10, 14}) {
                                Instant sStart = curDate.atTime(sh, 16, 0).toInstant(ZoneOffset.UTC);
                                if (sStart.getEpochSecond() < winStartSec || sStart.getEpochSecond() >= winEndSec) continue;
                                double bg12 = timeline.gammaBackground(lane, curDate, sStart);
                                double subMaxG = Math.round((bg12 + 2.2 * Math.sqrt(Math.max(10.0, bg12))) * 10.0) / 10.0;
                                long sid = nextId++;
                                Instant sEnd = sStart.plusSeconds(11);
                                String sJson = buildOccupancyJson(sStart, sEnd, subMaxG, 2.0, true, false,
                                        timeline.neutronBackground(lane, curDate), sh, List.of(), List.of(), List.of(), null);
                                appendRow(app, projectedV2, sid, occDs, foiId, sEnd, sEnd, sJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, sid); maxId = Math.max(maxId, sid); rowCount++;
                            }
                        }

                        // Compute realistic daily occupancy volume per lane:
                        //  - Normal day: ~35-55 occ/lane/day (~1800-2500/day across 50 lanes -> ~6.5M-9M occupancies over 10 yrs -> ~20M+ total event rows!)
                        //  - Peak rollover month (2022-11, 2025-11): 2.2x surge to push across multi-part rollover
                        //  - Photo-eye chatter lane: +180 ghost occupancies/day
                        //  - Overlapping backfill: 4 delayed occupancies
                        int baseDailyOcc = task.isOverlappingBackfill() ? 4
                                : (int) Math.round(((isPeak ? 95 : 44) + (lane % 9) * 3) * dayFraction);
                        if (timeline.isPhotoEyeChatter(lane, curDate)) {
                            baseDailyOcc += (int) Math.round(180 * dayFraction);
                        }
                        if (baseDailyOcc <= 0 && !task.isOverlappingBackfill()) baseDailyOcc = 1;

                        TenYearTimeline.RetentionDrill drill = timeline.drillFor(lane, curDate);
                        boolean extOccFault = timeline.isExtendedOccupancyFault(lane, curDate);

                        // Pre-generate and sort occupancy timestamps chronologically so daily occupancyCount
                        // (o + 1) advances monotonically across each UTC day like a real RPM controller.
                        long[] startSecs = new long[baseDailyOcc];
                        long drillSec = (drill != null && !task.isOverlappingBackfill())
                                ? Math.max(winStartSec, Math.min(winEndSec - 30,
                                        curDate.atTime(drill.hourUtc(), 15).toEpochSecond(ZoneOffset.UTC)))
                                : Long.MIN_VALUE;
                        for (int o = 0; o < baseDailyOcc; o++) {
                            if (o == 0 && drillSec != Long.MIN_VALUE) {
                                startSecs[o] = drillSec;
                            } else {
                                startSecs[o] = winStartSec + (long) (rng.nextDouble() * Math.max(1, winEndSec - winStartSec - 20));
                            }
                        }
                        java.util.Arrays.sort(startSecs);
                        boolean drillConsumed = false;

                        for (int o = 0; o < baseDailyOcc; o++) {
                            long startSec = startSecs[o];
                            boolean isDrill = (!drillConsumed && drillSec != Long.MIN_VALUE && startSec == drillSec);
                            if (isDrill) {
                                drillConsumed = true;
                            }
                            Instant occStart = Instant.ofEpochSecond(startSec);
                            if (timeline.isPowerCut(occStart)) continue;

                            int hourUtc = occStart.atZone(ZoneOffset.UTC).getHour();
                            int durSec;
                            if (extOccFault && rng.nextDouble() < 0.25) {
                                durSec = 900 + rng.nextInt(4500); // 15-90 min extended occupancy!
                            } else if (timeline.isPhotoEyeChatter(lane, curDate) && o > 45) {
                                durSec = 1 + rng.nextInt(3);      // Rapid ghost trigger
                            } else {
                                durSec = 5 + rng.nextInt(14);     // Normal 5-18s transit
                            }
                            Instant occEnd = occStart.plusSeconds(durSec);

                            double bgGamma = timeline.gammaBackground(lane, curDate, occStart);
                            double bgNeutron = timeline.neutronBackground(lane, curDate);

                            boolean xrayShine = !isDrill && rng.nextDouble() < timeline.xrayShineProbability(lane, curDate, hourUtc);
                            boolean isCalibration = !isDrill && !xrayShine && (curDate.getDayOfMonth() == 1 && (curDate.getMonthValue() % 3 == 1) && o == 1);
                            boolean gammaAlarm = isDrill || xrayShine || isCalibration || rng.nextDouble() < 0.055;
                            boolean neutronAlarm = (isDrill && "Cf-252".equals(drill.isotope()))
                                    || (isCalibration && o == 1 && lane % 10 == 0)
                                    || (timeline.isHe3NeutronFault(lane, curDate) && rng.nextDouble() < 0.08)
                                    || rng.nextDouble() < 0.004;

                            double maxGamma = gammaAlarm
                                    ? (xrayShine ? (420.0 + rng.nextInt(1050))
                                    : isDrill ? (1200.0 + rng.nextInt(1800))
                                    : (bgGamma * (2.6 + rng.nextDouble() * 4.5)))
                                    : (bgGamma * (0.92 + rng.nextDouble() * 0.22));
                            double maxNeutron = neutronAlarm
                                    ? (18.0 + rng.nextInt(55))
                                    : Math.max(0.0, bgNeutron + rng.nextGaussian() * 1.4);

                            long occId = nextId++;
                            String occObsIdStr = SeederArchiveBridge.encodeObsId(CatalogMetadata.ID_SCOPE, occId);
                            String eventUuid = UUID.nameUUIDFromBytes(("oscar-10yr-ev:" + occId).getBytes(StandardCharsets.UTF_8)).toString();

                            // Container OCR (Years 3-10 on cargo lanes 05..50, plus X-ray lanes 01..04 during UFF era)
                            String containerNum = null;
                            String ocrObserved = null;
                            String uffUuid = null;
                            String uffRelPath = null;
                            String scannerId = null;
                            String uffVersion = null;
                            if (ocrOn && ocrDs != null && (lane >= 5 || uffOn) && (gammaAlarm || rng.nextDouble() < 0.35)) {
                                if (rng.nextDouble() < 0.22) {
                                    containerNum = TenYearTimeline.FREQUENT_CONTAINERS[rng.nextInt(TenYearTimeline.FREQUENT_CONTAINERS.length)];
                                } else {
                                    containerNum = timeline.containerPool.get(rng.nextInt(timeline.containerPool.size()));
                                }
                                boolean noisy = rng.nextDouble() < 0.08;
                                ocrObserved = noisy ? TenYearTimeline.applyNoisyOcrChar(containerNum, rng) : containerNum;
                            }

                            // Schedule correlated Cargo UFF 2.0/3.0.0 scan (Years 6-10)
                            if (uffOn && (gammaAlarm || xrayShine) && totalUffScheduled.get() < 12_000
                                    && ((lane <= 4 && rng.nextDouble() < 0.22) || (containerNum != null && rng.nextDouble() < 0.015))) {
                                uffUuid = UUID.nameUUIDFromBytes(("oscar-10yr-uff:" + occId).getBytes(StandardCharsets.UTF_8)).toString();
                                scannerId = (!curDate.isBefore(TenYearTimeline.PHASE_CARGO_UFF_V2) && (lane >= 3 && lane % 2 == 1))
                                        ? "RAPISCAN-EAGLE-P60-EAST" : "EAGLE-P60-LANE01";
                                uffVersion = rng.nextBoolean() ? "3.0" : "2.0";
                                String dateSlashes = String.format(Locale.ROOT, "%04d/%02d/%02d",
                                        curDate.getYear(), curDate.getMonthValue(), curDate.getDayOfMonth());
                                uffRelPath = dateSlashes + "/" + scannerId + "/" + uffUuid + ".uff";
                                boolean noisyUff = containerNum != null && rng.nextDouble() < 0.12;
                                String uffContainer = (containerNum == null) ? "" : (noisyUff ? TenYearTimeline.applyNoisyOcrChar(containerNum, rng) : containerNum);
                                uffScheduleLines.add(uffUuid + "\t" + occStart + "\t" + scannerId + "\t" + uffContainer
                                        + "\t" + noisyUff + "\t" + lane + "\t" + occObsIdStr + "\t" + uffVersion + "\t" + (gammaAlarm ? "true" : "false"));
                                totalUffScheduled.incrementAndGet();
                            }

                            // Adjudications (for ~85% of alarms; keep ~15% unadjudicated so unadjudicated queue is realistic!)
                            List<String> adjIds = new ArrayList<>();
                            List<String> webIdObsIds = new ArrayList<>();
                            int adjCode = -1;
                            if ((gammaAlarm || neutronAlarm) && adjCmdDs != null && (isDrill || rng.nextDouble() < 0.85)) {
                                String isotope = null;
                                String feedback;
                                String secStatus = "NONE";
                                List<String> filePaths = new ArrayList<>();
                                if (isDrill) {
                                    adjCode = 1; // Real / Threat escalation drill
                                    isotope = drill.isotope();
                                    feedback = drill.scenario() + " (" + isotope + ")";
                                    secStatus = "COMPLETED";
                                } else if (xrayShine) {
                                    adjCode = 9; // False Alarm - X-ray Interference
                                    feedback = "Pulsed gamma alarm correlated with adjacent Cargo NII X-ray scanner shine";
                                } else if (isCalibration) {
                                    adjCode = 8; // Calibration / Operational check
                                    isotope = CALIBRATION_ISOTOPES[lane % CALIBRATION_ISOTOPES.length];
                                    feedback = "Scheduled quarterly operational source check (" + isotope + ")";
                                } else if (lane <= 4 && !neutronAlarm) {
                                    adjCode = 2; // Medical isotope (passenger lane)
                                    isotope = MEDICAL_ISOTOPES[rng.nextInt(MEDICAL_ISOTOPES.length)];
                                    feedback = "Passenger medical isotope administration (" + isotope + ") verified";
                                    secStatus = "COMPLETED";
                                } else if (neutronAlarm && timeline.isHe3NeutronFault(lane, curDate)) {
                                    adjCode = 9;
                                    feedback = "He-3 neutron channel microphonic false alarm — maintenance ticket opened";
                                } else {
                                    int normIdx = rng.nextInt(NORM_ISOTOPES.length);
                                    adjCode = 4; // NORM
                                    isotope = NORM_ISOTOPES[normIdx];
                                    feedback = "NORM cargo verified: " + NORM_COMMODITIES[normIdx];
                                    secStatus = (rng.nextDouble() < 0.35) ? "COMPLETED" : "NONE";
                                }

                                // Link .uffref.json when a UFF scan exists
                                if (uffUuid != null) {
                                    String refName = "uff-link-" + uffUuid + ".uffref.json";
                                    Path refPath = layout.bucketObjectPath(adjBucket, curDate, refName);
                                    if (refPath.getParent() != null) Files.createDirectories(refPath.getParent());
                                    writeUffRef(refPath, uffUuid, uffVersion, uffRelPath, scannerId,
                                            occStart, containerNum == null ? "" : containerNum);
                                    filePaths.add(layout.bucketRelativeKey("adjudication", curDate, refName));
                                }

                                // Attach N42 + WebID for escalation drills and sampled secondary inspections (~1.5% of alarms)
                                if ((isDrill || ("COMPLETED".equals(secStatus) && rng.nextDouble() < 0.025)) && !n42Pool.isEmpty()) {
                                    String n42Name = "spectrum_" + occId + ".n42";
                                    Path n42Path = layout.bucketObjectPath(adjBucket, curDate, n42Name);
                                    if (n42Path.getParent() != null) Files.createDirectories(n42Path.getParent());
                                    reflinkOrCopy(n42Pool.get((int) (Math.abs(occId) % n42Pool.size())), n42Path);
                                    String n42RelKey = layout.bucketRelativeKey("adjudication", curDate, n42Name);
                                    filePaths.add(n42RelKey);
                                    if (n42Ds != null) {
                                        long n42ObsId = nextId++;
                                        String n42Json = String.format(Locale.ROOT,
                                                "{\"samplingTime\":\"%s\",\"fileName\":\"%s\",\"occupancyObsId\":\"%s\"," +
                                                "\"foregroundReportCount\":0,\"foregroundReports\":[],\"backgroundReportCount\":0,\"backgroundReports\":[],\"alarmReportCount\":0,\"alarmReports\":[]}",
                                                occEnd.plusSeconds(120), n42RelKey, occObsIdStr);
                                        mutableObsLines.add(n42ObsId + "\t" + n42Ds + "\t" + (foiId == null ? "\\N" : foiId)
                                                + "\t" + formatPgTs(occEnd.plusSeconds(120)) + "\t" + formatPgTs(occEnd.plusSeconds(120))
                                                + "\t" + CatalogMetadata.pgCopyEscape(n42Json) + "\t\\N");
                                    }
                                    if (webIdDs != null && isotope != null) {
                                        long webObsId = nextId++;
                                        String webObsStr = SeederArchiveBridge.encodeObsId(CatalogMetadata.ID_SCOPE, webObsId);
                                        webIdObsIds.add(webObsStr);
                                        String webJson = String.format(Locale.ROOT,
                                                "{\"sampleTime\":\"%s\",\"numIsotopes\":1,\"isotopes\":[{\"name\":\"%s\",\"type\":\"NORM\",\"confidence\":0.94,\"confidenceString\":\"High\",\"countRate\":125.0}]," +
                                                "\"isotopeString\":\"%s\",\"detectorResponseFunction\":\"IdentiFINDER-R400\",\"estimatedDose\":0.12,\"chiSquare\":1.15,\"errorMessage\":\"\",\"numAnalysisWarnings\":0,\"analysisWarnings\":[],\"occupancyObsId\":\"%s\"}",
                                                occEnd.plusSeconds(150), isotope, isotope, occObsIdStr);
                                        mutableObsLines.add(webObsId + "\t" + webIdDs + "\t" + (foiId == null ? "\\N" : foiId)
                                                + "\t" + formatPgTs(occEnd.plusSeconds(150)) + "\t" + formatPgTs(occEnd.plusSeconds(150))
                                                + "\t" + CatalogMetadata.pgCopyEscape(webJson) + "\t\\N");
                                    }
                                }

                                // Step 1 adjudication command
                                int steps = (isDrill || rng.nextDouble() < 0.08) ? 2 : 1;
                                for (int s = 0; s < steps; s++) {
                                    long cid = cmdIdGen.incrementAndGet();
                                    long csid = cmdStatusIdGen.incrementAndGet();
                                    String cidStr = SeederArchiveBridge.encodeObsId(CatalogMetadata.ID_SCOPE, cid);
                                    adjIds.add(cidStr);
                                    int stepCode = (steps == 2 && s == 0) ? 9 : adjCode;
                                    String stepFeedback = (steps == 2 && s == 0) ? "Initial primary screening hold — escalated to secondary" : feedback;
                                    Instant issueTs = occEnd.plusSeconds(45L + s * 300L);
                                    String sender = OPERATORS[(int) ((cid + lane) % OPERATORS.length)];

                                    String paramsJson = buildAdjudicationParamsJson(
                                            stepFeedback, stepCode, isotope, secStatus,
                                            (s == steps - 1) ? filePaths : List.of(),
                                            occObsIdStr, containerNum);
                                    String resultJson = buildAdjudicationResultJson(
                                            sender, stepFeedback, stepCode, isotope, secStatus,
                                            (s == steps - 1) ? filePaths : List.of(),
                                            occObsIdStr, containerNum);
                                    cmdRows.add(cid + "\t" + adjCmdDs + "\t" + sender + "\t" + (foiId == null ? "\\N" : foiId)
                                            + "\t" + formatPgTs(issueTs) + "\t\\N\t\\N\t" + CatalogMetadata.pgCopyEscape(paramsJson));
                                    cmdStatusRows.add(csid + "\t" + cid + "\t100\t" + formatPgTs(issueTs.plusSeconds(1))
                                            + "\tCOMPLETED\t\\N\t\\N\t" + CatalogMetadata.pgCopyEscape(resultJson));
                                    totalAdjudications.incrementAndGet();
                                }
                                adjIds.add("code:" + adjCode);
                            }

                            // Retained media for alarms (~97%; 3% simulate RTSP camera dropout!)
                            List<String> videoPaths = new ArrayList<>();
                            boolean hasMedia = (gammaAlarm || neutronAlarm) && !mediaSamples.isEmpty() && (isDrill || rng.nextDouble() < 0.97);
                            if (hasMedia) {
                                String camSlug = cam0Uid.replace(':', '-');
                                String clipKey = String.format(Locale.ROOT, "videos/clips/%s/%s-%d.mp4",
                                        camSlug, occStart.toString().replace(':', '-').replace("T", "_").substring(0, 19), lane);
                                videoPaths.add(clipKey);
                                MediaSample sample = mediaSamples.get((int) (Math.abs(occId) % mediaSamples.size()));
                                boolean keepAll5 = isWithin30d || isDrill;
                                boolean keepMp4Source = isFinalDay;
                                writeRetainedMediaSet(videosBucket, layout, occObsIdStr, CatalogMetadata.laneUid(lane),
                                        cam0Uid, occStart, clipKey, sample, keepAll5, keepMp4Source,
                                        isDrill && drill.activeHold());
                                totalMediaSets.incrementAndGet();
                            }

                            // Build authentic occupancy result_json
                            String occJson = buildOccupancyJson(
                                    occStart, occEnd, maxGamma, maxNeutron, gammaAlarm, neutronAlarm,
                                    bgNeutron, o + 1, videoPaths, webIdObsIds, adjIds,
                                    (gammaAlarm || neutronAlarm || isDrill || (o % 3 == 0)) ? eventUuid : null);

                            int mask = appendRow(app, projectedV2, occId, occDs, foiId, occEnd, occEnd, occJson,
                                    task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                    latestByStream, genId, meta);
                            minId = Math.min(minId, occId);
                            maxId = Math.max(maxId, occId);
                            rowCount++;
                            if (minResTime == null || occEnd.isBefore(minResTime)) minResTime = occEnd;
                            if (maxResTime == null || occEnd.isAfter(maxResTime)) maxResTime = occEnd;
                            if (gammaAlarm || neutronAlarm) totalAlarms.incrementAndGet();

                            // Capture active legal holds for Year 3, Year 8, Year 10 escalation drills
                            if (isDrill) {
                                UUID holdId = UUID.nameUUIDFromBytes(("oscar-10yr-hold:" + occId).getBytes(StandardCharsets.UTF_8));
                                holdLines.add(holdId + "\tobs\t4\tOBSERVATION\t" + occId + "\t"
                                        + CatalogMetadata.pgCopyEscape(drill.scenario() + " (" + drill.isotope() + ")")
                                        + "\tadmin\t" + occEnd.plusSeconds(600) + "\t"
                                        + (drill.activeHold() ? "\\N\t\\N" : occEnd.plus(365, ChronoUnit.DAYS) + "\tadmin")
                                        + "\tCOLD_RANGE_CONSERVATIVE");
                            }

                            // Pick 1 alarmed occupancy for unsettled cold overlay injection
                            if (wantOverlay && !overlayPicked && gammaAlarm && !isDrill) {
                                overlayPicked = true;
                                overlayObsId = occId;
                                overlayDsId = occDs;
                                overlayFoiId = foiId;
                                overlayPhen = occEnd;
                                overlayBaseJson = occJson;
                                overlayBaseMask = mask;
                                overlayLane = lane;
                            }

                            // Record representative cross-linked ground-truth anchors (Year 1, Year 3, Year 5, Year 8, Year 10)
                            if ((isDrill || (gammaAlarm && uffUuid != null && groundTruthEvents.size() < 28)
                                    || (gammaAlarm && curDate.equals(LocalDate.of(2016, 12, 10)) && groundTruthEvents.size() < 6))) {
                                Map<String, Object> rec = new LinkedHashMap<>();
                                rec.put("year", curDate.getYear());
                                rec.put("date", curDate.toString());
                                rec.put("lane", lane);
                                rec.put("obsId", occId);
                                rec.put("obsIdBase32", occObsIdStr);
                                rec.put("eventUuid", eventUuid);
                                rec.put("generationId", genId.toString());
                                rec.put("profile", task.profile());
                                rec.put("gammaAlarm", gammaAlarm);
                                rec.put("neutronAlarm", neutronAlarm);
                                rec.put("xrayShine", xrayShine);
                                rec.put("isDrill", isDrill);
                                rec.put("containerNum", containerNum);
                                rec.put("uffUuid", uffUuid);
                                rec.put("uffRelPath", uffRelPath);
                                rec.put("hasMedia", hasMedia);
                                groundTruthEvents.add(rec);
                            }

                            // Companion emlAnalysis row (Years 3-10) matching EMLAnalysisOutput SWE DataRecord schema
                            if (ocrOn && emlDs != null && rng.nextDouble() < 0.70) {
                                long emlId = nextId++;
                                String emlResult = (gammaAlarm && !xrayShine && !isCalibration && rng.nextDouble() < 0.4) ? "INVESTIGATE" : "RELEASE";
                                double relProb = gammaAlarm ? 0.35 : 0.995;
                                double invProb = 1.0 - relProb;
                                String overallType = gammaAlarm ? "NORM" : "NonEmitting";
                                String emlJson = String.format(Locale.ROOT,
                                        "{\"result\":\"%s\",\"investigativeProbability\":%.4f,\"releaseProbability\":%.4f," +
                                        "\"gammaAlert\":%s,\"neutronAlert\":%s,\"vehicleClass\":1.0,\"vehicleLength\":%.2f," +
                                        "\"yellowLightMessage\":\"\",\"sourceCount\":0,\"sources\":[]," +
                                        "\"overallSourceType\":\"%s\",\"overallClassifierUsed\":\"ERNIE-VM250\"," +
                                        "\"overallXLocation1\":0.0,\"overallXLocation2\":0.0,\"overallYLocation\":0.0,\"overallZLocation\":0.0," +
                                        "\"overallProbabilityNonEmitting\":%.4f,\"overallProbabilityNORM\":%.4f,\"overallProbabilityThreat\":0.0}",
                                        emlResult, invProb, relProb, gammaAlarm, neutronAlarm, 6.5 + rng.nextDouble() * 11.5,
                                        overallType, gammaAlarm ? 0.10 : 0.995, gammaAlarm ? 0.90 : 0.005);
                                appendRow(app, projectedV2, emlId, emlDs, foiId, occEnd, occEnd, emlJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, false,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, emlId);
                                maxId = Math.max(maxId, emlId);
                                rowCount++;
                            }

                            // Companion vehicleOcr row (Years 3-10)
                            if (ocrObserved != null && ocrDs != null) {
                                long ocrId = nextId++;
                                String cropRel = "";
                                if (isWithin365d && !ocrCropPool.isEmpty() && (gammaAlarm || rng.nextDouble() < 0.12)) {
                                    String obsB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(occObsIdStr.getBytes(StandardCharsets.UTF_8));
                                    String cropName = "obs-" + obsB64 + "_" + UUID.nameUUIDFromBytes(("crop:" + ocrId).getBytes(StandardCharsets.UTF_8)) + ".jpg";
                                    Path cropDir = ocrCropsRoot.resolve(curDate.toString());
                                    Files.createDirectories(cropDir);
                                    reflinkOrCopy(ocrCropPool.get((int) (Math.abs(ocrId) % ocrCropPool.size())), cropDir.resolve(cropName));
                                    cropRel = "ocr/crops/" + curDate + "/" + cropName;
                                }
                                boolean degradedLane31Ocr = timeline.isLane31DegradedCameraDay(lane, curDate) && isFinalDay;
                                double ocrConf = degradedLane31Ocr
                                        ? (0.50 + rng.nextDouble() * 0.14)
                                        : (ocrObserved.equals(containerNum) ? (0.89 + rng.nextDouble() * 0.10) : (0.72 + rng.nextDouble() * 0.12));
                                String ocrJson = String.format(Locale.ROOT,
                                        "{\"value\":\"%s\",\"idType\":\"container\",\"cameraUid\":\"%s\",\"frameTime\":\"%s\",\"readCount\":%d,\"confidence\":%.4f,\"sampleTime\":\"%s\",\"checksumValid\":%s,\"occupancyObsId\":\"%s\",\"normalizedValue\":\"%s\",\"evidenceImagePath\":\"%s\"}",
                                        ocrObserved, cam0Uid, occStart.plusSeconds(2), 1 + rng.nextInt(4),
                                        ocrConf,
                                        occEnd, !degradedLane31Ocr && ocrObserved.equals(containerNum), occObsIdStr, ocrObserved, cropRel);
                                appendRow(app, projectedV2, ocrId, ocrDs, foiId, occEnd, occEnd, ocrJson,
                                        task.archiveVersion(), task.profile(), accByStream, eventLocators, seenStreams, true,
                                        latestByStream, genId, meta);
                                minId = Math.min(minId, ocrId);
                                maxId = Math.max(maxId, ocrId);
                                rowCount++;
                            }
                        }
                    }
                    curDate = curDate.plusDays(1);
                }
            }

            if (rowCount == 0) {
                return;
            }

            // Write sorted Parquet V2 (with Split-Block Bloom filters on event profiles!)
            int rowGroupSize = task.profile().equals("MONTHLY_EVENTS") ? 16_384
                    : (task.profile().equals("RAW_GATED") ? 122_880 : 8_192);
            String pqEsc = pqPath.toString().replace("'", "''");
            if (projectedV2) {
                st.execute("COPY (SELECT * FROM ev_rows ORDER BY datastream_id, phenomenon_time, result_time, id_value) TO '"
                        + pqEsc + "' (FORMAT PARQUET, PARQUET_VERSION V2, COMPRESSION ZSTD, COMPRESSION_LEVEL 3, ROW_GROUP_SIZE "
                        + rowGroupSize + ", BLOOM_FILTER_FALSE_POSITIVE_RATIO 0.01)");
            } else {
                st.execute("COPY (SELECT * FROM ev_rows ORDER BY datastream_id, phenomenon_time, result_time, id_value) TO '"
                        + pqEsc + "' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 3, ROW_GROUP_SIZE " + rowGroupSize + ")");
            }
        }

        // Write schemas.json.gz + manifest.json with exact SHA-256
        List<Long> streamIdList = new ArrayList<>(seenStreams);
        byte[] scBytes = CatalogMetadata.buildSchemasGz(meta, streamIdList);
        Files.write(scPath, scBytes);
        String scSha = CatalogMetadata.sha256Hex(scBytes);

        long pqBytes = Files.size(pqPath);
        String pqSha = CatalogMetadata.sha256File(pqPath);
        Instant createdAt = task.windowEnd().plusSeconds(300);

        byte[] mfBytes = CatalogMetadata.buildManifestJson(
                task.archiveVersion(), genId, task.profile(), task.windowStart(), task.windowEnd(),
                pqRel, pqSha, pqBytes, rowCount, minId, maxId, streamIdList,
                scRel, scSha, scBytes.length, projectedV2, createdAt);
        Files.write(mfPath, mfBytes);
        String mfSha = CatalogMetadata.sha256Hex(mfBytes);

        // If we picked a cold overlay candidate in this generation, emit an authentic oscar_obs_overlay row!
        if (overlayPicked && overlayBaseJson != null) {
            String updatedJson = overlayBaseJson.replace("\"adjudicatedIdsCount\": 0", "\"adjudicatedIdsCount\": 2")
                    .replace("\"adjudicatedIds\": []", "\"adjudicatedIds\": [\"cold-recheck-" + overlayLane + "\", \"code:4\"]");
            if (updatedJson.equals(overlayBaseJson)) {
                updatedJson = overlayBaseJson.substring(0, overlayBaseJson.length() - 1) + ",\"coldOverlayVerified\":true}";
            }
            CatalogMetadata.DataStreamMeta dm = meta.byId.get(overlayDsId);
            String sha = dm != null ? dm.schemaSha256() : "";
            overlayLines.add("obs\t4\t" + overlayObsId + "\t" + genId + "\t" + overlayDsId + "\t"
                    + (overlayFoiId == null ? "\\N" : overlayFoiId) + "\t" + overlayPhen + "\t" + overlayPhen + "\t"
                    + CatalogMetadata.pgCopyEscape(updatedJson) + "\t\\N\t" + TenYearTimeline.END_INSTANT.minusSeconds(3600) + "\t"
                    + sha + "\t" + overlayBaseMask + "\t" + overlayDsId + "\t"
                    + (overlayFoiId == null ? "\\N" : overlayFoiId) + "\t" + pqSha);
        }

        // Write per-task TSV shards (zero locking across 24 workers!)
        writeTaskTsvs(partsTsvDir, taskIdx, jobId, genId, task, pqRel, mfRel, scRel, pqSha, mfSha, scSha,
                pqBytes, mfBytes.length, scBytes.length, rowCount, minId, maxId, createdAt, minResTime, maxResTime,
                accByStream, eventLocators, cmdRows, cmdStatusRows, meta);
        totalEventRows.addAndGet(rowCount);
    }

    private static int appendRow(
            DuckDBAppender app,
            boolean projectedV2,
            long obsId,
            long dsId,
            Long foiId,
            Instant phenTime,
            Instant resTime,
            String resultJson,
            int archiveVersion,
            String profile,
            Map<Long, SeederArchiveBridge.StreamAccumulator> accByStream,
            Map<String, Long> eventLocators,
            TreeSet<Long> seenStreams,
            boolean trackOcr,
            ConcurrentHashMap<Long, LatestRec> latestByStream,
            UUID genId,
            CatalogMetadata meta) throws Exception {
        seenStreams.add(dsId);
        SeederArchiveBridge.StreamAccumulator acc = accByStream.computeIfAbsent(dsId, k -> new SeederArchiveBridge.StreamAccumulator());
        int mask = acc.observe(obsId, resultJson, eventLocators, trackOcr);

        app.beginRow();
        app.append(CatalogMetadata.ID_SCOPE);
        app.append(obsId);
        app.append(CatalogMetadata.ID_SCOPE);
        app.append(dsId);
        if (foiId != null) {
            app.append(CatalogMetadata.ID_SCOPE);
            app.append(foiId.longValue());
        } else {
            app.appendNull();
            app.appendNull();
        }
        app.append(LocalDateTime.ofInstant(phenTime, ZoneOffset.UTC));
        app.append(LocalDateTime.ofInstant(resTime, ZoneOffset.UTC));
        app.append(resultJson);
        app.append(archiveVersion);
        app.append(profile);
        if (projectedV2) {
            SeederArchiveBridge.Projected p = SeederArchiveBridge.extractProjected(resultJson);
            if (p.ocrNorm() != null) app.append(p.ocrNorm()); else app.appendNull();
            if (p.occObsId() != null) app.append(p.occObsId()); else app.appendNull();
            if (p.eventId() != null) app.append(p.eventId()); else app.appendNull();
            if (p.adjCode() != null) app.append(p.adjCode().intValue()); else app.appendNull();
            if (p.adjCount() != null) app.append(p.adjCount().intValue()); else app.appendNull();
            if (p.gammaAlarm() != null) app.append(p.gammaAlarm().booleanValue()); else app.appendNull();
            if (p.neutronAlarm() != null) app.append(p.neutronAlarm().booleanValue()); else app.appendNull();
            if (p.maxGamma() != null) app.append(p.maxGamma().doubleValue()); else app.appendNull();
            if (p.maxNeutron() != null) app.append(p.maxNeutron().doubleValue()); else app.appendNull();
        }
        app.endRow();

        // Maintain latest observation per datastream for oscar_obs_latest
        CatalogMetadata.DataStreamMeta dm = meta.byId.get(dsId);
        String schemaSha = dm != null ? dm.schemaSha256() : "";
        LatestRec cand = new LatestRec(dsId, genId, obsId, foiId, phenTime, resTime, resultJson, profile, schemaSha);
        latestByStream.merge(dsId, cand, (prev, cur) -> cur.phenTime().isAfter(prev.phenTime()) ? cur : prev);
        return mask;
    }

    private static void writeTaskTsvs(
            Path dir, int idx, UUID jobId, UUID genId, EventWindowTask task,
            String pqRel, String mfRel, String scRel,
            String pqSha, String mfSha, String scSha,
            long pqBytes, long mfBytes, long scBytes,
            long rowCount, long minId, long maxId, Instant createdAt,
            Instant minResTime, Instant maxResTime,
            Map<Long, SeederArchiveBridge.StreamAccumulator> accByStream,
            Map<String, Long> eventLocators,
            List<String> cmdRows,
            List<String> cmdStatusRows,
            CatalogMetadata meta) throws IOException {
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("job_" + idx + ".tsv"))) {
            w.write(jobId + "\tobs\t4\t" + task.profile() + "\t" + task.windowStart() + "\t" + task.windowEnd()
                    + "\t" + (task.partIndex() + 1) + "\tSEALED\t1\t\\N\t" + createdAt + "\t" + createdAt + "\n");
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("gen_" + idx + ".tsv"))) {
            w.write(genId + "\t" + jobId + "\tobs\t4\t" + task.profile() + "\t" + task.windowStart() + "\t" + task.windowEnd()
                    + "\tSEALED\t" + pqRel + "\t" + mfRel + "\t" + pqSha + "\t" + rowCount + "\t" + minId + "\t" + maxId
                    + "\tt\t" + createdAt + "\t" + createdAt + "\t" + (maxResTime != null ? maxResTime : task.windowEnd())
                    + "\t" + (minResTime != null ? minResTime : task.windowStart()) + "\t0\t\\N\tf\n");
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("obj_" + idx + ".tsv"))) {
            w.write(genId + "\t" + pqRel + "\tOBSERVATIONS_PARQUET\t" + pqSha + "\t" + pqBytes + "\tACTIVE\n");
            w.write(genId + "\t" + mfRel + "\tGENERATION_MANIFEST\t" + mfSha + "\t" + mfBytes + "\tACTIVE\n");
            w.write(genId + "\t" + scRel + "\tDATASTREAM_SCHEMAS\t" + scSha + "\t" + scBytes + "\tACTIVE\n");
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("idb_" + idx + ".tsv"))) {
            w.write(genId + "\t" + minId + "\t" + maxId + "\n");
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("ver_" + idx + ".tsv"))) {
            String vType = task.profile().startsWith("RAW_") ? "HOT_COLD_PARITY" : "PARITY";
            w.write(genId + "\t" + vType + "\tPASSED\t" + rowCount + "\t" + rowCount + "\tverified-10yr-seeder\t" + createdAt + "\n");
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("sch_" + idx + ".tsv"))) {
            for (Map.Entry<Long, SeederArchiveBridge.StreamAccumulator> e : accByStream.entrySet()) {
                long dsId = e.getKey();
                ArchiveCatalog.StreamSummaryCounters c = e.getValue().finish();
                CatalogMetadata.DataStreamMeta dm = meta.byId.get(dsId);
                String sha = dm != null ? dm.schemaSha256() : "";
                OcrBloomFilter.Snapshot ocr = c.ocrSnapshot();
                byte[] bloom = (ocr != null && ocr.hasValues()) ? ocr.bloomBytes() : null;
                String minNorm = (ocr != null && ocr.hasValues()) ? ocr.minNorm() : null;
                String maxNorm = (ocr != null && ocr.hasValues()) ? ocr.maxNorm() : null;
                SpatialEnvelopeExtractor.SpatialBounds b = c.spatialBounds();
                w.write(genId + "\t" + dsId + "\t\\N\t" + sha + "\tt\t2\t"
                        + c.rowCount() + "\t" + c.gammaAlarmCount() + "\t" + c.neutronAlarmCount() + "\t"
                        + c.gammaNeutronAlarmCount() + "\t" + c.nonAlarmOccupancyCount() + "\t"
                        + c.gammaTrueCount() + "\t" + c.neutronTrueCount() + "\t" + c.anyAlarmCount() + "\t"
                        + c.unadjudicatedAlarmCount() + "\t" + c.adjudicatedAlarmCount() + "\t"
                        + c.unadjudicatedGammaAlarmCount() + "\t" + c.unadjudicatedNeutronAlarmCount() + "\t"
                        + c.unadjudicatedGammaNeutronAlarmCount() + "\t" + c.adjudicatedGammaAlarmCount() + "\t"
                        + c.adjudicatedNeutronAlarmCount() + "\t" + c.adjudicatedGammaNeutronAlarmCount() + "\t"
                        + c.gammaHighFaultCount() + "\t" + c.gammaLowFaultCount() + "\t"
                        + c.neutronFaultCount() + "\t" + c.neutronHighFaultCount() + "\t"
                        + c.extendedOccupancyFaultCount() + "\t" + c.tamperTrueCount() + "\t"
                        + c.rs350GammaAlarmCount() + "\t" + c.rs350NeutronAlarmCount() + "\t"
                        + c.alarmCategoryGammaCount() + "\t" + c.alarmCategoryNeutronCount() + "\t"
                        + CatalogMetadata.pgByteaHex(bloom) + "\t"
                        + CatalogMetadata.pgCopyEscape(minNorm) + "\t" + CatalogMetadata.pgCopyEscape(maxNorm) + "\t"
                        + (b != null ? b.minLat() : "\\N") + "\t" + (b != null ? b.maxLat() : "\\N") + "\t"
                        + (b != null ? b.minLon() : "\\N") + "\t" + (b != null ? b.maxLon() : "\\N") + "\n");
            }
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("loc_" + idx + ".tsv"))) {
            for (Map.Entry<String, Long> e : eventLocators.entrySet()) {
                w.write("obs\t4\t" + e.getKey() + "\t" + e.getValue() + "\t" + genId + "\tACTIVE\t" + createdAt + "\n");
            }
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("cmd_" + idx + ".tsv"))) {
            for (String r : cmdRows) { w.write(r); w.write('\n'); }
        }
        try (BufferedWriter w = Files.newBufferedWriter(dir.resolve("cst_" + idx + ".tsv"))) {
            for (String r : cmdStatusRows) { w.write(r); w.write('\n'); }
        }
    }

    private static void mergeEventTsvs(
            Path partsDir, Path tsvDir, int count,
            ConcurrentLinkedQueue<String> holdLines,
            ConcurrentLinkedQueue<String> overlayLines,
            ConcurrentLinkedQueue<String> mutableObsLines,
            ConcurrentHashMap<Long, LatestRec> latestByStream) throws IOException {
        String[][] merges = {
                {"job_", "ev_jobs.tsv"}, {"gen_", "ev_gens.tsv"}, {"obj_", "ev_objs.tsv"},
                {"idb_", "ev_idblocks.tsv"}, {"ver_", "ev_vers.tsv"}, {"sch_", "ev_schemas.tsv"},
                {"loc_", "ev_locators.tsv"}, {"cmd_", "ev_cmds.tsv"}, {"cst_", "ev_cmdstatus.tsv"}
        };
        for (String[] m : merges) {
            try (var out = Files.newOutputStream(tsvDir.resolve(m[1]))) {
                for (int i = 0; i < count; i++) {
                    Path p = partsDir.resolve(m[0] + i + ".tsv");
                    if (Files.exists(p)) {
                        Files.copy(p, out);
                    }
                }
            }
        }
        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("ev_holds.tsv"))) {
            for (String l : holdLines) { w.write(l); w.write('\n'); }
        }
        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("ev_overlays.tsv"))) {
            for (String l : overlayLines) { w.write(l); w.write('\n'); }
        }
        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("ev_mutable_obs.tsv"))) {
            for (String l : mutableObsLines) { w.write(l); w.write('\n'); }
        }
        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("ev_latest.tsv"))) {
            for (LatestRec r : latestByStream.values()) {
                w.write("obs\t4\t" + r.dsId() + "\t" + r.genId() + "\t" + r.obsId() + "\t"
                        + (r.foiId() == null ? "\\N" : r.foiId()) + "\t" + r.phenTime() + "\t" + r.resTime() + "\t"
                        + CatalogMetadata.pgCopyEscape(r.json()) + "\t\\N\t" + r.profile() + "\t\\N\t\\N\t\\N\t"
                        + TenYearTimeline.END_INSTANT + "\t" + r.schemaSha() + "\n");
            }
        }
    }

    private static void writeBackupAndDeletionTsvs(Path tsvDir, long totalRows, StorageLayout layout) throws IOException {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        // 3,652 daily verified oscar_backup_epoch rows matching all CHECK constraints
        try (BufferedWriter w = Files.newBufferedWriter(tsvDir.resolve("backup_epochs.tsv"))) {
            for (int d = 0; d < TenYearTimeline.TOTAL_DAYS; d++) {
                LocalDate date = TenYearTimeline.START_DATE.plusDays(d);
                Instant ts = date.atTime(23, 55).toInstant(ZoneOffset.UTC);
                UUID id = UUID.nameUUIDFromBytes(("oscar-10yr-bkp:" + date).getBytes(StandardCharsets.UTF_8));
                long genCount = (d + 1L) * 48L + (d / 30L) + 1L;
                long invBytes = genCount * 37L;
                String invSha = CatalogMetadata.sha256Hex("inv:" + date + ":" + genCount);
                String bkpSha = CatalogMetadata.sha256Hex("bkp:" + date);
                w.write(id + "\tVERIFIED\t\\N\t" + genCount + "\t" + invSha + "\t" + invBytes
                        + "\tbackups/" + date + "/epoch.json\t" + bkpSha + "\t" + ts + "\t" + ts.plusSeconds(45) + "\n");
            }
        }
        // 120 monthly deletion plan / ledger audit records
        try (BufferedWriter wp = Files.newBufferedWriter(tsvDir.resolve("deletion_plans.tsv"));
             BufferedWriter wl = Files.newBufferedWriter(tsvDir.resolve("deletion_ledger.tsv"))) {
            long ledId = 1;
            for (int m = 0; m < 120; m++) {
                LocalDate d = TenYearTimeline.START_DATE.plusMonths(m).plusDays(2);
                Instant ts = d.atTime(3, 15).toInstant(ZoneOffset.UTC);
                UUID planId = UUID.nameUUIDFromBytes(("oscar-10yr-delplan:" + m).getBytes(StandardCharsets.UTF_8));
                String confHash = CatalogMetadata.sha256Hex("delconf:" + m);
                wp.write(planId + "\tobs\t4\tSTORAGE_PRESSURE_MEDIA\tmonth-" + m + "\tCOMPLETED\t1200\t125000000\t0\t"
                        + confHash + "\tsystem-retention\tsystem-retention\t" + ts + "\t" + ts.plus(24, ChronoUnit.HOURS) + "\t" + ts.plusSeconds(10) + "\n");
                wl.write((ledId++) + "\t" + planId + "\tobs\t4\tSECONDARY_FRAMES\tmonth-" + m + "\t"
                        + effectiveLayout.retainedMediaEventsRootPrefix()
                        + "\tDELETED\tPruned 4 secondary frames after 30d grace\t" + ts.plusSeconds(30) + "\n");
            }
        }
    }

    private static String buildOccupancyJson(
            Instant start, Instant end, double maxG, double maxN, boolean gAlarm, boolean nAlarm,
            double neutronBg, int occCount, List<String> videoPaths, List<String> webIdObsIds,
            List<String> adjIds, String eventUuid) {
        StringBuilder sb = new StringBuilder(384);
        sb.append("{\"endTime\":\"").append(end)
                .append("\",\"maxGamma\":").append(Math.round(maxG * 10.0) / 10.0)
                .append(",\"maxGammaCount\":").append(Math.round(maxG * 10.0) / 10.0)
                .append(",\"startTime\":\"").append(start)
                .append("\",\"gammaAlarm\":").append(gAlarm)
                .append(",\"maxNeutron\":").append(Math.round(maxN * 10.0) / 10.0)
                .append(",\"maxNeutronCount\":").append(Math.round(maxN * 10.0) / 10.0)
                .append(",\"videoPaths\":").append(CatalogMetadata.GSON.toJson(videoPaths))
                .append(",\"webIdObsIds\":").append(CatalogMetadata.GSON.toJson(webIdObsIds))
                .append(",\"neutronAlarm\":").append(nAlarm)
                .append(",\"samplingTime\":\"").append(end)
                .append("\",\"adjudicatedIds\":").append(CatalogMetadata.GSON.toJson(adjIds))
                .append(",\"occupancyCount\":").append(occCount)
                .append(",\"videoPathCount\":").append(videoPaths.size())
                .append(",\"webIdObsIdsCount\":").append(webIdObsIds.size())
                .append(",\"neutronBackground\":").append(Math.round(neutronBg * 1000.0) / 1000.0)
                .append(",\"adjudicatedIdsCount\":").append(adjIds.size());
        if (eventUuid != null) {
            sb.append(",\"eventId\":\"").append(eventUuid).append('"');
        }
        sb.append('}');
        return sb.toString();
    }

    private static String buildAdjudicationParamsJson(
            String feedback, int code, String isotope, String secStatus,
            List<String> filePaths, String occObsIdStr, String containerNum) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("feedback", feedback);
        m.put("adjudicationCode", code);
        List<String> iso = (isotope == null) ? List.of() : List.of(isotope);
        m.put("isotopesCount", iso.size());
        m.put("isotopes", iso);
        m.put("secondaryInspectionStatus", secStatus);
        m.put("filePathCount", filePaths.size());
        m.put("filePaths", filePaths);
        m.put("occupancyObsId", occObsIdStr);
        if (containerNum != null) {
            m.put("vehicleId", containerNum);
        }
        return CatalogMetadata.GSON.toJson(m);
    }

    private static String buildAdjudicationResultJson(
            String username, String feedback, int code, String isotope, String secStatus,
            List<String> filePaths, String occObsIdStr, String containerNum) {
        Map<String, Object> rec = new LinkedHashMap<>();
        rec.put("username", (username == null || username.isEmpty()) ? "Unknown" : username);
        rec.put("feedback", feedback == null ? "" : feedback);
        rec.put("adjudicationCode", code);
        List<String> iso = (isotope == null) ? List.of() : List.of(isotope);
        rec.put("isotopesCount", iso.size());
        rec.put("isotopes", iso);
        rec.put("secondaryInspectionStatus", secStatus == null ? "NONE" : secStatus);
        rec.put("filePathCount", filePaths.size());
        rec.put("filePaths", filePaths);
        rec.put("occupancyObsId", occObsIdStr == null ? "" : occObsIdStr);
        rec.put("vehicleId", containerNum == null ? "" : containerNum);
        Map<String, Object> wrapper = new LinkedHashMap<>();
        wrapper.put("inlineRecords", List.of(rec));
        return CatalogMetadata.GSON.toJson(wrapper);
    }

    private static void writeUffRef(
            Path out, String uffUuid, String version, String relPath, String scannerId,
            Instant scanTs, String containerNum) throws IOException {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("schema", "oscar-cargo-uff-reference-v1");
        m.put("uffUuid", uffUuid);
        m.put("uffVersion", version);
        m.put("archiveFileName", uffUuid + ".uff");
        m.put("relativePath", relPath);
        m.put("scannerId", scannerId);
        m.put("scanTimestamp", scanTs.toString());
        m.put("containerNum", containerNum);
        m.put("frontPlateNum", "");
        m.put("displayVehicleIds", containerNum.isEmpty() ? List.of() : List.of(containerNum));
        m.put("linkedAt", scanTs.plusSeconds(120).toString());
        Files.writeString(out, CatalogMetadata.PRETTY_GSON.toJson(m), StandardCharsets.UTF_8);
    }

    static Path writeRetainedMediaSet(
            Path videosBucketRoot,
            StorageLayout layout,
            String eventIdBase32,
            String laneUid,
            String camUid,
            Instant createdAt,
            String clipKey,
            MediaSample sample,
            boolean keepAll5,
            boolean keepMp4Source,
            boolean holdActive) throws IOException {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        String evEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(eventIdBase32.getBytes(StandardCharsets.UTF_8));
        String lnEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(laneUid.getBytes(StandardCharsets.UTF_8));
        String cmEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(camUid.getBytes(StandardCharsets.UTF_8));
        String prefix = effectiveLayout.retainedMediaRelativePrefix(createdAt, evEnc, lnEnc, cmEnc);
        Path dir = effectiveLayout.retainedMediaSetDir(videosBucketRoot, createdAt, evEnc, lnEnc, cmEnc);
        Files.createDirectories(dir);

        String[] pos = {"FIRST", "QUARTER", "MIDDLE", "THREE_QUARTERS", "LAST"};
        int[] ords = {0, 56, 112, 168, 224};
        List<Map<String, Object>> assets = new ArrayList<>(5);
        for (int i = 0; i < 5; i++) {
            String fname = String.format(Locale.ROOT, "frame-%02d.jpg", i + 1);
            boolean published = keepAll5 || (i == 2); // MIDDLE frame-03.jpg ALWAYS PUBLISHED!
            if (published) {
                reflinkOrCopy(sample.frames()[i], dir.resolve(fname));
            }
            Map<String, Object> a = new LinkedHashMap<>();
            a.put("position", pos[i]);
            a.put("objectKey", prefix + fname);
            a.put("contentType", "image/jpeg");
            a.put("sha256", sample.sha256s()[i]);
            a.put("bytes", sample.bytes()[i]);
            a.put("width", 1920);
            a.put("height", 1080);
            a.put("sourceFrameOrdinal", ords[i]);
            a.put("sourcePts", ords[i] * 3750L);
            a.put("sourcePtsSeconds", ords[i] / 24.0);
            a.put("state", published ? "PUBLISHED" : "DELETED");
            assets.add(a);
        }

        Map<String, Object> mf = new LinkedHashMap<>();
        mf.put("schemaVersion", 1);
        mf.put("mediaSetId", CatalogMetadata.sha256Hex(eventIdBase32 + "\u0000" + laneUid + "\u0000" + camUid));
        mf.put("eventId", eventIdBase32);
        mf.put("laneUid", laneUid);
        mf.put("cameraUid", camUid);
        mf.put("createdAt", createdAt.toString());
        mf.put("jpegQuality", 85);
        mf.put("lifecycleState", holdActive ? "HELD" : "AVAILABLE");
        Map<String, Object> hold = new LinkedHashMap<>();
        hold.put("active", holdActive);
        hold.put("reason", holdActive ? "Active evidentiary retention hold" : "");
        if (holdActive) {
            hold.put("placedAt", createdAt.plusSeconds(600).toString());
        }
        mf.put("hold", hold);
        Map<String, Object> src = new LinkedHashMap<>();
        src.put("objectKey", clipKey);
        src.put("sha256", CatalogMetadata.sha256Hex(clipKey));
        src.put("bytes", 1_533_257L);
        src.put("codec", "h264");
        src.put("durationMicros", 9_375_000L);
        src.put("rollbackDeleteAfter", createdAt.plus(24, ChronoUnit.HOURS).toString());
        src.put("state", keepMp4Source ? "PRESERVED_FOR_ROLLBACK" : "DELETED");
        mf.put("source", src);
        mf.put("assets", assets);
        Files.writeString(dir.resolve("manifest.json"), CatalogMetadata.GSON.toJson(mf), StandardCharsets.UTF_8);
        return dir;
    }

    private static List<MediaSample> loadAndStageMediaSamples(Path seedDir, Path reflinkPool) throws IOException {
        List<MediaSample> out = new ArrayList<>();
        Path mediaSeed = seedDir.resolve("media");
        if (!Files.isDirectory(mediaSeed)) return out;
        try (var dirs = Files.list(mediaSeed)) {
            for (Path d : dirs.sorted().toList()) {
                if (!Files.isDirectory(d)) continue;
                Path[] frames = new Path[5];
                String[] shas = new String[5];
                long[] bytes = new long[5];
                boolean ok = true;
                Path dstSet = reflinkPool.resolve("media_" + d.getFileName());
                Files.createDirectories(dstSet);
                for (int i = 0; i < 5; i++) {
                    String fn = String.format(Locale.ROOT, "frame-%02d.jpg", i + 1);
                    Path src = d.resolve(fn);
                    if (!Files.exists(src)) { ok = false; break; }
                    Path dst = dstSet.resolve(fn);
                    Files.copy(src, dst, StandardCopyOption.REPLACE_EXISTING);
                    frames[i] = dst;
                    shas[i] = CatalogMetadata.sha256File(dst);
                    bytes[i] = Files.size(dst);
                }
                if (ok) {
                    out.add(new MediaSample(frames, shas, bytes));
                    // Replicate 5 additional independent inode copies per sample (36 total inodes -> >2.3M links, well below BTRFS_LINK_MAX=65,535)
                    for (int rep = 1; rep <= 5; rep++) {
                        Path repDir = reflinkPool.resolve("media_" + d.getFileName() + "_r" + rep);
                        Files.createDirectories(repDir);
                        Path[] rFrames = new Path[5];
                        for (int i = 0; i < 5; i++) {
                            Path rDst = repDir.resolve(frames[i].getFileName());
                            Files.copy(frames[i], rDst, StandardCopyOption.REPLACE_EXISTING);
                            rFrames[i] = rDst;
                        }
                        out.add(new MediaSample(rFrames, shas, bytes));
                    }
                }
            }
        }
        return out;
    }

    private static List<Path> stageSeedFiles(Path srcDir, Path dstDir, String suffix) throws IOException {
        List<Path> out = new ArrayList<>();
        Files.createDirectories(dstDir);
        if (!Files.isDirectory(srcDir)) return out;
        try (var s = Files.list(srcDir)) {
            for (Path p : s.sorted().toList()) {
                if (Files.isRegularFile(p) && p.getFileName().toString().endsWith(suffix)) {
                    Path dst = dstDir.resolve(p.getFileName());
                    Files.copy(p, dst, StandardCopyOption.REPLACE_EXISTING);
                    out.add(dst);
                }
            }
        }
        return out;
    }

    private static void stageOscarStateFiles(Path seedDir, Path oscarStateRoot, Path adjBucket) throws IOException {
        Path cfg = seedDir.resolve("state/config.json");
        if (Files.exists(cfg)) {
            String cfgText = Files.readString(cfg, StandardCharsets.UTF_8)
                    .replaceAll("\\b192\\.168\\.\\d{1,3}\\.\\d{1,3}\\b", "127.0.0.1");
            Files.writeString(oscarStateRoot.resolve("config.json"), cfgText, StandardCharsets.UTF_8);
            // Create 25 rolling config.json.bak.* files matching -Dosh.config.maxBackups=25
            for (int i = 1; i <= 25; i++) {
                String ts = String.format(Locale.ROOT, "202611%02d120000", i);
                Files.writeString(oscarStateRoot.resolve("config.json.bak." + ts), cfgText, StandardCharsets.UTF_8);
            }
        }
        Path readState = seedDir.resolve("state/.dashboard-read-state.v1.json");
        if (Files.exists(readState)) {
            Files.copy(readState, adjBucket.resolve(".dashboard-read-state.v1.json"), StandardCopyOption.REPLACE_EXISTING);
        }
        // Build realistic 10-year .moduledata/oscar-identity.json with 180 active + retired operators/viewers/admins
        Path modDir = oscarStateRoot.resolve(".moduledata");
        Files.createDirectories(modDir);
        Path idSeed = seedDir.resolve("state/oscar-identity.json");
        JsonObject root = Files.exists(idSeed)
                ? com.google.gson.JsonParser.parseString(Files.readString(idSeed, StandardCharsets.UTF_8)).getAsJsonObject()
                : new JsonObject();
        if (!root.has("schemaVersion")) root.addProperty("schemaVersion", 1);
        JsonObject seedUsers = root.has("users") && root.get("users").isJsonObject()
                ? root.getAsJsonObject("users") : new JsonObject();
        JsonObject users = new JsonObject();
        if (seedUsers.has("admin")) {
            JsonObject admin = seedUsers.getAsJsonObject("admin").deepCopy();
            admin.addProperty("mustChangePassword", false);
            users.add("admin", admin);
        }
        String[] roleLabels = {"Operator", "Operator", "Operator", "Supervisor", "Auditor", "Viewer"};
        long baseMs = TenYearTimeline.START_INSTANT.toEpochMilli();
        long endMs = TenYearTimeline.END_INSTANT.toEpochMilli();
        for (int u = 1; u <= 180; u++) {
            String uname = String.format(Locale.ROOT, "site-user-%03d", u);
            boolean active = u > 120; // 120 rotated/retired staff over 10 years, 60 currently active
            long createdMs = baseMs + (long) ((u / 181.0) * (endMs - baseMs - 86_400_000L * 90));
            long lastLoginMs = active
                    ? endMs - (u % 7) * 86_400_000L
                    : Math.min(endMs, createdMs + 86_400_000L * (180 + (u * 19) % 700));
            JsonObject uObj = new JsonObject();
            uObj.addProperty("userId", uname);
            uObj.addProperty("displayName", String.format(Locale.ROOT, "Site Personnel %03d (%s)", u, roleLabels[u % roleLabels.length]));
            uObj.addProperty("enabled", active);
            uObj.addProperty("mustChangePassword", false);
            uObj.addProperty("passkeyUserId", UUID.nameUUIDFromBytes(("oscar10yr." + uname).getBytes(StandardCharsets.UTF_8)).toString().replace("-", ""));
            uObj.add("allowedViews", new com.google.gson.JsonArray());
            uObj.addProperty("authSource", (u % 5 == 0) ? "oidc" : "local");
            uObj.addProperty("createdAt", createdMs);
            uObj.addProperty("lastLoginAt", lastLoginMs);
            uObj.add("passkeys", new com.google.gson.JsonArray());
            users.add(uname, uObj);
        }
        root.add("users", users);
        Files.writeString(modDir.resolve("oscar-identity.json"),
                CatalogMetadata.PRETTY_GSON.toJson(root), StandardCharsets.UTF_8);
    }

    static void generateHistoricalReports(
            Path reportsBucket, List<Path> pdfPool, List<Path> jsonPool, int count, int threads, StorageLayout layout) throws Exception {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        if (pdfPool.isEmpty() && jsonPool.isEmpty()) return;
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(Math.max(1, threads), 12));
        List<Future<?>> fs = new ArrayList<>();
        int chunk = Math.max(1, count / 12);
        for (int start = 0; start < count; start += chunk) {
            final int s = start;
            final int e = Math.min(count, start + chunk);
            fs.add(pool.submit(() -> {
                try {
                    for (int i = s; i < e; i++) {
                        LocalDate d = TenYearTimeline.START_DATE.plusDays((long) i * TenYearTimeline.TOTAL_DAYS / count);
                        boolean isPdf = !pdfPool.isEmpty() && (i % 3 != 0 || jsonPool.isEmpty());
                        Path src = isPdf ? pdfPool.get(i % pdfPool.size()) : jsonPool.get(i % jsonPool.size());
                        String ext = isPdf ? ".pdf" : ".json";
                        String name = String.format(Locale.ROOT, "site_shift_report_%s_%05d%s", d, i, ext);
                        Path target = effectiveLayout.bucketObjectPath(reportsBucket, d, name);
                        if (target.getParent() != null) Files.createDirectories(target.getParent());
                        reflinkOrCopy(src, target);
                    }
                } catch (IOException ex) {
                    throw new RuntimeException(ex);
                }
            }));
        }
        for (Future<?> f : fs) f.get();
        pool.shutdown();
        System.out.printf(Locale.ROOT, "[Reports] Generated %,d historical report files in reports/ bucket (layout=%s)%n",
                count, effectiveLayout.cliName());
    }

    /**
     * Seeds optional sharded {@code catalog-queue/items/00..ff/} and {@code pressure-queue/items/00..ff/}
     * items (or legacy top-level items in {@link StorageLayout#LEGACY_V1}) matching {@code MediaSetStore}'s
     * exact queue item key format ({@code %02x/%019d.json}) for queue-drain and sharding verification.
     */
    static void seedShardedMediaQueues(Path videosBucketRoot, StorageLayout layout, int itemCount) throws IOException {
        if (itemCount <= 0) return;
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        Instant now = TenYearTimeline.END_INSTANT;
        for (int seq = 0; seq < itemCount; seq++) {
            int lane = (seq % TenYearTimeline.MAX_LANES) + 1;
            String eventId = "seeder-queue-ev-" + seq;
            String laneUid = CatalogMetadata.laneUid(lane);
            String camUid = String.format(Locale.ROOT, "urn:osh:sensor:ffmpeg:lane:lane-%02d:0", lane);
            String mediaSetId = CatalogMetadata.sha256Hex(eventId + "\u0000" + laneUid + "\u0000" + camUid);

            Path catalogPath = effectiveLayout.catalogQueueItemPath(videosBucketRoot, seq);
            if (catalogPath.getParent() != null) Files.createDirectories(catalogPath.getParent());
            Map<String, Object> catalogJob = new LinkedHashMap<>();
            catalogJob.put("schemaVersion", 1);
            catalogJob.put("sequence", seq);
            catalogJob.put("mediaSetId", mediaSetId);
            catalogJob.put("eventId", eventId);
            catalogJob.put("laneUid", laneUid);
            catalogJob.put("cameraUid", camUid);
            catalogJob.put("enqueuedAt", now.minusSeconds(itemCount - seq).toString());
            Files.writeString(catalogPath, CatalogMetadata.GSON.toJson(catalogJob), StandardCharsets.UTF_8);

            Path pressurePath = effectiveLayout.pressureQueueItemPath(videosBucketRoot, seq);
            if (pressurePath.getParent() != null) Files.createDirectories(pressurePath.getParent());
            Map<String, Object> pressureJob = new LinkedHashMap<>();
            pressureJob.put("schemaVersion", 1);
            pressureJob.put("sequence", seq);
            pressureJob.put("mediaSetId", mediaSetId);
            pressureJob.put("eventId", eventId);
            pressureJob.put("laneUid", laneUid);
            pressureJob.put("cameraUid", camUid);
            pressureJob.put("eligibleAt", now.minusSeconds(itemCount - seq).toString());
            Files.writeString(pressurePath, CatalogMetadata.GSON.toJson(pressureJob), StandardCharsets.UTF_8);
        }
        Path v1Root = videosBucketRoot.resolve("retained-media/v1");
        Files.createDirectories(v1Root);
        Map<String, Object> queueState = new LinkedHashMap<>();
        queueState.put("schemaVersion", 1);
        queueState.put("headSequence", 0);
        queueState.put("nextSequence", itemCount);
        queueState.put("updatedAt", now.toString());
        String stateJson = CatalogMetadata.GSON.toJson(queueState);
        Files.writeString(v1Root.resolve(".catalog-queue-state.json"), stateJson, StandardCharsets.UTF_8);
        Files.writeString(v1Root.resolve(".pressure-queue-state.json"), stateJson, StandardCharsets.UTF_8);
        System.out.printf(Locale.ROOT,
                "[MediaQueues] Seeded %,d catalog-queue and %,d pressure-queue items (layout=%s)%n",
                itemCount, itemCount, effectiveLayout.cliName());
    }

    private static void generateRetentionIndexFiles(Path mediaIndexRoot, int count) throws IOException {
        byte[] hdr = new byte[]{'O', 'S', 'C', 'A', 'R', 'M', 'P', 'I', 0, 0, 0, 1, 0, 0, 0, 36};
        long baseHour = TenYearTimeline.END_INSTANT.getEpochSecond() / 3600L - count;
        for (int i = 0; i < count; i++) {
            String name = String.format(Locale.ROOT, "%019d-%02d.idx", baseHour + i, i % 12);
            Files.write(mediaIndexRoot.resolve(name), hdr);
        }
        // Seed durable Year-10 high-water mark so SlidingOccupancyQuery doesn't replay 10 years on boot
        Path checkpoint = mediaIndexRoot.getParent().resolve(".retention-scan-checkpoint.json");
        String ts = TenYearTimeline.END_INSTANT.toString();
        Files.writeString(checkpoint,
                "{\"schemaVersion\":1,\"processedThrough\":\"" + ts + "\",\"updatedAt\":\"" + ts + "\"}\n",
                StandardCharsets.UTF_8);
    }

    /**
     * Zero-copy Btrfs/XFS reflink copy via standard {@link Files#copy} (which uses Linux
     * {@code copy_file_range(2)} on modern kernels to share extents with distinct {@code nlink=1}
     * inodes). Never use {@code Files.createLink} (POSIX hardlinks): hardlinks emit tar type 'h'
     * which {@code validate-storage-archive.sh} intentionally rejects.
     */
    private static void reflinkOrCopy(Path src, Path dst) throws IOException {
        if (Files.exists(dst)) return;
        Files.copy(src, dst, StandardCopyOption.REPLACE_EXISTING);
    }

    private static String formatPgTs(Instant ts) {
        return ts.toString().replace('T', ' ').replace("Z", "");
    }

    private static void deleteQuietly(Path dir) {
        if (!Files.exists(dir)) return;
        try (var s = Files.walk(dir)) {
            s.sorted(Collections.reverseOrder()).forEach(p -> {
                try { Files.deleteIfExists(p); } catch (IOException ignored) {}
            });
        } catch (IOException ignored) {}
    }
}
