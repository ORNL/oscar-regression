package org.ornl.oscar.seeder;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.duckdb.DuckDBAppender;
import org.duckdb.DuckDBConnection;
import org.sensorhub.impl.datastore.postgis.archive.ArchiveCatalog;
import org.sensorhub.impl.datastore.postgis.archive.OcrBloomFilter;
import org.sensorhub.impl.datastore.postgis.archive.SeederArchiveBridge;
import org.sensorhub.impl.datastore.postgis.archive.SpatialEnvelopeExtractor;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.sql.Array;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * Fast, portable, idempotent, and cleanly reversible additive Parquet V2 health-signal
 * patcher for any existing OSCAR {@code PARQUET_PRIMARY} deployment (10-year Staging Server
 * OpenZFS, Ubuntu 50-lane, Windows 11 + WSL 2).
 *
 * <p>Instead of rebuilding a 50+ GiB 10-year archive, this enricher discovers the live
 * database's exact {@code obs_datastreams}, {@code foi}, schema SHA-256s, {@code id_scope},
 * and {@code MAX(id)} ceiling, then writes compact SHA-256-verified Parquet V2 ZSTD
 * {@code RAW_TELEMETRY} and {@code RAW_EVENTS} generations (~20–45 MB total, finishing in
 * ~10–60 s) covering the trailing 45 days before {@code --anchor-date} plus two 7-day
 * multi-year recurrence windows (2024 &amp; 2025).</p>
 *
 * <p>Every raw observation payload and threshold is calibrated directly against
 * {@code SubsystemHealthManager} and {@code SubsystemHealthEvaluator} so OSCAR v4.1.0's
 * Historical Backfill Worker naturally produces realistic rollups and triggers all target
 * Predictive Subsystem Health DTCs without synthetic lane/mobile rollups:</p>
 * <ul>
 *   <li>{@code Lane07}: Afternoon sun-facing diurnal PMT thermal swing ({@code g2/g4 >25%} at
 *       16:00–18:00 UTC -> {@code DIAG-GAMMA-DIURNAL}) + post-tamper pillar alignment offset
 *       ({@code DIAG-GAMMA-ALIGNMENT}).</li>
 *   <li>{@code Lane12}: Recurring daytime shift-hour quick-recovery {@code Fault - Gamma High}
 *       bursts (08:00–17:00 UTC -> {@code DIAG-GAMMA-HIGH-REPEAT}) + parked-vehicle background
 *       suppression dips paired with sub-threshold gamma alarms ({@code DIAG-GAMMA-SUPPRESSION}).</li>
 *   <li>{@code Lane19}: Chattering tamper switch (&lt;30s dwell -> {@code DIAG-TAMPER-FLAP}) +
 *       ghost &lt;1s occupancies &amp; missing / &gt;100 kph speed artifacts ({@code DIAG-OCC-SPEED-ANOMALY})
 *       + unexpected mid-day {@code GX} counter reset &amp; {@code SG1..SG3} setup config/mask
 *       change ({@code DIAG-CONFIG-OR-REBOOT}).</li>
 *   <li>{@code Lane24}: Early-morning ~06:00 UTC He-3 neutron HV corona oscillation
 *       ({@code DIAG-NEUTRON-CORONA}) + single-channel {@code g3} bidirectional HV arcing spikes
 *       with Fano &gt; 3.0 ({@code DIAG-GAMMA-HV-SHORT}) + master-only gamma-induced neutron
 *       crosstalk ({@code DIAG-RF-GAMMA-NEUTRON}).</li>
 *   <li>{@code Lane31}: Camera {@code connectionStatus} disconnect clusters + declining
 *       {@code vehicleOcr} confidence / null-rate drift ({@code DIAG-CAM-OPTICS-OCR}).</li>
 *   <li>{@code Lanes 01-05}: Correlated &lt;=3s multi-lane {@code isConnected:false} dropout burst
 *       within trailing 7d ({@code DIAG-NET-CORRELATED-DROP}) + simultaneous tamper &amp;
 *       battery-depletion comm loss ({@code DIAG-POWER-LOSS-TAMPER}).</li>
 *   <li>Site-wide recent {@code Rn-222 -> Pb-214} rainfall washout (within trailing 18–24h,
 *       all active lanes rising &gt;=18% gamma with flat neutron and ~3h decay tail ->
 *       {@code DIAG-WEATHER-RAINFALL}).</li>
 *   <li>Mobile ({@code RS-350} &amp; {@code Kromek D5}): Gradual battery runtime decay &amp;
 *       cold-start stabilization / K-40 drift ({@code DIAG-MOBILE-STAB-BATT}), when mobile
 *       datastreams exist in {@code obs_datastreams}.</li>
 *   <li>Optional {@code --seed-host-history} (default {@code true}): writes ONLY
 *       {@code <stateRoot>/subsystem-health/rollups/host/YYYY-MM.ndjson.gz} so
 *       {@code DIAG-HOST-STORAGE-THERMAL} and {@code DIAG-UPS-POWER-QUALITY} trends appear
 *       alongside 100%-backfilled lane and mobile rollups.</li>
 * </ul>
 */
public final class HealthSignalEnricher {

    public static final String MARKER_PREFIX = "oscar-10yr-health-enrich-v1:";
    public static final int ENRICHMENT_REVISION = 9101;
    public static final long ID_SAFETY_HEADROOM = 10_000_000L;
    public static final long IDS_PER_DAY_BLOCK = 2_000_000L;
    public static final String HOST_MANIFEST_NAME = ".health-enrich-v1-host-manifest.json";

    private static final Pattern FLEX_LANE_PATTERN =
            Pattern.compile("(?i)(?:^|[:/_-])lane[-_]?0*(\\d{1,3})(?:$|[^0-9])");
    private static final DateTimeFormatter MONTH_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM", Locale.ROOT).withZone(ZoneOffset.UTC);
    private static final Set<PosixFilePermission> OWNER_RW = Set.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE
    );
    private static final Set<PosixFilePermission> WORLD_READ = Set.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE,
            PosixFilePermission.GROUP_READ,
            PosixFilePermission.OTHERS_READ
    );

    public record Options(
            String pgUrl,
            String pgUser,
            String pgPass,
            Path archiveRoot,
            Path stateRoot,
            LocalDate anchorDate,
            int trailingDays,
            boolean historicalAnchors,
            boolean seedHostHistory,
            int threads,
            boolean force,
            boolean revert,
            Path selfTestDir
    ) {}

    public record StreamMeta(
            long id,
            String outputName,
            String systemUid,
            int laneNum,
            String rawJson,
            String schemaSha256
    ) {}

    public record MobileDeviceStreams(
            String deviceKey,
            String deviceUid,
            String model,
            Long statusDsId,
            Long primaryRadDsId,
            Long locationDsId,
            Long connDsId
    ) {}

    public static final class EnricherCatalog {
        public String storeKey = CatalogMetadata.STORE_KEY;
        public int idScope = CatalogMetadata.ID_SCOPE;
        public long startObsId = 35_000_000_000L;
        public final Map<Long, StreamMeta> byId = new LinkedHashMap<>();
        public final Map<Integer, Map<String, Long>> laneStreams = new TreeMap<>();
        public final Map<Integer, Long> laneCameraConnStream = new HashMap<>();
        public final Map<Integer, String> laneCam0Uid = new HashMap<>();
        public final Map<Integer, Long> laneFoiId = new HashMap<>();
        public final Map<Integer, Double> laneBaseGamma = new HashMap<>();
        public final Map<Integer, Double> laneBaseNeutron = new HashMap<>();
        public final List<MobileDeviceStreams> mobileDevices = new ArrayList<>();
        public final Map<LocalDate, Long> existingGammaRowsPerLaneHourByDate = new HashMap<>();

        public double baseGamma(int lane) {
            return laneBaseGamma.getOrDefault(lane, 118.0 + (lane % 7) * 4.5);
        }

        public double baseNeutron(int lane) {
            return laneBaseNeutron.getOrDefault(lane, 1.7 + (lane % 5) * 0.22);
        }

        public long existingGammaDensity(LocalDate date) {
            return existingGammaRowsPerLaneHourByDate.getOrDefault(date, 0L);
        }

        public List<Integer> activeLaneNumbers() {
            return new ArrayList<>(laneStreams.keySet());
        }
    }

    public record DayTask(
            LocalDate date,
            int dayOffsetFromAnchor,
            boolean isHistoricalAnchor,
            Instant windowStart,
            Instant windowEnd
    ) {}

    public record GeneratedGen(
            UUID jobId,
            UUID genId,
            String tag,
            String profile,
            Instant windowStart,
            Instant windowEnd,
            String pqRel,
            String mfRel,
            String scRel,
            String pqSha,
            String mfSha,
            String scSha,
            long pqBytes,
            long mfBytes,
            long scBytes,
            long rowCount,
            long minId,
            long maxId,
            Instant minResTime,
            Instant maxResTime,
            List<Long> streamIds,
            Map<Long, ArchiveCatalog.StreamSummaryCounters> summariesByStream,
            Map<String, Long> eventLocators
    ) {}

    public static void main(String[] args) throws Exception {
        Options opts = parseArgs(args);
        if (opts.selfTestDir() != null) {
            runSelfTest(opts.selfTestDir());
            return;
        }
        run(opts);
    }

    public static Options parseArgs(String[] args) throws IOException {
        Map<String, String> m = new HashMap<>();
        for (String a : args) {
            if (a.startsWith("--")) {
                int eq = a.indexOf('=');
                if (eq > 2) {
                    m.put(a.substring(2, eq), a.substring(eq + 1));
                } else {
                    m.put(a.substring(2), "true");
                }
            }
        }
        String pgUrl = m.getOrDefault("pg-url", "jdbc:postgresql://127.0.0.1:15432/gis");
        String pgUser = m.getOrDefault("pg-user", "oscar_bootstrap");
        String pgPass = m.getOrDefault("pg-pass", System.getenv().getOrDefault("PGPASSWORD", ""));
        if (pgPass.isEmpty() && m.containsKey("pg-pass-file")) {
            pgPass = Files.readString(Path.of(m.get("pg-pass-file")), StandardCharsets.UTF_8).trim();
        }
        Path archiveRoot = Path.of(m.getOrDefault("archive-root", "/mnt/oscar-10yr/@archive"));
        Path stateRoot = Path.of(m.getOrDefault("state-root", "/mnt/oscar-10yr/@oscar_state"));
        String anchorRaw = m.getOrDefault("anchor-date", "2026-12-01").trim();
        LocalDate anchorDate = "now".equalsIgnoreCase(anchorRaw)
                ? LocalDate.now(ZoneOffset.UTC)
                : LocalDate.parse(anchorRaw);
        int trailingDays = Math.max(7, Math.min(90, Integer.parseInt(m.getOrDefault("trailing-days", "45"))));
        boolean historicalAnchors = Boolean.parseBoolean(m.getOrDefault("historical-anchors", "true"));
        boolean seedHostHistory = Boolean.parseBoolean(m.getOrDefault("seed-host-history", "true"));
        int defaultThreads = Math.max(1, Math.min(8, Runtime.getRuntime().availableProcessors()));
        int threads = Math.max(1, Integer.parseInt(m.getOrDefault("threads", String.valueOf(defaultThreads))));
        boolean force = Boolean.parseBoolean(m.getOrDefault("force", "false"));
        boolean revert = Boolean.parseBoolean(m.getOrDefault("revert", "false"));
        Path selfTestDir = null;
        if (m.containsKey("self-test")) {
            String val = m.get("self-test");
            selfTestDir = "true".equalsIgnoreCase(val)
                    ? Files.createTempDirectory("oscar-health-enrich-selftest-")
                    : Path.of(val);
        }
        return new Options(pgUrl, pgUser, pgPass, archiveRoot, stateRoot, anchorDate,
                trailingDays, historicalAnchors, seedHostHistory, threads, force, revert, selfTestDir);
    }

    public static void run(Options opts) throws Exception {
        if (opts.pgPass() == null || opts.pgPass().isEmpty()) {
            throw new IllegalArgumentException(
                    "PostgreSQL password required via --pg-pass=..., --pg-pass-file=..., or PGPASSWORD env var");
        }
        long t0 = System.currentTimeMillis();
        System.out.printf(Locale.ROOT,
                "=== OSCAR 10-Year Health Signal Enricher ===%n" +
                "mode=%s | anchor=%s | trailingDays=%d | historical=%s | seedHostHistory=%s | threads=%d%n" +
                "archive=%s | state=%s | pg=%s%n",
                opts.revert() ? "REVERT" : (opts.force() ? "FORCE_APPLY" : "APPLY"),
                opts.anchorDate(), opts.trailingDays(), opts.historicalAnchors(),
                opts.seedHostHistory(), opts.threads(),
                opts.archiveRoot(), opts.stateRoot(), opts.pgUrl());

        if (opts.revert()) {
            revertEnrichment(opts);
            System.out.printf(Locale.ROOT, "=== Health enrichment revert finished in %.1fs ===%n",
                    (System.currentTimeMillis() - t0) / 1000.0);
            return;
        }

        if (opts.force()) {
            revertEnrichment(opts);
        }

        List<DayTask> plan = buildDayPlan(opts.anchorDate(), opts.trailingDays(), opts.historicalAnchors());
        EnricherCatalog cat;
        Set<UUID> alreadyPresent;
        try (Connection c = DriverManager.getConnection(opts.pgUrl(), opts.pgUser(), opts.pgPass())) {
            cat = discoverCatalog(c, plan);
            alreadyPresent = loadExistingEnrichmentGenIds(c);
        }

        System.out.printf(Locale.ROOT,
                "[Enrich] Discovered store=%s scope=%d lanes=%d mobileDevices=%d datastreams=%d startObsId=%,d%n",
                cat.storeKey, cat.idScope, cat.laneStreams.size(), cat.mobileDevices.size(),
                cat.byId.size(), cat.startObsId);

        if (cat.laneStreams.isEmpty()) {
            throw new IllegalStateException("No fixed lane datastreams discovered in oscar.obs_datastreams");
        }

        List<DayTask> pendingDays = new ArrayList<>();
        int skippedGens = 0;
        for (DayTask dt : plan) {
            UUID telGen = deterministicGenId("RAW_TELEMETRY", dt.date(), opts.anchorDate());
            UUID evGen = deterministicGenId("RAW_EVENTS", dt.date(), opts.anchorDate());
            if (!opts.force() && alreadyPresent.contains(telGen) && alreadyPresent.contains(evGen)) {
                skippedGens += 2;
                continue;
            }
            pendingDays.add(dt);
        }

        if (pendingDays.isEmpty()) {
            System.out.printf(Locale.ROOT,
                    "[Enrich] Already applied (%d enrichment generations present for anchor %s). Skipping (pass --force to rebuild or --revert to remove).%n",
                    skippedGens, opts.anchorDate());
            if (opts.seedHostHistory()) {
                seedHostHistoryShards(opts.stateRoot(), opts.anchorDate(), opts.trailingDays(), opts.historicalAnchors(), false);
            }
            return;
        }

        List<GeneratedGen> generated = generateAllParquetFiles(cat, pendingDays, opts.anchorDate(), opts.archiveRoot(), opts.threads());

        try (Connection c = DriverManager.getConnection(opts.pgUrl(), opts.pgUser(), opts.pgPass())) {
            registerGenerationsInPostgres(c, cat, generated);
        }

        if (opts.seedHostHistory()) {
            seedHostHistoryShards(opts.stateRoot(), opts.anchorDate(), opts.trailingDays(), opts.historicalAnchors(), opts.force());
        }

        long totalRows = 0L;
        long totalBytes = 0L;
        for (GeneratedGen g : generated) {
            totalRows += g.rowCount();
            totalBytes += g.pqBytes() + g.mfBytes() + g.scBytes();
        }
        System.out.printf(Locale.ROOT,
                "=== Health enrichment complete: %d generations (%d skipped), %,d rows, %.2f MiB in %.1fs ===%n",
                generated.size(), skippedGens, totalRows, totalBytes / (1024.0 * 1024.0),
                (System.currentTimeMillis() - t0) / 1000.0);
    }

    // =========================================================================
    // Deterministic Planning & UUID / Marker Generation
    // =========================================================================

    public static List<DayTask> buildDayPlan(LocalDate anchorDate, int trailingDays, boolean historicalAnchors) {
        List<DayTask> tasks = new ArrayList<>();
        LocalDate trailingStart = anchorDate.minusDays(trailingDays - 1L);

        if (historicalAnchors) {
            for (int year : new int[]{2024, 2025}) {
                LocalDate histStart = LocalDate.of(year, 7, 10);
                for (int i = 0; i < 7; i++) {
                    LocalDate d = histStart.plusDays(i);
                    if (d.isBefore(trailingStart)) {
                        Instant ws = d.atStartOfDay().toInstant(ZoneOffset.UTC);
                        Instant we = d.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC);
                        int off = (int) ChronoUnit.DAYS.between(d, anchorDate);
                        tasks.add(new DayTask(d, off, true, ws, we));
                    }
                }
            }
        }

        for (int off = trailingDays - 1; off >= 0; off--) {
            LocalDate d = anchorDate.minusDays(off);
            Instant ws = d.atStartOfDay().toInstant(ZoneOffset.UTC);
            Instant we = (off == 0)
                    ? d.atTime(23, 0).toInstant(ZoneOffset.UTC)
                    : d.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC);
            tasks.add(new DayTask(d, off, false, ws, we));
        }
        return tasks;
    }

    public static UUID deterministicJobId(String profile, LocalDate date, LocalDate anchorDate) {
        String key = MARKER_PREFIX + "job:" + profile + ":" + date + ":anchor=" + anchorDate;
        return UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
    }

    public static UUID deterministicGenId(String profile, LocalDate date, LocalDate anchorDate) {
        UUID jobId = deterministicJobId(profile, date, anchorDate);
        String key = MARKER_PREFIX + "gen:" + jobId;
        return UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
    }

    public static String verificationTag(String profile, LocalDate date, LocalDate anchorDate) {
        return MARKER_PREFIX + profile + ":" + date + ":anchor=" + anchorDate;
    }

    public static int extractLaneNumber(String text) {
        if (text == null || text.isBlank()) return -1;
        Matcher m = FLEX_LANE_PATTERN.matcher(text);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (NumberFormatException ignored) {
                return -1;
            }
        }
        return -1;
    }

    // =========================================================================
    // Adaptive Density Math (guarantees target hourly mean with Fano < 3.0)
    // =========================================================================

    /**
     * Computes exact sample count and elevated sample mean needed so that when combined with
     * {@code existingRowsPerHour} baseline rows at {@code baseMean}, the resulting hourly mean
     * equals {@code targetMultiplier * baseMean} while keeping bimodal Fano ratio strictly &lt; 3.0.
     */
    public static double[] computeAdaptiveShift(double baseMean, double targetMultiplier, long existingRowsPerHour) {
        if (existingRowsPerHour <= 0L) {
            return new double[]{120.0, baseMean * targetMultiplier};
        }
        int added = (int) Math.min(7200L, Math.max(360L, existingRowsPerHour * 2L));
        double ratio = (double) existingRowsPerHour / (double) added;
        double adjustedMult = 1.0 + (targetMultiplier - 1.0) * (1.0 + ratio);
        return new double[]{added, baseMean * adjustedMult};
    }

    // =========================================================================
    // Live PostgreSQL Catalog Discovery
    // =========================================================================

    private static EnricherCatalog discoverCatalog(Connection c, List<DayTask> plan) throws SQLException {
        EnricherCatalog cat = new EnricherCatalog();
        try (Statement st = c.createStatement()) {
            st.execute("SET search_path TO oscar, public");

            // 1. Discover store_key & id_scope
            try (ResultSet rs = st.executeQuery(
                    "SELECT store_key, id_scope FROM oscar.oscar_archive_generation " +
                    "WHERE state IN ('ACTIVE','SEALED') ORDER BY window_end DESC LIMIT 1")) {
                if (rs.next()) {
                    cat.storeKey = rs.getString(1);
                    cat.idScope = rs.getInt(2);
                }
            }

            // 2. Discover safe non-colliding starting observation ID
            try (ResultSet rs = st.executeQuery(
                    "SELECT GREATEST(" +
                    "  COALESCE((SELECT MAX(max_id) FROM oscar.oscar_archive_generation), 0)," +
                    "  COALESCE((SELECT MAX(id) FROM oscar.obs), 0)" +
                    ") + " + ID_SAFETY_HEADROOM)) {
                if (rs.next()) {
                    cat.startObsId = rs.getLong(1);
                }
            }

            // 3. Discover FOIs
            try (ResultSet rs = st.executeQuery("SELECT id, data::text FROM oscar.foi")) {
                while (rs.next()) {
                    long id = rs.getLong(1);
                    int lane = extractLaneNumber(rs.getString(2));
                    if (lane >= 1) {
                        cat.laneFoiId.putIfAbsent(lane, id);
                    }
                }
            }

            // 4. Discover obs_datastreams (lanes, cameras, mobile devices)
            Map<String, String> blobsToUpsert = new LinkedHashMap<>();
            Map<String, Map<String, Long>> mobileBuckets = new LinkedHashMap<>();
            Map<String, String> mobileUids = new LinkedHashMap<>();
            Map<String, String> mobileModels = new LinkedHashMap<>();

            try (ResultSet rs = st.executeQuery("SELECT id, data::text FROM oscar.obs_datastreams ORDER BY id")) {
                while (rs.next()) {
                    long id = rs.getLong(1);
                    String rawJson = rs.getString(2);
                    JsonObject obj = JsonParser.parseString(rawJson).getAsJsonObject();
                    String outputName = jsonStr(obj, "outputName");
                    String sysUid = "";
                    JsonElement sysEl = obj.get("system@id");
                    if (sysEl != null && sysEl.isJsonObject()) {
                        sysUid = jsonStr(sysEl.getAsJsonObject(), "uniqueID");
                    }
                    String sysLower = sysUid.toLowerCase(Locale.ROOT);
                    String outLower = outputName.toLowerCase(Locale.ROOT);
                    int lane = extractLaneNumber(sysUid);
                    String sha = CatalogMetadata.sha256Hex(rawJson);
                    blobsToUpsert.put(sha, rawJson);
                    cat.byId.put(id, new StreamMeta(id, outputName, sysUid, lane, rawJson, sha));

                    boolean isMobile = sysLower.contains("rs350") || sysLower.contains("rs-350")
                            || sysLower.contains("kromek") || sysLower.contains("d5")
                            || sysLower.contains("mobile") || sysLower.contains("backpack")
                            || outLower.startsWith("kromek")
                            || "foregroundreport".equals(outLower)
                            || "backgroundreport".equals(outLower);
                    if (isMobile) {
                        String devKey = (sysLower.contains("kromek") || sysLower.contains("d5") || outLower.startsWith("kromek"))
                                ? "kromek-d5"
                                : "rs350";
                        String model = "kromek-d5".equals(devKey) ? "Kromek D5" : "RS-350";
                        mobileBuckets.computeIfAbsent(devKey, k -> new HashMap<>()).put(outputName, id);
                        mobileUids.putIfAbsent(devKey, sysUid.isEmpty() ? ("urn:osh:mobile:" + devKey) : sysUid);
                        mobileModels.putIfAbsent(devKey, model);
                    } else if (lane >= 1) {
                        if (sysLower.contains(":ffmpeg:") || sysLower.contains(":camera:")) {
                            if (sysUid.endsWith(":0") || !cat.laneCam0Uid.containsKey(lane)) {
                                cat.laneCam0Uid.put(lane, sysUid);
                            }
                            if ("connectionStatus".equals(outputName)
                                    && (sysUid.endsWith(":0") || !cat.laneCameraConnStream.containsKey(lane))) {
                                cat.laneCameraConnStream.put(lane, id);
                            }
                        } else {
                            cat.laneStreams.computeIfAbsent(lane, k -> new HashMap<>()).putIfAbsent(outputName, id);
                        }
                    }
                }
            }

            for (Map.Entry<String, Map<String, Long>> e : mobileBuckets.entrySet()) {
                String key = e.getKey();
                Map<String, Long> outs = e.getValue();
                Long statusId = outs.getOrDefault("status", outs.get("KromekSerialStatusReport"));
                Long primaryRad = outs.getOrDefault("foregroundReport",
                        outs.getOrDefault("KromekDetectorRadiometricsV1Report", outs.get("backgroundReport")));
                Long locId = outs.get("location");
                Long connId = outs.get("connectionStatus");
                cat.mobileDevices.add(new MobileDeviceStreams(
                        key, mobileUids.get(key), mobileModels.get(key), statusId, primaryRad, locId, connId));
            }

            // Upsert discovered schemas into oscar_archive_schema_blob so FKs always succeed
            try (PreparedStatement ps = c.prepareStatement(
                    "INSERT INTO oscar.oscar_archive_schema_blob(schema_sha256, schema_json) " +
                    "VALUES (?, ?::jsonb) ON CONFLICT DO NOTHING")) {
                for (Map.Entry<String, String> b : blobsToUpsert.entrySet()) {
                    ps.setString(1, b.getKey());
                    ps.setString(2, b.getValue());
                    ps.addBatch();
                }
                ps.executeBatch();
            }

            // 5. Sample live gamma/neutron baseline per lane from oscar_obs_latest (fast O(streams) lookup)
            try (ResultSet rs = st.executeQuery(
                    "SELECT datastream_id, result_json::text FROM oscar.oscar_obs_latest " +
                    "WHERE store_key = '" + cat.storeKey.replace("'", "''") + "' AND id_scope = " + cat.idScope)) {
                while (rs.next()) {
                    long dsId = rs.getLong(1);
                    StreamMeta sm = cat.byId.get(dsId);
                    if (sm == null || sm.laneNum() < 1) continue;
                    String txt = rs.getString(2);
                    if (txt == null || txt.isBlank()) continue;
                    try {
                        JsonObject o = JsonParser.parseString(txt).getAsJsonObject();
                        if ("gammaCounts".equals(sm.outputName()) && o.has("gammaGrossCount")) {
                            double g = o.get("gammaGrossCount").getAsDouble();
                            if (g >= 20.0 && g <= 2000.0) cat.laneBaseGamma.put(sm.laneNum(), g);
                        } else if ("gammaThreshold".equals(sm.outputName()) && o.has("latestGammaBackground")) {
                            double g = o.get("latestGammaBackground").getAsDouble();
                            if (g >= 20.0 && g <= 2000.0) cat.laneBaseGamma.putIfAbsent(sm.laneNum(), g);
                        } else if ("neutronCounts".equals(sm.outputName()) && o.has("neutronGrossCount")) {
                            double n = o.get("neutronGrossCount").getAsDouble();
                            if (n >= 0.2 && n <= 30.0) cat.laneBaseNeutron.put(sm.laneNum(), n);
                        }
                    } catch (Exception ignored) {
                    }
                }
            } catch (SQLException ignored) {
                // Fresh host without oscar_obs_latest populated yet -> defaults apply
            }

            // 6. Estimate existing non-enrichment RAW_TELEMETRY gamma density per date
            if (!plan.isEmpty()) {
                Instant minWs = plan.get(0).windowStart();
                Instant maxWe = plan.get(plan.size() - 1).windowEnd();
                int activeLanes = Math.max(1, cat.laneStreams.size());
                try (PreparedStatement ps = c.prepareStatement(
                        "SELECT (g.window_start AT TIME ZONE 'UTC')::date AS d, SUM(g.row_count) " +
                        "FROM oscar.oscar_archive_generation g " +
                        "WHERE g.store_key = ? AND g.id_scope = ? " +
                        "  AND g.profile = 'RAW_TELEMETRY' AND g.state IN ('ACTIVE','SEALED') " +
                        "  AND g.window_end > ? AND g.window_start < ? " +
                        "  AND NOT EXISTS (" +
                        "    SELECT 1 FROM oscar.oscar_archive_verification v " +
                        "    WHERE v.generation_id = g.id AND v.detail LIKE ?" +
                        "  ) " +
                        "GROUP BY 1")) {
                    ps.setString(1, cat.storeKey);
                    ps.setInt(2, cat.idScope);
                    ps.setTimestamp(3, Timestamp.from(minWs));
                    ps.setTimestamp(4, Timestamp.from(maxWe));
                    ps.setString(5, MARKER_PREFIX + "%");
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) {
                            LocalDate d = rs.getDate(1).toLocalDate();
                            long totalRows = rs.getLong(2);
                            // Gamma rows represent ~45-50% of RAW_TELEMETRY rows
                            long estPerLaneHr = Math.min(3600L,
                                    (long) Math.ceil((totalRows * 0.50) / (activeLanes * 24.0)));
                            cat.existingGammaRowsPerLaneHourByDate.put(d, estPerLaneHr);
                        }
                    }
                }
            }
        }
        return cat;
    }

    private static Set<UUID> loadExistingEnrichmentGenIds(Connection c) throws SQLException {
        Set<UUID> existing = new HashSet<>();
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT generation_id FROM oscar.oscar_archive_verification WHERE detail LIKE ?")) {
            ps.setString(1, MARKER_PREFIX + "%");
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    existing.add((UUID) rs.getObject(1));
                }
            }
        }
        return existing;
    }

    // =========================================================================
    // Parallel Parquet V2 Generation (RAW_TELEMETRY + RAW_EVENTS per day)
    // =========================================================================

    public static List<GeneratedGen> generateAllParquetFiles(
            EnricherCatalog cat,
            List<DayTask> days,
            LocalDate anchorDate,
            Path archiveRoot,
            int threads
    ) throws Exception {
        int workers = Math.max(1, Math.min(threads, days.size()));
        ExecutorService pool = Executors.newFixedThreadPool(workers);
        List<Future<List<GeneratedGen>>> futures = new ArrayList<>();
        AtomicInteger doneDays = new AtomicInteger();
        long t0 = System.currentTimeMillis();

        for (int w = 0; w < workers; w++) {
            final int shard = w;
            futures.add(pool.submit(() -> {
                List<GeneratedGen> out = new ArrayList<>();
                try (Connection duckJdbc = DriverManager.getConnection("jdbc:duckdb:");
                     Statement st = duckJdbc.createStatement()) {
                    st.execute("SET threads = 1");
                    st.execute("SET memory_limit = '512MB'");
                    st.execute("CREATE TABLE tel_rows (" +
                            "id_scope INTEGER, id_value BIGINT, datastream_scope INTEGER, datastream_id BIGINT, " +
                            "foi_scope INTEGER, foi_id BIGINT, phenomenon_time TIMESTAMP, result_time TIMESTAMP, " +
                            "result_json VARCHAR, archive_version INTEGER, profile VARCHAR)");
                    st.execute("CREATE TABLE ev_rows (" +
                            "id_scope INTEGER, id_value BIGINT, datastream_scope INTEGER, datastream_id BIGINT, " +
                            "foi_scope INTEGER, foi_id BIGINT, phenomenon_time TIMESTAMP, result_time TIMESTAMP, " +
                            "result_json VARCHAR, archive_version INTEGER, profile VARCHAR, " +
                            "ocr_norm VARCHAR, occ_obs_id VARCHAR, event_id VARCHAR, adj_code INTEGER, adj_count INTEGER, " +
                            "gamma_alarm BOOLEAN, neutron_alarm BOOLEAN, max_gamma DOUBLE, max_neutron DOUBLE)");
                    DuckDBConnection duckConn = duckJdbc.unwrap(DuckDBConnection.class);

                    for (int i = shard; i < days.size(); i += workers) {
                        DayTask day = days.get(i);
                        long baseId = cat.startObsId + (long) i * IDS_PER_DAY_BLOCK;
                        GeneratedGen telGen = generateTelemetryDay(duckConn, st, cat, day, anchorDate, archiveRoot, baseId);
                        if (telGen != null) out.add(telGen);
                        GeneratedGen evGen = generateEventsDay(duckConn, st, cat, day, anchorDate, archiveRoot, baseId + 1_500_000L);
                        if (evGen != null) out.add(evGen);

                        int done = doneDays.incrementAndGet();
                        if (done % 15 == 0 || done == days.size()) {
                            System.out.printf(Locale.ROOT, "[Enrich] Generated %d/%d days (%.1fs)%n",
                                    done, days.size(), (System.currentTimeMillis() - t0) / 1000.0);
                        }
                    }
                }
                return out;
            }));
        }

        List<GeneratedGen> all = new ArrayList<>();
        try {
            for (Future<List<GeneratedGen>> f : futures) {
                all.addAll(f.get());
            }
        } finally {
            pool.shutdownNow();
        }
        return all;
    }

    private static GeneratedGen generateTelemetryDay(
            DuckDBConnection duckConn,
            Statement st,
            EnricherCatalog cat,
            DayTask day,
            LocalDate anchorDate,
            Path archiveRoot,
            long startId
    ) throws Exception {
        UUID jobId = deterministicJobId("RAW_TELEMETRY", day.date(), anchorDate);
        UUID genId = deterministicGenId("RAW_TELEMETRY", day.date(), anchorDate);
        String tag = verificationTag("RAW_TELEMETRY", day.date(), anchorDate);

        Path relDir = Path.of("datasets/observations/date=" + day.date() + "/profile=RAW_TELEMETRY");
        Path absDir = archiveRoot.resolve(relDir);
        Files.createDirectories(absDir);

        String pqName = "generation-" + genId + ".parquet";
        String mfName = "generation-" + genId + ".manifest.json";
        String scName = "generation-" + genId + ".schemas.json.gz";
        Path pqPath = absDir.resolve(pqName);
        Path mfPath = absDir.resolve(mfName);
        Path scPath = absDir.resolve(scName);

        AtomicLong idGen = new AtomicLong(startId);
        long[] minMaxCount = {Long.MAX_VALUE, Long.MIN_VALUE, 0L};
        Instant[] minMaxRes = {null, null};
        TreeSet<Long> seenStreams = new TreeSet<>();
        Map<Long, SeederArchiveBridge.StreamAccumulator> sparseAcc = new HashMap<>();

        Random rng = new Random(0x410A11L ^ day.date().toEpochDay() * 31337L);
        int maxHour = day.dayOffsetFromAnchor() == 0 ? 22 : 23;
        long existingDensity = cat.existingGammaDensity(day.date());
        boolean inTrailing7 = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() <= 6;
        boolean inTrailing14 = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() <= 13;
        boolean isAnchorDay = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() == 0;
        boolean isHistStormDay = day.isHistoricalAnchor() && day.date().getDayOfMonth() == 15;

        st.execute("DELETE FROM tel_rows");
        try (DuckDBAppender app = duckConn.createAppender(DuckDBConnection.DEFAULT_SCHEMA, "tel_rows")) {
            // 1. Site-wide Rn-222 -> Pb-214 3-hour rainfall washout (Anchor Day 05:00-07:00 UTC + 2024/2025-07-15)
            //    Also emit baseline peer hours across all lanes if existing density is 0 so PeerBaselineNormalizer
            //    and detectRainfallWashoutHours always have pre-storm + decay hours.
            if (isAnchorDay || isHistStormDay || (inTrailing7 && existingDensity == 0L)) {
                List<Integer> allLanes = cat.activeLaneNumbers();
                for (int lane : allLanes) {
                    Map<String, Long> lm = cat.laneStreams.get(lane);
                    if (lm == null) continue;
                    Long gDs = lm.get("gammaCounts");
                    Long nDs = lm.get("neutronCounts");
                    Long foiId = cat.laneFoiId.get(lane);
                    if (gDs == null) continue;
                    double bgG = cat.baseGamma(lane);
                    double bgN = cat.baseNeutron(lane);

                    for (int h = 0; h <= maxHour; h++) {
                        boolean rainHour = (isAnchorDay || isHistStormDay) && (h >= 5 && h <= 7);
                        if (!rainHour && existingDensity > 0L) {
                            continue; // Existing archive already supplies clean non-rain baseline hours
                        }
                        if (!rainHour && lane == 7 && (inTrailing14 || day.isHistoricalAnchor())) {
                            continue; // Section 2 owns Lane07's non-rain diurnal + post-tamper alignment hours
                        }
                        if (rainHour && lane == 24) {
                            continue; // Lane24 05-07Z models neutron HV corona (non-flat neutron)
                        }
                        double mult = 1.0;
                        if (rainHour) {
                            if (h == 5) mult = 1.24;
                            else if (h == 6) mult = 1.16;
                            else mult = 1.08;
                        }
                        int samples;
                        double targetMean;
                        if (rainHour) {
                            double[] adj = computeAdaptiveShift(bgG, mult, existingDensity);
                            samples = (int) adj[0];
                            targetMean = adj[1];
                        } else {
                            samples = 12;
                            targetMean = bgG;
                        }
                        Instant hourStart = day.date().atTime(h, 0).toInstant(ZoneOffset.UTC);
                        long stepMs = Math.max(100L, 3_600_000L / Math.max(1, samples));
                        for (int s = 0; s < samples; s++) {
                            Instant ts = hourStart.plusMillis(s * stepMs);
                            double noise = rng.nextGaussian() * 2.0;
                            int gross = Math.max(20, (int) Math.round(targetMean + noise));
                            int ch = Math.max(4, gross / 4);
                            int ch4 = Math.max(4, gross - 3 * ch);
                            String gJson = buildGammaJson(ts, "Background", gross, ch, ch, ch, ch4);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, ts, gJson,
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                        if (nDs != null && (rainHour || existingDensity == 0L)) {
                            int nSamples = rainHour ? 30 : 6;
                            long nStepMs = 3_600_000L / nSamples;
                            for (int s = 0; s < nSamples; s++) {
                                Instant ts = hourStart.plusMillis(s * nStepMs);
                                int nGross = Math.max(1, (int) Math.round(bgN));
                                int n1 = nGross / 2;
                                int n2 = nGross - n1;
                                String nJson = buildNeutronJson(ts, "Background", nGross, n1, n2, 0, 0);
                                appendTelRow(app, cat.idScope, idGen.getAndIncrement(), nDs, foiId, ts, nJson,
                                        seenStreams, minMaxCount, minMaxRes, null, false);
                            }
                        }
                    }
                }
            }

            // 2. Lane07: Afternoon sun-facing diurnal PMT thermal swing (g2/g4 >25% at 16:00-18:00 UTC)
            //    + post-tamper pillar alignment offset on Anchor Day (g2 sustained +30% across >=18h -> DIAG-GAMMA-ALIGNMENT)
            if (cat.laneStreams.containsKey(7) && (inTrailing14 || day.isHistoricalAnchor())) {
                Map<String, Long> lm = cat.laneStreams.get(7);
                Long gDs = lm.get("gammaCounts");
                Long foiId = cat.laneFoiId.get(7);
                if (gDs != null) {
                    double bgG = cat.baseGamma(7);
                    double chBase = bgG / 4.0;
                    for (int h = 0; h <= maxHour; h++) {
                        boolean isRain = (isAnchorDay || isHistStormDay) && (h >= 5 && h <= 7);
                        if (isRain) continue;
                        boolean isDiurnalPeak = (inTrailing7 || day.isHistoricalAnchor()) && (h >= 16 && h <= 18);
                        boolean isPostTamperAlign = isAnchorDay;
                        if (!isDiurnalPeak && !isPostTamperAlign && existingDensity > 0L) {
                            continue;
                        }
                        double m1 = 1.0, m2 = 1.0, m3 = 1.0, m4 = 1.0;
                        if (isPostTamperAlign) {
                            m2 = 1.32; // Sustained >20% single-channel post-tamper misalignment across all non-rain hours
                        }
                        if (isDiurnalPeak) {
                            double g2Diurnal = (h == 17) ? 1.46 : 1.36;
                            double g4Diurnal = (h == 17) ? 1.40 : 1.32;
                            m2 = Math.max(m2, g2Diurnal);
                            m4 = g4Diurnal;
                        }
                        boolean shifted = (m2 > 1.01 || m4 > 1.01);
                        double[] adj2 = shifted ? computeAdaptiveShift(chBase, m2, existingDensity) : new double[]{24.0, chBase};
                        double[] adj4 = shifted ? computeAdaptiveShift(chBase, m4, existingDensity) : new double[]{24.0, chBase};
                        int samples = (int) Math.max(adj2[0], adj4[0]);
                        double t1 = chBase;
                        double t2 = adj2[1];
                        double t3 = chBase;
                        double t4 = adj4[1];
                        Instant hourStart = day.date().atTime(h, 0).toInstant(ZoneOffset.UTC);
                        long stepMs = Math.max(100L, 3_600_000L / Math.max(1, samples));
                        for (int s = 0; s < samples; s++) {
                            Instant ts = hourStart.plusMillis(s * stepMs);
                            int c1 = Math.max(4, (int) Math.round(t1 + rng.nextGaussian() * 1.2));
                            int c2 = Math.max(4, (int) Math.round(t2 + rng.nextGaussian() * 1.2));
                            int c3 = Math.max(4, (int) Math.round(t3 + rng.nextGaussian() * 1.2));
                            int c4 = Math.max(4, (int) Math.round(t4 + rng.nextGaussian() * 1.2));
                            String gJson = buildGammaJson(ts, "Background", c1 + c2 + c3 + c4, c1, c2, c3, c4);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, ts, gJson,
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                    }
                }
            }

            // 3. Lane12: Recurring daytime shift-hour Fault - Gamma High (08:00-17:00 UTC) with <5m quick recovery
            //    + parked-vehicle gamma background suppression dips (>=10% below EMA)
            if (cat.laneStreams.containsKey(12) && (inTrailing7 || day.isHistoricalAnchor())) {
                Map<String, Long> lm = cat.laneStreams.get(12);
                Long gDs = lm.get("gammaCounts");
                Long gtDs = lm.get("gammaThreshold");
                Long foiId = cat.laneFoiId.get(12);
                if (gDs != null) {
                    double bgG = cat.baseGamma(12);
                    int nomCh = (int) Math.round(bgG / 4.0);
                    int nomGross = nomCh * 4;
                    double thresh = Math.round((bgG + 7.0 * Math.sqrt(Math.max(10.0, bgG))) * 100.0) / 100.0;

                    if (gtDs != null) {
                        Instant t0 = day.date().atTime(0, 1).toInstant(ZoneOffset.UTC);
                        String gtJson = String.format(Locale.ROOT,
                                "{\"samplingTime\":\"%s\",\"threshold\":%.2f,\"sigma\":%.2f,\"nSigma\":7.0,\"latestGammaBackground\":%.1f}",
                                t0, thresh, Math.sqrt(bgG), bgG);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gtDs, foiId, t0, gtJson,
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }

                    // Establish clean nominal EMA baseline at start of every non-rain hour
                    for (int h = 0; h <= maxHour; h++) {
                        if ((isAnchorDay || isHistStormDay) && h >= 5 && h <= 7) continue;
                        Instant ts = day.date().atTime(h, 0, 5).toInstant(ZoneOffset.UTC);
                        String gJson = buildGammaJson(ts, "Background", nomGross, nomCh, nomCh, nomCh, nomCh);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, ts, gJson,
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }

                    // Shift-hour quick-recovery Fault - Gamma High bursts (09, 11, 13, 15 UTC -> 4/day = 28 in 7d >= 5!)
                    for (int h : new int[]{9, 11, 13, 15}) {
                        if (h > maxHour) continue;
                        Instant preTs = day.date().atTime(h, 19, 50).toInstant(ZoneOffset.UTC);
                        Instant faultTs = day.date().atTime(h, 20, 0).toInstant(ZoneOffset.UTC);
                        Instant recovTs = day.date().atTime(h, 20, 45).toInstant(ZoneOffset.UTC);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, preTs,
                                buildGammaJson(preTs, "Background", nomGross, nomCh, nomCh, nomCh, nomCh),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, faultTs,
                                buildGammaJson(faultTs, "Fault - Gamma High", 2640, 660, 660, 660, 660),
                                seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, recovTs,
                                buildGammaJson(recovTs, "Background", nomGross, nomCh, nomCh, nomCh, nomCh),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }

                    // Parked-vehicle background suppression dips (>=18% below nominal) at 10:15 & 14:15 UTC
                    int dipGross = Math.max(20, (int) Math.round(bgG * 0.78));
                    int dipCh = Math.max(4, dipGross / 4);
                    for (int h : new int[]{10, 14}) {
                        if (h > maxHour) continue;
                        for (int k = 0; k < 6; k++) {
                            Instant dipTs = day.date().atTime(h, 15, k * 5).toInstant(ZoneOffset.UTC);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, dipTs,
                                    buildGammaJson(dipTs, "Background", dipCh * 4, dipCh, dipCh, dipCh, dipCh),
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                        Instant recTs = day.date().atTime(h, 16, 30).toInstant(ZoneOffset.UTC);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, recTs,
                                buildGammaJson(recTs, "Background", nomGross, nomCh, nomCh, nomCh, nomCh),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }
                }
            }

            // 4. Lane19: Speed missing/zero + >100 kph speed artifacts + SG1..SG3 setupGamma reboot & detector-mask drop
            if (cat.laneStreams.containsKey(19) && (inTrailing7 || day.isHistoricalAnchor())) {
                Map<String, Long> lm = cat.laneStreams.get(19);
                Long spDs = lm.get("speed");
                Long sgDs = lm.get("setupGamma");
                Long foiId = cat.laneFoiId.get(19);
                if (spDs != null) {
                    for (int h = 6; h <= Math.min(maxHour, 21); h++) {
                        // Missing / zero speed readings + >100 kph photo-beam artifacts
                        Instant zTs = day.date().atTime(h, 12, 0).toInstant(ZoneOffset.UTC);
                        String zJson = String.format(Locale.ROOT,
                                "{\"samplingTime\":\"%s\",\"speedTime\":0.0,\"speedMPH\":0.0,\"speedKPH\":0.0}", zTs);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), spDs, foiId, zTs, zJson,
                                seenStreams, minMaxCount, minMaxRes, null, false);
                        if (h % 2 == 0) {
                            Instant artTs = day.date().atTime(h, 28, 0).toInstant(ZoneOffset.UTC);
                            String artJson = String.format(Locale.ROOT,
                                    "{\"samplingTime\":\"%s\",\"speedTime\":0.008,\"speedMPH\":88.5,\"speedKPH\":142.5}", artTs);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), spDs, foiId, artTs, artJson,
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                    }
                }
                if (sgDs != null) {
                    // Baseline SG1..SG3 at 00:02 UTC on Day -2; mid-day reboot echo on Day -1; parameter + mask drop on Day 0
                    if (day.dayOffsetFromAnchor() == 2 || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 11)) {
                        Instant sgTs = day.date().atTime(0, 2, 0).toInstant(ZoneOffset.UTC);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), sgDs, foiId, sgTs,
                                buildSetupGammaJson(sgTs, 5000, 20, 3, 7.0, "1111"),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    } else if (day.dayOffsetFromAnchor() == 1 || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 12)) {
                        Instant sgTs = day.date().atTime(14, 4, 0).toInstant(ZoneOffset.UTC);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), sgDs, foiId, sgTs,
                                buildSetupGammaJson(sgTs, 5000, 20, 3, 7.0, "1111"),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    } else if (isAnchorDay || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 13)) {
                        Instant sgTs = day.date().atTime(10, 30, 0).toInstant(ZoneOffset.UTC);
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), sgDs, foiId, sgTs,
                                buildSetupGammaJson(sgTs, 5000, 20, 3, 8.5, "1101"),
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }
                }
            }

            // 5. Lane24: Early-morning ~06:00 UTC He-3 neutron HV corona oscillation (n1 spikes)
            //    + single-channel g3 bidirectional HV arcing spikes with Fano > 3.0 (12h on anchor day)
            //    + master-only gamma-induced neutron crosstalk (6 events across trailing 6 days)
            if (cat.laneStreams.containsKey(24) && (inTrailing7 || day.isHistoricalAnchor())) {
                Map<String, Long> lm = cat.laneStreams.get(24);
                Long gDs = lm.get("gammaCounts");
                Long nDs = lm.get("neutronCounts");
                Long foiId = cat.laneFoiId.get(24);
                double bgG = cat.baseGamma(24);
                double bgN = cat.baseNeutron(24);
                int chNom = Math.max(12, (int) Math.round(bgG / 4.0));

                // 5a. Early-morning He-3 neutron corona (05:00, 06:00, 07:00 UTC) + clean midday baseline
                if (nDs != null) {
                    long existingN = Math.max(0L, existingDensity / 2L);
                    for (int h = 0; h <= maxHour; h++) {
                        boolean isCorona = (h >= 5 && h <= 7);
                        if (!isCorona && existingN > 0L) continue;
                        if (isCorona) {
                            double mult = (h == 6) ? 4.8 : 2.8;
                            double[] adj = computeAdaptiveShift(Math.max(1.5, bgN), mult, existingN);
                            int samples = Math.min(3600, Math.max(60, (int) adj[0]));
                            int targetN = Math.max(7, (int) Math.round(adj[1]));
                            Instant hourStart = day.date().atTime(h, 0).toInstant(ZoneOffset.UTC);
                            long stepMs = Math.max(100L, 3_600_000L / samples);
                            for (int s = 0; s < samples; s++) {
                                Instant ts = hourStart.plusMillis(s * stepMs);
                                int n1 = (s % 5 == 0) ? Math.max(10, targetN + 4) : Math.max(6, targetN - 1);
                                int n2 = (s % 4 == 0) ? 1 : 0;
                                int n3 = (s % 5 == 0) ? 1 : 0;
                                int n4 = 0;
                                appendTelRow(app, cat.idScope, idGen.getAndIncrement(), nDs, foiId, ts,
                                        buildNeutronJson(ts, "Background", n1 + n2 + n3 + n4, n1, n2, n3, n4),
                                        seenStreams, minMaxCount, minMaxRes, null, false);
                            }
                            if (h == 6) {
                                Instant fTs = day.date().atTime(6, 15, 0).toInstant(ZoneOffset.UTC);
                                appendTelRow(app, cat.idScope, idGen.getAndIncrement(), nDs, foiId, fTs,
                                        buildNeutronJson(fTs, "Fault - Neutron High", 162, 160, 1, 1, 0),
                                        seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                            }
                        } else {
                            Instant hourStart = day.date().atTime(h, 0).toInstant(ZoneOffset.UTC);
                            for (int s = 0; s < 10; s++) {
                                Instant ts = hourStart.plusSeconds(s * 300L);
                                int nGross = Math.max(1, (int) Math.round(bgN));
                                appendTelRow(app, cat.idScope, idGen.getAndIncrement(), nDs, foiId, ts,
                                        buildNeutronJson(ts, "Background", nGross, nGross / 2, nGross - nGross / 2, 0, 0),
                                        seenStreams, minMaxCount, minMaxRes, null, false);
                            }
                        }
                    }
                }

                // 5b. Single-channel g3 bidirectional HV arcing spikes with Fano > 3.0 (12 hours on anchor day & Day -1)
                if (gDs != null && (day.dayOffsetFromAnchor() <= 1 || isHistStormDay)) {
                    for (int h = 0; h <= maxHour; h += 2) {
                        Instant hourStart = day.date().atTime(h, 0).toInstant(ZoneOffset.UTC);
                        // 120 alternating low/high arcing pairs -> guarantees g3 Fano > 4.0 even atop 3,600 nominal rows!
                        int pairCount = existingDensity > 1000L ? 140 : 60;
                        // Prime channel mean with 6 nominal samples so prevCnt >= 5 triggers bidirectional spike counter
                        for (int p = 0; p < 6; p++) {
                            Instant ts = hourStart.plusSeconds(p * 2L);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, ts,
                                    buildGammaJson(ts, "Background", chNom * 4, chNom, chNom, chNom, chNom),
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                        int lowG3 = Math.max(2, (int) Math.round(chNom * 0.15));
                        int highG3 = Math.max(92, (int) Math.round(chNom * 3.10));
                        long spacingMs = Math.max(2000L, 3_400_000L / Math.max(1, pairCount));
                        for (int p = 0; p < pairCount; p++) {
                            Instant tsHi = hourStart.plusSeconds(30L).plusMillis(p * spacingMs);
                            Instant tsLo = tsHi.plusMillis(Math.min(5000L, spacingMs / 2L));
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, tsHi,
                                    buildGammaJson(tsHi, "Background", chNom * 3 + highG3, chNom, chNom, highG3, chNom),
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                            appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, tsLo,
                                    buildGammaJson(tsLo, "Background", chNom * 3 + lowG3, chNom, chNom, lowG3, chNom),
                                    seenStreams, minMaxCount, minMaxRes, null, false);
                        }
                    }
                }

                // 5c. Master-only gamma-induced neutron crosstalk (gamma Alarm + <=5s later neutron Alarm with master >= 4*slave)
                if (gDs != null && nDs != null && maxHour >= 13) {
                    Instant gAlTs = day.date().atTime(13, 30, 0).toInstant(ZoneOffset.UTC);
                    Instant nAlTs = gAlTs.plusSeconds(1);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), gDs, foiId, gAlTs,
                            buildGammaJson(gAlTs, "Alarm", 860, 240, 230, 195, 195),
                            seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), nDs, foiId, nAlTs,
                            buildNeutronJson(nAlTs, "Alarm", 25, 14, 10, 1, 0),
                            seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                }
            }

            // 6. Lane31: Camera connectionStatus disconnect clusters (10 drops / 1800s offline in trailing 24h)
            if (cat.laneCameraConnStream.containsKey(31) && (day.dayOffsetFromAnchor() <= 2 || day.isHistoricalAnchor())) {
                Long camConnDs = cat.laneCameraConnStream.get(31);
                Long foiId = cat.laneFoiId.get(31);
                int dropCount = isAnchorDay ? 10 : 4;
                for (int k = 0; k < dropCount; k++) {
                    int h = Math.min(maxHour, 2 + k * 2);
                    Instant upBefore = day.date().atTime(h, 4, 0).toInstant(ZoneOffset.UTC);
                    Instant downTs = day.date().atTime(h, 5, 0).toInstant(ZoneOffset.UTC);
                    Instant upAfter = downTs.plusSeconds(180);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), camConnDs, foiId, upBefore,
                            "{\"samplingTime\":\"" + upBefore + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), camConnDs, foiId, downTs,
                            "{\"samplingTime\":\"" + downTs + "\",\"isConnected\":false}",
                            seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), camConnDs, foiId, upAfter,
                            "{\"samplingTime\":\"" + upAfter + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                }
            }

            // 7. Lanes 01-05:
            //    - Day -2 (14:22:00Z): Correlated <=3s multi-lane RPM connectionStatus dropout burst (DIAG-NET-CORRELATED-DROP)
            //    - Day -3 (03:00Z tamper -> 04:15Z early battery loss on Lanes 01-02 & 10:15Z ~6h depletion on Lanes 03-05 -> DIAG-POWER-LOSS-TAMPER)
            if (day.dayOffsetFromAnchor() == 2 || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 14)) {
                for (int lane = 1; lane <= 5; lane++) {
                    Map<String, Long> lm = cat.laneStreams.get(lane);
                    if (lm == null) continue;
                    Long csDs = lm.get("connectionStatus");
                    if (csDs == null) continue;
                    Long foiId = cat.laneFoiId.get(lane);
                    Instant preUp = day.date().atTime(14, 20, 0).toInstant(ZoneOffset.UTC);
                    Instant dropTs = day.date().atTime(14, 22, 0).toInstant(ZoneOffset.UTC).plusMillis((lane - 1) * 300L);
                    Instant recUp = dropTs.plusSeconds(45);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, preUp,
                            "{\"samplingTime\":\"" + preUp + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, dropTs,
                            "{\"samplingTime\":\"" + dropTs + "\",\"isConnected\":false}",
                            seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, recUp,
                            "{\"samplingTime\":\"" + recUp + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                }
            }
            if (day.dayOffsetFromAnchor() == 3 || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 13)) {
                for (int lane = 1; lane <= 5; lane++) {
                    Map<String, Long> lm = cat.laneStreams.get(lane);
                    if (lm == null) continue;
                    Long csDs = lm.get("connectionStatus");
                    if (csDs == null) continue;
                    Long foiId = cat.laneFoiId.get(lane);
                    Instant preUp = day.date().atTime(2, 55, 0).toInstant(ZoneOffset.UTC);
                    // Lanes 01-02 lose comm 75 min after 03:00Z tamper (<120m aging battery);
                    // Lanes 03-05 lose comm at 10:15Z (6h after sustained 03:00-04:01Z tamper)
                    Instant dropTs = (lane <= 2)
                            ? day.date().atTime(4, 15, lane * 5).toInstant(ZoneOffset.UTC)
                            : day.date().atTime(10, 15, lane * 5).toInstant(ZoneOffset.UTC);
                    Instant recUp = dropTs.plusSeconds(600);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, preUp,
                            "{\"samplingTime\":\"" + preUp + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, dropTs,
                            "{\"samplingTime\":\"" + dropTs + "\",\"isConnected\":false}",
                            seenStreams, minMaxCount, minMaxRes, sparseAcc, true);
                    appendTelRow(app, cat.idScope, idGen.getAndIncrement(), csDs, foiId, recUp,
                            "{\"samplingTime\":\"" + recUp + "\",\"isConnected\":true}",
                            seenStreams, minMaxCount, minMaxRes, null, false);
                }
            }

            // 8. Mobile (RS-350 & Kromek D5): gradual battery runtime decay & cold-start stabilization / K-40 drift
            if (!cat.mobileDevices.isEmpty()) {
                double progress = day.isHistoricalAnchor()
                        ? (day.date().getYear() == 2024 ? 0.40 : 0.65)
                        : Math.max(0.0, Math.min(1.0, (44.0 - day.dayOffsetFromAnchor()) / 44.0));
                for (MobileDeviceStreams dev : cat.mobileDevices) {
                    Long targetDs = dev.statusDsId() != null ? dev.statusDsId() : dev.primaryRadDsId();
                    if (targetDs == null) continue;
                    boolean isKromek = "kromek-d5".equals(dev.deviceKey());
                    double runtimeMin = isKromek
                            ? round1(545.0 - 195.0 * progress)   // 545 -> 350 min (>35% decay, <480m)
                            : round1(580.0 - 245.0 * progress);  // 580 -> 335 min (>42% decay, <360m)
                    double stabSec = isKromek
                            ? round1(82.0 + 248.0 * progress)    // 82 -> 330 s (>300s & >2x baseline)
                            : round1(75.0 + 270.0 * progress);   // 75 -> 345 s (>300s & >2x baseline)
                    double k40Drift = isKromek
                            ? round2(0.25 + 2.25 * progress)     // 0.25% -> 2.50% (>=2.0%)
                            : round2(0.20 + 0.60 * progress);
                    double fwhmPct = isKromek
                            ? round2(6.80 + 1.85 * progress)     // 6.80% -> 8.65% (+1.85 >= 1.5%)
                            : round2(6.90 + 0.45 * progress);
                    boolean lockLost = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() <= 6;

                    for (int h = 8; h <= Math.min(maxHour, 15); h++) {
                        Instant ts = day.date().atTime(h, 10, 0).toInstant(ZoneOffset.UTC);
                        double shiftFrac = (h - 8) / 8.0;
                        double battPct = round1(Math.max(12.0, 96.0 - shiftFrac * (50.0 + 28.0 * progress)));
                        boolean emitLockLoss = lockLost && (h == 8);
                        String json;
                        if (isKromek) {
                            json = String.format(Locale.ROOT,
                                    "{\"samplingTime\":\"%s\",\"timestamp\":\"%s\",\"batteryLevel\":%d,\"batteryCharge\":%.1f," +
                                    "\"estimatedFullRuntimeMin\":%.1f,\"coldStartStabSec\":%.1f,\"stabilizationLockLost\":%s," +
                                    "\"k40PeakDriftPct\":%.2f,\"energyResolutionFwhmPct\":%.2f,\"temperature\":34," +
                                    "\"gammaGrossCount\":112,\"neutronGrossCount\":1,\"alarmState\":\"Background\"}",
                                    ts, ts, (int) Math.round(battPct), battPct, runtimeMin, stabSec, emitLockLoss,
                                    k40Drift, fwhmPct);
                        } else {
                            json = String.format(Locale.ROOT,
                                    "{\"samplingTime\":\"%s\",\"batteryCharge\":%.1f,\"estimatedFullRuntimeMin\":%.1f," +
                                    "\"coldStartStabSec\":%.1f,\"stabilizationLockLost\":%s,\"k40PeakDriftPct\":%.2f," +
                                    "\"energyResolutionFwhmPct\":%.2f,\"scanMode\":\"NORMAL\",\"gammaBackground\":118.0," +
                                    "\"analysisEnabled\":true,\"alarmCategoryCode\":\"N\",\"gammaGrossCount\":118,\"neutronGrossCount\":2}",
                                    ts, battPct, runtimeMin, stabSec, emitLockLoss, k40Drift, fwhmPct);
                        }
                        appendTelRow(app, cat.idScope, idGen.getAndIncrement(), targetDs, null, ts, json,
                                seenStreams, minMaxCount, minMaxRes, null, false);
                    }
                }
            }
        }

        if (minMaxCount[2] == 0L) {
            return null;
        }

        String pqEsc = pqPath.toString().replace("'", "''");
        st.execute("COPY (SELECT * FROM tel_rows ORDER BY datastream_id, phenomenon_time, result_time, id_value) TO '"
                + pqEsc + "' (FORMAT PARQUET, PARQUET_VERSION V2, COMPRESSION ZSTD, COMPRESSION_LEVEL 3, ROW_GROUP_SIZE 65536)");
        applyWorldRead(pqPath);

        List<Long> streamIds = new ArrayList<>(seenStreams);
        byte[] scBytes = buildSchemasGz(cat, streamIds);
        Files.write(scPath, scBytes);
        applyWorldRead(scPath);
        String scSha = CatalogMetadata.sha256Hex(scBytes);

        long pqBytes = Files.size(pqPath);
        String pqSha = CatalogMetadata.sha256File(pqPath);
        Instant createdAt = day.windowEnd().plusSeconds(120);

        String pqRel = relDir.resolve(pqName).toString();
        String mfRel = relDir.resolve(mfName).toString();
        String scRel = relDir.resolve(scName).toString();

        byte[] mfBytes = buildManifestJson(
                cat.idScope, 2, genId, "RAW_TELEMETRY", day.windowStart(), day.windowEnd(),
                pqRel, pqSha, pqBytes, minMaxCount[2], minMaxCount[0], minMaxCount[1], streamIds,
                scRel, scSha, scBytes.length, false, createdAt);
        Files.write(mfPath, mfBytes);
        applyWorldRead(mfPath);
        String mfSha = CatalogMetadata.sha256Hex(mfBytes);

        Map<Long, ArchiveCatalog.StreamSummaryCounters> summaries = new LinkedHashMap<>();
        for (Map.Entry<Long, SeederArchiveBridge.StreamAccumulator> e : sparseAcc.entrySet()) {
            summaries.put(e.getKey(), e.getValue().finish());
        }

        return new GeneratedGen(
                jobId, genId, tag, "RAW_TELEMETRY", day.windowStart(), day.windowEnd(),
                pqRel, mfRel, scRel, pqSha, mfSha, scSha,
                pqBytes, mfBytes.length, scBytes.length,
                minMaxCount[2], minMaxCount[0], minMaxCount[1],
                minMaxRes[0] != null ? minMaxRes[0] : day.windowStart(),
                minMaxRes[1] != null ? minMaxRes[1] : day.windowEnd(),
                streamIds, summaries, Map.of());
    }

    private static GeneratedGen generateEventsDay(
            DuckDBConnection duckConn,
            Statement st,
            EnricherCatalog cat,
            DayTask day,
            LocalDate anchorDate,
            Path archiveRoot,
            long startId
    ) throws Exception {
        UUID jobId = deterministicJobId("RAW_EVENTS", day.date(), anchorDate);
        UUID genId = deterministicGenId("RAW_EVENTS", day.date(), anchorDate);
        String tag = verificationTag("RAW_EVENTS", day.date(), anchorDate);

        Path relDir = Path.of("datasets/observations/date=" + day.date() + "/profile=RAW_EVENTS");
        Path absDir = archiveRoot.resolve(relDir);
        Files.createDirectories(absDir);

        String pqName = "generation-" + genId + ".parquet";
        String mfName = "generation-" + genId + ".manifest.json";
        String scName = "generation-" + genId + ".schemas.json.gz";
        Path pqPath = absDir.resolve(pqName);
        Path mfPath = absDir.resolve(mfName);
        Path scPath = absDir.resolve(scName);

        AtomicLong idGen = new AtomicLong(startId);
        long[] minMaxCount = {Long.MAX_VALUE, Long.MIN_VALUE, 0L};
        Instant[] minMaxRes = {null, null};
        TreeSet<Long> seenStreams = new TreeSet<>();
        Map<Long, SeederArchiveBridge.StreamAccumulator> accByStream = new HashMap<>();
        Map<String, Long> eventLocators = new LinkedHashMap<>();

        Random rng = new Random(0x410E77L ^ day.date().toEpochDay() * 7919L);
        int maxHour = day.dayOffsetFromAnchor() == 0 ? 22 : 23;
        boolean inTrailing7 = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() <= 6;
        boolean isAnchorDay = !day.isHistoricalAnchor() && day.dayOffsetFromAnchor() == 0;

        st.execute("DELETE FROM ev_rows");
        try (DuckDBAppender app = duckConn.createAppender(DuckDBConnection.DEFAULT_SCHEMA, "ev_rows")) {
            // 1. Lane07: Pre-alignment cabinet tamper event at Day -1 22:00 UTC (immediately before Day 0 alignment shift)
            if (cat.laneStreams.containsKey(7) && (day.dayOffsetFromAnchor() == 1
                    || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 12))) {
                Long tamperDs = cat.laneStreams.get(7).get("tamper");
                Long foiId = cat.laneFoiId.get(7);
                if (tamperDs != null) {
                    Instant openTs = day.date().atTime(22, 10, 0).toInstant(ZoneOffset.UTC);
                    Instant closeTs = openTs.plusSeconds(180);
                    appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, openTs,
                            "{\"samplingTime\":\"" + openTs + "\",\"tamperStatus\":true}",
                            accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, closeTs,
                            "{\"samplingTime\":\"" + closeTs + "\",\"tamperStatus\":false}",
                            accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                }
            }

            // 2. Lane12: Sub-threshold gamma alarms paired with background suppression dips (DIAG-GAMMA-SUPPRESSION)
            if (cat.laneStreams.containsKey(12) && (inTrailing7 || day.isHistoricalAnchor())) {
                Long occDs = cat.laneStreams.get(12).get("occupancy");
                Long foiId = cat.laneFoiId.get(12);
                if (occDs != null) {
                    double bgG = cat.baseGamma(12);
                    // Sub-threshold peak: strictly below nominal (bgG + 4*sqrt(bgG)) and gammaThreshold (bgG + 7*sqrt(bgG))
                    double subThreshMaxG = Math.round((bgG + 2.2 * Math.sqrt(Math.max(10.0, bgG))) * 10.0) / 10.0;
                    for (int h : new int[]{10, 14}) {
                        if (h > maxHour) continue;
                        Instant occStart = day.date().atTime(h, 16, 0).toInstant(ZoneOffset.UTC);
                        Instant occEnd = occStart.plusSeconds(11);
                        long oid = idGen.getAndIncrement();
                        String evUuid = UUID.nameUUIDFromBytes((MARKER_PREFIX + "l12-sub:" + oid).getBytes(StandardCharsets.UTF_8)).toString();
                        String occJson = buildOccupancyJson(occStart, occEnd, subThreshMaxG, 2.0, true, false,
                                cat.baseNeutron(12), h, evUuid);
                        appendEvRow(app, cat.idScope, oid, occDs, foiId, occEnd, occJson,
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    }
                }
            }

            // 3. Lane19: Chattering tamper (<30s dwell) + ghost <1s occupancies (baseline <5/d -> 36 on anchor day!)
            //    + unexpected mid-day GX daily occupancy counter reset (42 -> 1 at 14:05 UTC)
            if (cat.laneStreams.containsKey(19) && (inTrailing7 || day.isHistoricalAnchor())) {
                Map<String, Long> lm = cat.laneStreams.get(19);
                Long tamperDs = lm.get("tamper");
                Long occDs = lm.get("occupancy");
                Long foiId = cat.laneFoiId.get(19);

                // 3a. Tamper chatter: 12 rapid (<30s dwell) transitions on Anchor Day (and 6/day on prior days)
                if (tamperDs != null) {
                    int pairs = isAnchorDay ? 12 : 6;
                    for (int k = 0; k < pairs; k++) {
                        int h = Math.min(maxHour, (k * 2) % (maxHour + 1));
                        int dwell = 9 + (k % 10); // 9..18s (<30s!)
                        Instant tOpen = day.date().atTime(h, 11, (k % 4) * 10).toInstant(ZoneOffset.UTC);
                        Instant tClose = tOpen.plusSeconds(dwell);
                        appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, tOpen,
                                "{\"samplingTime\":\"" + tOpen + "\",\"tamperStatus\":true}",
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                        appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, tClose,
                                "{\"samplingTime\":\"" + tClose + "\",\"tamperStatus\":false}",
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    }
                }

                // 3b. Ghost <1s occupancies: 2/day on prior days (baselineDailyGhost = 2.0 < 5.0!),
                //     then burst to 36 on anchor day (>= 20 -> DIAG-OCC-SPEED-ANOMALY ghostAnomaly=true!)
                //     + normal missing-speed occupancies + mid-day GX counter reset (42 -> 1 at 14:05Z -> DIAG-CONFIG-OR-REBOOT!)
                if (occDs != null) {
                    double bgG = cat.baseGamma(19);
                    double bgN = cat.baseNeutron(19);
                    int ghostCount = isAnchorDay ? 36 : 2;
                    for (int g = 0; g < ghostCount; g++) {
                        int h = Math.min(maxHour, 6 + (g % 15));
                        int min = (g * 3) % 55;
                        Instant start = day.date().atTime(h, min, 5).toInstant(ZoneOffset.UTC);
                        Instant end = start.plusMillis(400); // 0.4s strictly in (0.0, 1.0)
                        long oid = idGen.getAndIncrement();
                        int gxCounter = 10 + g;
                        String occJson = buildOccupancyJson(start, end, bgG * 1.05, bgN, false, false, bgN, gxCounter, null);
                        appendEvRow(app, cat.idScope, oid, occDs, foiId, end, occJson,
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    }

                    // Explicit mid-day GX daily counter reset (41 -> 42 -> 1 at 14:05 UTC) on Day -1 and Day 0
                    if ((day.dayOffsetFromAnchor() <= 1 || day.isHistoricalAnchor()) && maxHour >= 14) {
                        Instant s1 = day.date().atTime(13, 45, 0).toInstant(ZoneOffset.UTC);
                        Instant s2 = day.date().atTime(13, 55, 0).toInstant(ZoneOffset.UTC);
                        Instant s3 = day.date().atTime(14, 5, 0).toInstant(ZoneOffset.UTC);
                        appendEvRow(app, cat.idScope, idGen.getAndIncrement(), occDs, foiId, s1.plusSeconds(9),
                                buildOccupancyJson(s1, s1.plusSeconds(9), bgG * 1.04, bgN, false, false, bgN, 41, null),
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                        appendEvRow(app, cat.idScope, idGen.getAndIncrement(), occDs, foiId, s2.plusSeconds(8),
                                buildOccupancyJson(s2, s2.plusSeconds(8), bgG * 1.03, bgN, false, false, bgN, 42, null),
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                        appendEvRow(app, cat.idScope, idGen.getAndIncrement(), occDs, foiId, s3.plusSeconds(10),
                                buildOccupancyJson(s3, s3.plusSeconds(10), bgG * 1.06, bgN, false, false, bgN, 1, null),
                                accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    }
                }
            }

            // 4. Lane31: Declining vehicleOcr confidence / null-rate drift (0.95 baseline days 6..1 -> 0.56 on anchor day!)
            if (cat.laneStreams.containsKey(31) && (inTrailing7 || day.isHistoricalAnchor())) {
                Long ocrDs = cat.laneStreams.get(31).get("vehicleOcr");
                Long foiId = cat.laneFoiId.get(31);
                String cam0Uid = cat.laneCam0Uid.getOrDefault(31, "urn:osh:sensor:ffmpeg:lane:lane-31:0");
                if (ocrDs != null) {
                    int attempts = isAnchorDay ? 60 : 48;
                    for (int k = 0; k < attempts; k++) {
                        int h = Math.min(maxHour, 6 + (k % 16));
                        int min = (k * 7) % 58;
                        Instant ts = day.date().atTime(h, min, 12).toInstant(ZoneOffset.UTC);
                        long oid = idGen.getAndIncrement();
                        String occObsRef = SeederArchiveBridge.encodeObsId(cat.idScope, oid);
                        boolean nullRead = isAnchorDay && (k % 4 == 0);
                        String container = nullRead ? "" : TenYearTimeline.FREQUENT_CONTAINERS[k % TenYearTimeline.FREQUENT_CONTAINERS.length];
                        double conf = isAnchorDay
                                ? (nullRead ? 0.0 : round3(0.50 + rng.nextDouble() * 0.14))
                                : round3(0.92 + rng.nextDouble() * 0.06);
                        String ocrJson = String.format(Locale.ROOT,
                                "{\"value\":\"%s\",\"idType\":\"container\",\"cameraUid\":\"%s\",\"frameTime\":\"%s\"," +
                                "\"readCount\":%d,\"confidence\":%.4f,\"sampleTime\":\"%s\",\"checksumValid\":%s," +
                                "\"occupancyObsId\":\"%s\",\"normalizedValue\":\"%s\",\"evidenceImagePath\":\"\"}",
                                container, cam0Uid, ts.minusSeconds(2), nullRead ? 0 : (1 + (k % 3)),
                                conf, ts, !nullRead && !isAnchorDay, occObsRef, container);
                        appendEvRow(app, cat.idScope, oid, ocrDs, foiId, ts, ocrJson,
                                accByStream, eventLocators, seenStreams, !nullRead, minMaxCount, minMaxRes);
                    }
                }
            }

            // 5. Lanes 01-05: Simultaneous AC power-loss tamper onset within 4s (<=30s) on Day -3 at 03:00:00Z
            //    paired with 75-min early battery depletion on Lanes 01-02 and >=3600s tamper + 6h depletion on Lanes 03-05
            if (day.dayOffsetFromAnchor() == 3 || (day.isHistoricalAnchor() && day.date().getDayOfMonth() == 13)) {
                for (int lane = 1; lane <= 5; lane++) {
                    Map<String, Long> lm = cat.laneStreams.get(lane);
                    if (lm == null) continue;
                    Long tamperDs = lm.get("tamper");
                    if (tamperDs == null) continue;
                    Long foiId = cat.laneFoiId.get(lane);
                    Instant preClear = day.date().atTime(2, 50, 0).toInstant(ZoneOffset.UTC);
                    Instant onset = day.date().atTime(3, 0, 0).toInstant(ZoneOffset.UTC).plusMillis((lane - 1) * 900L);
                    // Lanes 01-02 remain tampered past 04:15Z comm loss until 04:30Z restore;
                    // Lanes 03-05 remain tampered 61 min (03:00Z -> 04:01Z -> tamperActiveSeconds = 3600 >= 3600!)
                    Instant clear = (lane <= 2)
                            ? day.date().atTime(4, 30, lane * 2).toInstant(ZoneOffset.UTC)
                            : day.date().atTime(4, 1, 5 + lane).toInstant(ZoneOffset.UTC);
                    appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, preClear,
                            "{\"samplingTime\":\"" + preClear + "\",\"tamperStatus\":false}",
                            accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, onset,
                            "{\"samplingTime\":\"" + onset + "\",\"tamperStatus\":true}",
                            accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                    appendEvRow(app, cat.idScope, idGen.getAndIncrement(), tamperDs, foiId, clear,
                            "{\"samplingTime\":\"" + clear + "\",\"tamperStatus\":false}",
                            accByStream, eventLocators, seenStreams, false, minMaxCount, minMaxRes);
                }
            }
        }

        if (minMaxCount[2] == 0L) {
            return null;
        }

        String pqEsc = pqPath.toString().replace("'", "''");
        st.execute("COPY (SELECT * FROM ev_rows ORDER BY datastream_id, phenomenon_time, result_time, id_value) TO '"
                + pqEsc + "' (FORMAT PARQUET, PARQUET_VERSION V2, COMPRESSION ZSTD, COMPRESSION_LEVEL 3, "
                + "ROW_GROUP_SIZE 8192, BLOOM_FILTER_FALSE_POSITIVE_RATIO 0.01)");
        applyWorldRead(pqPath);

        List<Long> streamIds = new ArrayList<>(seenStreams);
        byte[] scBytes = buildSchemasGz(cat, streamIds);
        Files.write(scPath, scBytes);
        applyWorldRead(scPath);
        String scSha = CatalogMetadata.sha256Hex(scBytes);

        long pqBytes = Files.size(pqPath);
        String pqSha = CatalogMetadata.sha256File(pqPath);
        Instant createdAt = day.windowEnd().plusSeconds(120);

        String pqRel = relDir.resolve(pqName).toString();
        String mfRel = relDir.resolve(mfName).toString();
        String scRel = relDir.resolve(scName).toString();

        byte[] mfBytes = buildManifestJson(
                cat.idScope, 2, genId, "RAW_EVENTS", day.windowStart(), day.windowEnd(),
                pqRel, pqSha, pqBytes, minMaxCount[2], minMaxCount[0], minMaxCount[1], streamIds,
                scRel, scSha, scBytes.length, true, createdAt);
        Files.write(mfPath, mfBytes);
        applyWorldRead(mfPath);
        String mfSha = CatalogMetadata.sha256Hex(mfBytes);

        Map<Long, ArchiveCatalog.StreamSummaryCounters> summaries = new LinkedHashMap<>();
        for (Map.Entry<Long, SeederArchiveBridge.StreamAccumulator> e : accByStream.entrySet()) {
            summaries.put(e.getKey(), e.getValue().finish());
        }

        return new GeneratedGen(
                jobId, genId, tag, "RAW_EVENTS", day.windowStart(), day.windowEnd(),
                pqRel, mfRel, scRel, pqSha, mfSha, scSha,
                pqBytes, mfBytes.length, scBytes.length,
                minMaxCount[2], minMaxCount[0], minMaxCount[1],
                minMaxRes[0] != null ? minMaxRes[0] : day.windowStart(),
                minMaxRes[1] != null ? minMaxRes[1] : day.windowEnd(),
                streamIds, summaries, eventLocators);
    }

    // =========================================================================
    // PostgreSQL Catalog Registration & Clean Revert
    // =========================================================================

    private static void registerGenerationsInPostgres(
            Connection c,
            EnricherCatalog cat,
            List<GeneratedGen> gens
    ) throws SQLException {
        if (gens.isEmpty()) return;
        c.setAutoCommit(false);
        try (Statement st = c.createStatement()) {
            st.execute("SET search_path TO oscar, public");

            Map<String, Integer> streamSetCache = new HashMap<>();
            Set<Long> touchedStreams = new TreeSet<>();

            try (PreparedStatement psJob = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_job " +
                         "(id, store_key, id_scope, profile, window_start, window_end, revision, state, attempt, error, created_at, updated_at) " +
                         "VALUES (?, ?, ?, ?, ?, ?, ?, 'SEALED', 1, NULL, ?, ?) ON CONFLICT (id) DO NOTHING");
                 PreparedStatement psGen = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_generation " +
                         "(id, job_id, store_key, id_scope, profile, window_start, window_end, state, object_path, manifest_path, " +
                         " sha256, row_count, min_id, max_id, parity_verified, activated_at, sealed_at, max_result_time, min_result_time, " +
                         " summary_backfill_flags, telemetry_stream_set_id, telemetry_summary_complete) " +
                         "VALUES (?, ?, ?, ?, ?, ?, ?, 'SEALED', ?, ?, ?, ?, ?, ?, true, ?, ?, ?, ?, 7, ?, ?) ON CONFLICT (id) DO NOTHING");
                 PreparedStatement psObj = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_object (generation_id, relative_path, kind, sha256, bytes, state) " +
                         "VALUES (?, ?, ?, ?, ?, 'ACTIVE') ON CONFLICT DO NOTHING");
                 PreparedStatement psIdb = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_id_block (generation_id, min_id, max_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING");
                 PreparedStatement psVer = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_verification " +
                         "(generation_id, verification_type, status, expected_rows, actual_rows, detail, verified_at) " +
                         "VALUES (?, 'HOT_COLD_PARITY', 'PASSED', ?, ?, ?, ?)");
                 PreparedStatement psSch = c.prepareStatement(
                         "INSERT INTO oscar.oscar_archive_schema (" +
                         "generation_id, datastream_id, schema_json, schema_sha256, summary_populated, summary_version, " +
                         "row_count, gamma_alarm_count, neutron_alarm_count, gamma_neutron_alarm_count, non_alarm_occupancy_count, " +
                         "gamma_true_count, neutron_true_count, any_alarm_count, unadjudicated_alarm_count, adjudicated_alarm_count, " +
                         "unadjudicated_gamma_alarm_count, unadjudicated_neutron_alarm_count, unadjudicated_gamma_neutron_alarm_count, " +
                         "adjudicated_gamma_alarm_count, adjudicated_neutron_alarm_count, adjudicated_gamma_neutron_alarm_count, " +
                         "gamma_high_fault_count, gamma_low_fault_count, neutron_fault_count, neutron_high_fault_count, " +
                         "extended_occupancy_fault_count, tamper_true_count, rs350_gamma_alarm_count, rs350_neutron_alarm_count, " +
                         "alarm_category_gamma_count, alarm_category_neutron_count, ocr_bloom, ocr_min_norm, ocr_max_norm, " +
                         "min_lat, max_lat, min_lon, max_lon) " +
                         "VALUES (?, ?, NULL, ?, true, 2, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
                         "ON CONFLICT (generation_id, datastream_id) DO NOTHING");
                 PreparedStatement psLoc = c.prepareStatement(
                         "INSERT INTO oscar.oscar_event_locator (store_key, id_scope, public_id, observation_id, generation_id, state, updated_at) " +
                         "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?) ON CONFLICT DO NOTHING")) {

                for (GeneratedGen g : gens) {
                    boolean isTel = "RAW_TELEMETRY".equals(g.profile());
                    Integer streamSetId = isTel ? ensureStreamSet(c, cat, g.streamIds(), streamSetCache) : null;
                    Timestamp ws = Timestamp.from(g.windowStart());
                    Timestamp we = Timestamp.from(g.windowEnd());
                    Timestamp nowTs = Timestamp.from(Instant.now());

                    psJob.setObject(1, g.jobId());
                    psJob.setString(2, cat.storeKey);
                    psJob.setInt(3, cat.idScope);
                    psJob.setString(4, g.profile());
                    psJob.setTimestamp(5, ws);
                    psJob.setTimestamp(6, we);
                    psJob.setInt(7, ENRICHMENT_REVISION);
                    psJob.setTimestamp(8, nowTs);
                    psJob.setTimestamp(9, nowTs);
                    psJob.executeUpdate();

                    psGen.setObject(1, g.genId());
                    psGen.setObject(2, g.jobId());
                    psGen.setString(3, cat.storeKey);
                    psGen.setInt(4, cat.idScope);
                    psGen.setString(5, g.profile());
                    psGen.setTimestamp(6, ws);
                    psGen.setTimestamp(7, we);
                    psGen.setString(8, g.pqRel());
                    psGen.setString(9, g.mfRel());
                    psGen.setString(10, g.pqSha());
                    psGen.setLong(11, g.rowCount());
                    psGen.setLong(12, g.minId());
                    psGen.setLong(13, g.maxId());
                    psGen.setTimestamp(14, nowTs);
                    psGen.setTimestamp(15, nowTs);
                    psGen.setTimestamp(16, Timestamp.from(g.maxResTime()));
                    psGen.setTimestamp(17, Timestamp.from(g.minResTime()));
                    if (streamSetId != null) psGen.setInt(18, streamSetId); else psGen.setNull(18, Types.INTEGER);
                    psGen.setBoolean(19, isTel);
                    psGen.executeUpdate();

                    insertArchiveObj(psObj, g.genId(), g.pqRel(), "OBSERVATIONS_PARQUET", g.pqSha(), g.pqBytes());
                    insertArchiveObj(psObj, g.genId(), g.mfRel(), "GENERATION_MANIFEST", g.mfSha(), g.mfBytes());
                    insertArchiveObj(psObj, g.genId(), g.scRel(), "DATASTREAM_SCHEMAS", g.scSha(), g.scBytes());

                    psIdb.setObject(1, g.genId());
                    psIdb.setLong(2, g.minId());
                    psIdb.setLong(3, g.maxId());
                    psIdb.executeUpdate();

                    psVer.setObject(1, g.genId());
                    psVer.setLong(2, g.rowCount());
                    psVer.setLong(3, g.rowCount());
                    psVer.setString(4, g.tag());
                    psVer.setTimestamp(5, nowTs);
                    psVer.executeUpdate();

                    for (Map.Entry<Long, ArchiveCatalog.StreamSummaryCounters> se : g.summariesByStream().entrySet()) {
                        long dsId = se.getKey();
                        ArchiveCatalog.StreamSummaryCounters sc = se.getValue();
                        StreamMeta sm = cat.byId.get(dsId);
                        String sha = sm != null ? sm.schemaSha256() : null;
                        OcrBloomFilter.Snapshot ocr = sc.ocrSnapshot();
                        SpatialEnvelopeExtractor.SpatialBounds b = sc.spatialBounds();
                        int idx = 1;
                        psSch.setObject(idx++, g.genId());
                        psSch.setLong(idx++, dsId);
                        psSch.setString(idx++, sha);
                        psSch.setLong(idx++, sc.rowCount());
                        psSch.setLong(idx++, sc.gammaAlarmCount());
                        psSch.setLong(idx++, sc.neutronAlarmCount());
                        psSch.setLong(idx++, sc.gammaNeutronAlarmCount());
                        psSch.setLong(idx++, sc.nonAlarmOccupancyCount());
                        psSch.setLong(idx++, sc.gammaTrueCount());
                        psSch.setLong(idx++, sc.neutronTrueCount());
                        psSch.setLong(idx++, sc.anyAlarmCount());
                        psSch.setLong(idx++, sc.unadjudicatedAlarmCount());
                        psSch.setLong(idx++, sc.adjudicatedAlarmCount());
                        psSch.setLong(idx++, sc.unadjudicatedGammaAlarmCount());
                        psSch.setLong(idx++, sc.unadjudicatedNeutronAlarmCount());
                        psSch.setLong(idx++, sc.unadjudicatedGammaNeutronAlarmCount());
                        psSch.setLong(idx++, sc.adjudicatedGammaAlarmCount());
                        psSch.setLong(idx++, sc.adjudicatedNeutronAlarmCount());
                        psSch.setLong(idx++, sc.adjudicatedGammaNeutronAlarmCount());
                        psSch.setLong(idx++, sc.gammaHighFaultCount());
                        psSch.setLong(idx++, sc.gammaLowFaultCount());
                        psSch.setLong(idx++, sc.neutronFaultCount());
                        psSch.setLong(idx++, sc.neutronHighFaultCount());
                        psSch.setLong(idx++, sc.extendedOccupancyFaultCount());
                        psSch.setLong(idx++, sc.tamperTrueCount());
                        psSch.setLong(idx++, sc.rs350GammaAlarmCount());
                        psSch.setLong(idx++, sc.rs350NeutronAlarmCount());
                        psSch.setLong(idx++, sc.alarmCategoryGammaCount());
                        psSch.setLong(idx++, sc.alarmCategoryNeutronCount());
                        if (ocr != null && ocr.hasValues()) {
                            psSch.setBytes(idx++, ocr.bloomBytes());
                            psSch.setString(idx++, ocr.minNorm());
                            psSch.setString(idx++, ocr.maxNorm());
                        } else {
                            psSch.setNull(idx++, Types.BINARY);
                            psSch.setNull(idx++, Types.VARCHAR);
                            psSch.setNull(idx++, Types.VARCHAR);
                        }
                        if (b != null) {
                            psSch.setDouble(idx++, b.minLat());
                            psSch.setDouble(idx++, b.maxLat());
                            psSch.setDouble(idx++, b.minLon());
                            psSch.setDouble(idx++, b.maxLon());
                        } else {
                            psSch.setNull(idx++, Types.DOUBLE);
                            psSch.setNull(idx++, Types.DOUBLE);
                            psSch.setNull(idx++, Types.DOUBLE);
                            psSch.setNull(idx++, Types.DOUBLE);
                        }
                        psSch.addBatch();
                    }
                    psSch.executeBatch();

                    for (Map.Entry<String, Long> le : g.eventLocators().entrySet()) {
                        psLoc.setString(1, cat.storeKey);
                        psLoc.setInt(2, cat.idScope);
                        psLoc.setString(3, le.getKey());
                        psLoc.setLong(4, le.getValue());
                        psLoc.setObject(5, g.genId());
                        psLoc.setTimestamp(6, nowTs);
                        psLoc.addBatch();
                    }
                    psLoc.executeBatch();
                    touchedStreams.addAll(g.streamIds());
                }
            }

            // Non-destructively extend oscar_archive_stream_catalog & obs_datastreams time bounds
            if (!touchedStreams.isEmpty()) {
                try (PreparedStatement psCat = c.prepareStatement(
                        "INSERT INTO oscar.oscar_archive_stream_catalog " +
                        "(store_key, id_scope, datastream_id, min_window_start, max_window_end, has_telemetry_profile) " +
                        "VALUES (?, ?, ?, ?, ?, ?) " +
                        "ON CONFLICT (store_key, id_scope, datastream_id) DO UPDATE SET " +
                        "  min_window_start = LEAST(oscar_archive_stream_catalog.min_window_start, EXCLUDED.min_window_start), " +
                        "  max_window_end = GREATEST(oscar_archive_stream_catalog.max_window_end, EXCLUDED.max_window_end), " +
                        "  has_telemetry_profile = oscar_archive_stream_catalog.has_telemetry_profile OR EXCLUDED.has_telemetry_profile")) {
                    Map<Long, Instant> minW = new HashMap<>();
                    Map<Long, Instant> maxW = new HashMap<>();
                    Set<Long> hasTel = new HashSet<>();
                    for (GeneratedGen g : gens) {
                        boolean isTel = "RAW_TELEMETRY".equals(g.profile());
                        for (Long dsId : g.streamIds()) {
                            minW.merge(dsId, g.windowStart(), (a, b) -> a.isBefore(b) ? a : b);
                            maxW.merge(dsId, g.windowEnd(), (a, b) -> a.isAfter(b) ? a : b);
                            if (isTel) hasTel.add(dsId);
                        }
                    }
                    for (Long dsId : touchedStreams) {
                        psCat.setString(1, cat.storeKey);
                        psCat.setInt(2, cat.idScope);
                        psCat.setLong(3, dsId);
                        psCat.setTimestamp(4, Timestamp.from(minW.get(dsId)));
                        psCat.setTimestamp(5, Timestamp.from(maxW.get(dsId)));
                        psCat.setBoolean(6, hasTel.contains(dsId));
                        psCat.addBatch();
                    }
                    psCat.executeBatch();
                }

                st.execute("UPDATE oscar.obs_datastreams d " +
                        "SET min_phenomenon_time = LEAST(COALESCE(d.min_phenomenon_time, sc.min_window_start AT TIME ZONE 'UTC'), sc.min_window_start AT TIME ZONE 'UTC'), " +
                        "    max_phenomenon_time = GREATEST(COALESCE(d.max_phenomenon_time, sc.max_window_end AT TIME ZONE 'UTC'), sc.max_window_end AT TIME ZONE 'UTC'), " +
                        "    min_result_time = LEAST(COALESCE(d.min_result_time, sc.min_window_start AT TIME ZONE 'UTC'), sc.min_window_start AT TIME ZONE 'UTC'), " +
                        "    max_result_time = GREATEST(COALESCE(d.max_result_time, sc.max_window_end AT TIME ZONE 'UTC'), sc.max_window_end AT TIME ZONE 'UTC') " +
                        "FROM oscar.oscar_archive_stream_catalog sc " +
                        "WHERE sc.datastream_id = d.id AND sc.store_key = '" + cat.storeKey.replace("'", "''") + "' AND sc.id_scope = " + cat.idScope);
            }

            c.commit();
            c.setAutoCommit(true);
            try {
                st.execute("ANALYZE oscar.oscar_archive_generation, oscar.oscar_archive_schema, oscar.oscar_archive_id_block");
            } catch (SQLException ignored) {
                // Non-owner runtime roles (e.g. 'oscar') cannot run ANALYZE directly; autovacuum handles stats.
            }
        } catch (SQLException e) {
            try { c.rollback(); } catch (SQLException ignored) {}
            throw e;
        }
    }

    public static void revertEnrichment(Options opts) throws Exception {
        List<UUID> genIds = new ArrayList<>();
        List<UUID> jobIds = new ArrayList<>();
        Set<String> relPaths = new LinkedHashSet<>();

        try (Connection c = DriverManager.getConnection(opts.pgUrl(), opts.pgUser(), opts.pgPass())) {
            c.setAutoCommit(false);
            try (Statement st = c.createStatement()) {
                st.execute("SET search_path TO oscar, public");
                try (PreparedStatement ps = c.prepareStatement(
                        "SELECT DISTINCT g.id, g.job_id, g.object_path, g.manifest_path " +
                        "FROM oscar.oscar_archive_generation g " +
                        "JOIN oscar.oscar_archive_verification v ON v.generation_id = g.id " +
                        "WHERE v.detail LIKE ?")) {
                    ps.setString(1, MARKER_PREFIX + "%");
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) {
                            genIds.add((UUID) rs.getObject(1));
                            jobIds.add((UUID) rs.getObject(2));
                            String op = rs.getString(3);
                            String mp = rs.getString(4);
                            if (op != null) relPaths.add(op);
                            if (mp != null) relPaths.add(mp);
                        }
                    }
                }

                if (!genIds.isEmpty()) {
                    Array genArr = c.createArrayOf("uuid", genIds.toArray(new UUID[0]));
                    Array jobArr = c.createArrayOf("uuid", jobIds.toArray(new UUID[0]));
                    try {
                        try (PreparedStatement ps = c.prepareStatement(
                                "SELECT relative_path FROM oscar.oscar_archive_object WHERE generation_id = ANY(?)")) {
                            ps.setArray(1, genArr);
                            try (ResultSet rs = ps.executeQuery()) {
                                while (rs.next()) {
                                    relPaths.add(rs.getString(1));
                                }
                            }
                        }
                        for (String sql : buildRevertSqlStatements()) {
                            try (PreparedStatement ps = c.prepareStatement(sql)) {
                                ps.setArray(1, sql.contains("oscar_archive_job") ? jobArr : genArr);
                                ps.executeUpdate();
                            }
                        }
                    } finally {
                        genArr.free();
                        jobArr.free();
                    }
                }
                c.commit();
            } catch (SQLException e) {
                try { c.rollback(); } catch (SQLException ignored) {}
                throw e;
            }
        }

        int filesDeleted = 0;
        for (String rel : relPaths) {
            Path p = opts.archiveRoot().resolve(rel).normalize();
            if (p.startsWith(opts.archiveRoot().toAbsolutePath().normalize()) && Files.deleteIfExists(p)) {
                filesDeleted++;
            }
        }

        int hostShardsReverted = revertHostHistoryShards(opts.stateRoot());
        System.out.printf(Locale.ROOT,
                "[Revert] Removed %d enrichment generations (%d jobs), %d archive files, %d host shards%n",
                genIds.size(), jobIds.size(), filesDeleted, hostShardsReverted);
    }

    /** Exact ordered PostgreSQL statements executed atomically by {@code --revert}. */
    public static List<String> buildRevertSqlStatements() {
        return List.of(
                "DELETE FROM oscar.oscar_event_locator WHERE generation_id = ANY(?)",
                "DELETE FROM oscar.oscar_archive_verification WHERE generation_id = ANY(?)",
                "DELETE FROM oscar.oscar_archive_generation WHERE id = ANY(?)",
                "DELETE FROM oscar.oscar_archive_job WHERE id = ANY(?)"
        );
    }

    // =========================================================================
    // Host-Only History Seeder (rollups/host/YYYY-MM.ndjson.gz ONLY!)
    // =========================================================================

    public static List<String> seedHostHistoryShards(
            Path stateRoot,
            LocalDate anchorDate,
            int trailingDays,
            boolean historicalAnchors,
            boolean overwriteExisting
    ) throws IOException {
        Path healthRoot = stateRoot.toAbsolutePath().normalize().resolve("subsystem-health");
        Path hostDir = healthRoot.resolve("rollups/host");
        Files.createDirectories(hostDir);

        Set<YearMonth> monthsToWrite = new LinkedHashSet<>();
        LocalDate startDate = anchorDate.minusDays(trailingDays - 1L);
        LocalDate d = startDate;
        while (!d.isAfter(anchorDate)) {
            monthsToWrite.add(YearMonth.from(d));
            d = d.plusDays(1);
        }
        if (historicalAnchors) {
            for (int y : new int[]{2024, 2025}) {
                YearMonth ym = YearMonth.of(y, 7);
                if (ym.atEndOfMonth().isBefore(startDate)) {
                    monthsToWrite.add(ym);
                }
            }
        }

        List<String> createdFiles = new ArrayList<>();
        Random rng = new Random(0x410B05L ^ anchorDate.toEpochDay());
        long anchorEndSec = anchorDate.atTime(23, 0).toInstant(ZoneOffset.UTC).getEpochSecond();
        long trailingStartSec = startDate.atStartOfDay().toInstant(ZoneOffset.UTC).getEpochSecond();

        for (YearMonth ym : monthsToWrite) {
            String fileName = ym + ".ndjson.gz";
            Path target = hostDir.resolve(fileName);
            if (Files.exists(target) && !overwriteExisting) {
                continue;
            }
            StringBuilder buf = new StringBuilder(1 << 15);
            LocalDate cur = ym.atDay(1);
            LocalDate end = ym.atEndOfMonth();
            while (!cur.isAfter(end)) {
                if (cur.isAfter(anchorDate)) break;
                if (ym.getYear() == anchorDate.getYear() || !cur.isBefore(startDate)) {
                    if (cur.isBefore(startDate) && !(cur.getMonthValue() == 7 && cur.getDayOfMonth() >= 10 && cur.getDayOfMonth() <= 16)) {
                        cur = cur.plusDays(1);
                        continue;
                    }
                } else if (cur.getDayOfMonth() < 10 || cur.getDayOfMonth() > 16) {
                    cur = cur.plusDays(1);
                    continue;
                }
                int dayOff = (int) ChronoUnit.DAYS.between(cur, anchorDate);
                int maxHr = (dayOff == 0) ? 22 : 23;
                for (int h = 0; h <= maxHr; h++) {
                    long epochSec = cur.atTime(h, 0).toInstant(ZoneOffset.UTC).getEpochSecond();
                    double frac = (epochSec <= trailingStartSec)
                            ? (cur.getYear() == 2024 ? 0.35 : 0.60)
                            : Math.max(0.0, Math.min(1.0, (double) (epochSec - trailingStartSec) / Math.max(1.0, anchorEndSec - trailingStartSec)));
                    appendHostRollupLine(buf, epochSec, frac, dayOff, h, rng);
                    buf.append('\n');
                }
                cur = cur.plusDays(1);
            }
            if (buf.length() > 0) {
                writeGzipAtomic0600(target, buf.toString());
                createdFiles.add(fileName);
            }
        }

        if (!createdFiles.isEmpty()) {
            JsonObject mf = new JsonObject();
            mf.addProperty("marker", MARKER_PREFIX + "host-history");
            mf.addProperty("anchorDate", anchorDate.toString());
            mf.addProperty("updatedAt", Instant.now().toString());
            JsonArray arr = new JsonArray();
            for (String f : createdFiles) arr.add(f);
            mf.add("hostShardFiles", arr);
            writeUtf8Atomic0600(healthRoot.resolve(HOST_MANIFEST_NAME), CatalogMetadata.PRETTY_GSON.toJson(mf));
            System.out.printf(Locale.ROOT, "[Enrich] Wrote %d host-only rollup shard(s) under %s%n",
                    createdFiles.size(), hostDir);
        }
        return createdFiles;
    }

    private static int revertHostHistoryShards(Path stateRoot) throws IOException {
        Path healthRoot = stateRoot.toAbsolutePath().normalize().resolve("subsystem-health");
        Path mfPath = healthRoot.resolve(HOST_MANIFEST_NAME);
        if (!Files.isRegularFile(mfPath)) return 0;
        int removed = 0;
        try {
            JsonObject mf = JsonParser.parseString(Files.readString(mfPath, StandardCharsets.UTF_8)).getAsJsonObject();
            JsonArray arr = mf.getAsJsonArray("hostShardFiles");
            Path hostDir = healthRoot.resolve("rollups/host");
            if (arr != null) {
                for (JsonElement el : arr) {
                    String fn = el.getAsString();
                    if (fn.matches("^[0-9]{4}-[0-9]{2}\\.ndjson\\.gz$")) {
                        if (Files.deleteIfExists(hostDir.resolve(fn))) removed++;
                    }
                }
            }
        } finally {
            Files.deleteIfExists(mfPath);
        }
        return removed;
    }

    private static void appendHostRollupLine(
            StringBuilder sb,
            long bucketHourEpochSec,
            double progressFrac,
            int dayOff,
            int hourUtc,
            Random rng
    ) {
        String iso = Instant.ofEpochSecond(bucketHourEpochSec).toString();
        double nvmeWear = round1(68.0 + 16.0 * progressFrac);        // 68% -> 84% (>= 80% triggers SMART wear!)
        double nvmeSpare = round1(Math.max(11.0, 26.0 - 14.0 * progressFrac)); // 26% -> 12% (<= 15%!)
        long nvmeMediaErr = (dayOff >= 0 && dayOff <= 6) ? 2L : 0L;
        int throttleDelta = (dayOff == 0 && hourUtc >= 14 && hourUtc <= 18) ? 1 : 0; // 5 throttle hours/24h (>= 3!)
        double diskPct = round1(71.0 + 10.5 * progressFrac);         // +0.23%/day -> ~15 days to 85% (<= 30d!)
        long diskTotal = 1_000_000_000_000L;
        long diskUsed = Math.round((diskPct / 100.0) * diskTotal);

        double upsRuntime = round1(54.0 - 20.0 * progressFrac);      // 54 -> 34 min (37% decay >= 30%!)
        boolean brownout = (dayOff >= 0 && dayOff <= 28 && dayOff % 4 == 1 && hourUtc == 15);
        boolean onBattery = brownout || (dayOff >= 0 && dayOff <= 5 && dayOff % 2 == 1 && hourUtc == 16);
        boolean replaceBatt = (dayOff >= 0 && dayOff <= 6);
        boolean netBurst = (dayOff == 2 && hourUtc == 14);

        sb.append(String.format(Locale.ROOT,
                "{\"bucketHourEpochSec\":%d,\"bucketHourUtc\":\"%s\",\"osFamily\":\"Ubuntu 24.04 LTS\",\"ssdModel\":\"Enterprise NVMe PM9A3\"," +
                "\"nvmeWearPctUsed\":%.1f,\"nvmeAvailableSparePct\":%.1f,\"nvmeMediaErrors\":%d,\"nvmeUnsafeShutdowns\":%d," +
                "\"nvmeTempCMax\":%.1f,\"nvmeProjectedEnduranceYrs\":%.2f,\"usbBackupWearPctUsed\":%.1f,\"hoursSinceVerifiedBackup\":%.1f,\"backupEnabled\":true," +
                "\"diskUsedPct\":%.1f,\"diskUsedBytes\":%d,\"diskTotalBytes\":%d," +
                "\"cpuTempCMax\":%.1f,\"cpuThermalThrottleDelta\":%d,\"cpuThermalThrottleCount\":%d," +
                "\"nicLinkSpeedMbps\":1000,\"nicRxTxErrorsDelta\":%d,\"nicRxDroppedDelta\":%d,\"nicCarrierChangesDelta\":%d," +
                "\"ntpMaxOffsetMs\":%.2f,\"ntpSynced\":true,\"tlsCertDaysRemaining\":180," +
                "\"upsStatus\":\"%s\",\"upsOnBatteryEvents\":%d,\"upsBrownoutCount\":%d,\"upsReplaceBattery\":%s," +
                "\"upsFullChargeRuntimeMin\":%.1f,\"upsInputVoltageMin\":%.1f," +
                "\"uffSmbErrorCount\":0,\"uffSmbLatencyP95Ms\":%.1f,\"tunnelDisconnectCount\":0," +
                "\"jvmHeapUsedPct\":%.1f,\"jvmGcPauseMs\":%d,\"activeThreads\":%d}",
                bucketHourEpochSec, iso,
                nvmeWear, nvmeSpare, nvmeMediaErr, (long) Math.floor(2 + 6 * progressFrac),
                round1(42.0 + 7.0 * progressFrac + (throttleDelta > 0 ? 11.0 : 0.0)),
                round2(Math.max(0.6, 4.5 * (1.0 - 0.80 * progressFrac))),
                round1(12.0 + 18.0 * progressFrac), round1((hourUtc % 24) + 0.5),
                diskPct, diskUsed, diskTotal,
                round1(52.0 + (throttleDelta > 0 ? 34.0 : 0.0) + rng.nextDouble() * 3.0),
                throttleDelta, throttleDelta * 2L,
                netBurst ? 18 : 0, netBurst ? 45 : 0, netBurst ? 1 : 0,
                round2(1.2 + rng.nextDouble() * 1.6),
                onBattery ? "ON_BATTERY" : "ONLINE", onBattery ? 1 : 0, brownout ? 1 : 0, replaceBatt,
                upsRuntime, brownout ? round1(98.5 + rng.nextDouble() * 3.0) : round1(119.4 + rng.nextDouble() * 1.2),
                round1(16.0 + rng.nextDouble() * 10.0),
                round1(36.0 + rng.nextDouble() * 12.0), 18L + rng.nextInt(15), 96 + rng.nextInt(14)));
    }

    // =========================================================================
    // Self-Contained DuckDB Parquet V2 + SHA-256 + DTC Invariant Self-Test
    // =========================================================================

    public static void runSelfTest(Path tempRoot) throws Exception {
        long t0 = System.currentTimeMillis();
        Path archiveRoot = tempRoot.resolve("archive");
        Path stateRoot = tempRoot.resolve("state");
        Files.createDirectories(archiveRoot);
        Files.createDirectories(stateRoot);

        LocalDate anchor = LocalDate.of(2026, 12, 1);
        EnricherCatalog cat = buildMockCatalog(50);
        // Simulate realistic 1 Hz existing density on anchor day (3,600 rows/lane-hr) to prove adaptive shift math!
        cat.existingGammaRowsPerLaneHourByDate.put(anchor, 3600L);
        List<DayTask> plan = buildDayPlan(anchor, 7, false);

        // 1. Verify deterministic UUID idempotency across calls
        UUID g1 = deterministicGenId("RAW_TELEMETRY", anchor, anchor);
        UUID g2 = deterministicGenId("RAW_TELEMETRY", anchor, anchor);
        if (!g1.equals(g2)) throw new AssertionError("deterministicGenId is not idempotent");
        if (!verificationTag("RAW_TELEMETRY", anchor, anchor).startsWith(MARKER_PREFIX)) {
            throw new AssertionError("verificationTag missing MARKER_PREFIX");
        }
        List<String> revertSql = buildRevertSqlStatements();
        if (revertSql.size() != 4 || !revertSql.get(2).contains("oscar_archive_generation")) {
            throw new AssertionError("Unexpected revert SQL plan: " + revertSql);
        }

        // 2. Generate real Parquet V2 ZSTD + manifest + schemas + host shards
        List<GeneratedGen> gens = generateAllParquetFiles(cat, plan, anchor, archiveRoot, 4);
        if (gens.size() < 10) throw new AssertionError("Expected >= 10 generated Parquet generations, got " + gens.size());
        List<String> hostShards = seedHostHistoryShards(stateRoot, anchor, 30, false, true);
        if (hostShards.isEmpty()) throw new AssertionError("Expected host history shards to be written");

        // 3. Verify EVERY Parquet V2 file with DuckDB + SHA-256 manifest parity
        long totalRows = 0;
        long totalBytes = 0;
        int telCount = 0;
        int evCount = 0;
        try (Connection duck = DriverManager.getConnection("jdbc:duckdb:");
             Statement st = duck.createStatement()) {
            for (GeneratedGen g : gens) {
                Path pq = archiveRoot.resolve(g.pqRel());
                Path mf = archiveRoot.resolve(g.mfRel());
                Path sc = archiveRoot.resolve(g.scRel());
                if (!Files.isRegularFile(pq) || !Files.isRegularFile(mf) || !Files.isRegularFile(sc)) {
                    throw new AssertionError("Missing triplet file for " + g.genId());
                }
                String actualSha = CatalogMetadata.sha256File(pq);
                if (!actualSha.equals(g.pqSha())) {
                    throw new AssertionError("Parquet SHA-256 mismatch for " + pq);
                }
                JsonObject mfJson = JsonParser.parseString(Files.readString(mf, StandardCharsets.UTF_8)).getAsJsonObject();
                if (!actualSha.equals(mfJson.get("sha256").getAsString())) {
                    throw new AssertionError("Manifest sha256 mismatch for " + mf);
                }
                if (mfJson.get("rowCount").getAsLong() != g.rowCount()) {
                    throw new AssertionError("Manifest rowCount mismatch for " + mf);
                }
                String pqEsc = pq.toString().replace("'", "''");
                try (ResultSet rs = st.executeQuery("SELECT count(*), min(id_value), max(id_value) FROM read_parquet('" + pqEsc + "')")) {
                    rs.next();
                    if (rs.getLong(1) != g.rowCount()) {
                        throw new AssertionError("DuckDB row count mismatch for " + pq);
                    }
                    if (rs.getLong(2) < cat.startObsId) {
                        throw new AssertionError("id_value below safe startObsId ceiling: " + rs.getLong(2));
                    }
                }
                try (ResultSet rs = st.executeQuery("DESCRIBE SELECT * FROM read_parquet('" + pqEsc + "', hive_partitioning=false)")) {
                    int cols = 0;
                    while (rs.next()) cols++;
                    int expectedCols = "RAW_EVENTS".equals(g.profile()) ? 20 : 11;
                    if (cols != expectedCols) {
                        throw new AssertionError("Expected " + expectedCols + " columns for " + g.profile() + ", got " + cols);
                    }
                }
                if ("RAW_TELEMETRY".equals(g.profile())) telCount++; else evCount++;
                totalRows += g.rowCount();
                totalBytes += g.pqBytes() + g.mfBytes() + g.scBytes();
            }

            // 4. Verify adaptive shift math (combined mean == exact target & Fano < 3.0)
            double[] rainShift = computeAdaptiveShift(120.0, 1.24, 3600L);
            int nAdd = (int) rainShift[0];
            double muAdd = rainShift[1];
            double combinedMean = (3600.0 * 120.0 + nAdd * muAdd) / (3600.0 + nAdd);
            double combinedVar = (3600.0 * Math.pow(120.0 - combinedMean, 2) + nAdd * Math.pow(muAdd - combinedMean, 2)) / (3600.0 + nAdd);
            double combinedFano = combinedVar / combinedMean;
            if (Math.abs(combinedMean - 120.0 * 1.24) > 0.01) {
                throw new AssertionError("Adaptive rainfall mean mismatch: " + combinedMean);
            }
            if (combinedFano >= 3.0) {
                throw new AssertionError("Adaptive rainfall Fano too high: " + combinedFano);
            }

            // 5. Verify key study-lane signals exist in generated Parquet files via DuckDB SQL
            String allTelGlob = archiveRoot.resolve("datasets/observations/date=*/profile=RAW_TELEMETRY/*.parquet").toString().replace("'", "''");
            String allEvGlob = archiveRoot.resolve("datasets/observations/date=*/profile=RAW_EVENTS/*.parquet").toString().replace("'", "''");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%Fault - Gamma High%'", 20, "Lane12 GH bursts");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%Fault - Neutron High%'", 5, "Lane24 neutron corona faults");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%\"detectorsOnLine\":\"1101\"%'", 1, "Lane19 SG2 mask drop");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%\"speedKPH\":142.5%'", 10, "Lane19 >100 kph speed artifacts");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%\"isConnected\":false%'", 20, "Lanes 01-05 + Lane31 disconnects");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allTelGlob + "') WHERE result_json LIKE '%\"estimatedFullRuntimeMin\":%'", 50, "Mobile battery/stabilization drift");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allEvGlob + "') WHERE result_json LIKE '%\"tamperStatus\":true%'", 20, "Lane19 + Lanes 01-05 + Lane07 tampers");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allEvGlob + "') WHERE result_json LIKE '%\"gammaAlarm\":true%'", 10, "Lane12 sub-threshold gamma alarms");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allEvGlob + "') WHERE result_json LIKE '%\"occupancyCount\":1,%'", 2, "Lane19 GX counter reset");
            assertDuckCountAtLeast(st, "SELECT count(*) FROM read_parquet('" + allEvGlob + "') WHERE result_json LIKE '%\"idType\":\"container\"%'", 100, "Lane31 OCR drift stream");
        }

        // 6. Verify host shard revert removes ONLY created shards
        int revertedHost = revertHostHistoryShards(stateRoot);
        if (revertedHost != hostShards.size()) {
            throw new AssertionError("Expected host revert count " + hostShards.size() + ", got " + revertedHost);
        }

        System.out.printf(Locale.ROOT,
                "[SelfTest] PASS: %d RAW_TELEMETRY + %d RAW_EVENTS Parquet V2 gens, %,d rows, %.2f MiB, SHA-256 + DuckDB + revert verified in %.1fs%n",
                telCount, evCount, totalRows, totalBytes / (1024.0 * 1024.0), (System.currentTimeMillis() - t0) / 1000.0);
    }

    private static void assertDuckCountAtLeast(Statement st, String sql, long minExpected, String label) throws SQLException {
        try (ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            long actual = rs.getLong(1);
            if (actual < minExpected) {
                throw new AssertionError("Self-test failed for " + label + ": expected >= " + minExpected + ", got " + actual);
            }
        }
    }

    private static EnricherCatalog buildMockCatalog(int lanes) {
        EnricherCatalog cat = new EnricherCatalog();
        cat.storeKey = "obs";
        cat.idScope = 4;
        cat.startObsId = 35_000_000_000L;
        long dsId = 100L;
        String[] outs = {"gammaCounts", "gammaThreshold", "neutronCounts", "tamper", "speed",
                "connectionStatus", "occupancy", "vehicleOcr", "setupGamma"};
        for (int lane = 1; lane <= lanes; lane++) {
            String laneUid = CatalogMetadata.laneUid(lane);
            cat.laneFoiId.put(lane, 10_000L + lane);
            Map<String, Long> lm = new HashMap<>();
            for (String out : outs) {
                long id = dsId++;
                String json = "{\"outputName\":\"" + out + "\",\"system@id\":{\"uniqueID\":\"" + laneUid + "\"}}";
                cat.byId.put(id, new StreamMeta(id, out, laneUid, lane, json, CatalogMetadata.sha256Hex(json)));
                lm.put(out, id);
            }
            cat.laneStreams.put(lane, lm);
            long camId = dsId++;
            String camUid = String.format(Locale.ROOT, "urn:osh:sensor:ffmpeg:lane:lane-%02d:0", lane);
            String camJson = "{\"outputName\":\"connectionStatus\",\"system@id\":{\"uniqueID\":\"" + camUid + "\"}}";
            cat.byId.put(camId, new StreamMeta(camId, "connectionStatus", camUid, lane, camJson, CatalogMetadata.sha256Hex(camJson)));
            cat.laneCameraConnStream.put(lane, camId);
            cat.laneCam0Uid.put(lane, camUid);
        }
        long rsId = dsId++;
        String rsJson = "{\"outputName\":\"status\",\"system@id\":{\"uniqueID\":\"urn:osh:mobile:rs350-01\"}}";
        cat.byId.put(rsId, new StreamMeta(rsId, "status", "urn:osh:mobile:rs350-01", -1, rsJson, CatalogMetadata.sha256Hex(rsJson)));
        cat.mobileDevices.add(new MobileDeviceStreams("rs350", "urn:osh:mobile:rs350-01", "RS-350", rsId, null, null, null));

        long d5Id = dsId++;
        String d5Json = "{\"outputName\":\"KromekSerialStatusReport\",\"system@id\":{\"uniqueID\":\"urn:osh:mobile:kromek-d5-02\"}}";
        cat.byId.put(d5Id, new StreamMeta(d5Id, "KromekSerialStatusReport", "urn:osh:mobile:kromek-d5-02", -1, d5Json, CatalogMetadata.sha256Hex(d5Json)));
        cat.mobileDevices.add(new MobileDeviceStreams("kromek-d5", "urn:osh:mobile:kromek-d5-02", "Kromek D5", d5Id, null, null, null));
        return cat;
    }

    // =========================================================================
    // Row Appenders, JSON Builders & Helpers
    // =========================================================================

    private static void appendTelRow(
            DuckDBAppender app,
            int idScope,
            long id,
            long dsId,
            Long foiId,
            Instant ts,
            String json,
            TreeSet<Long> seenStreams,
            long[] minMaxCount,
            Instant[] minMaxRes,
            Map<Long, SeederArchiveBridge.StreamAccumulator> sparseAcc,
            boolean trackSparse
    ) throws Exception {
        seenStreams.add(dsId);
        LocalDateTime ldt = LocalDateTime.ofInstant(ts, ZoneOffset.UTC);
        app.beginRow();
        app.append(idScope);
        app.append(id);
        app.append(idScope);
        app.append(dsId);
        if (foiId != null) {
            app.append(idScope);
            app.append(foiId.longValue());
        } else {
            app.appendNull();
            app.appendNull();
        }
        app.append(ldt);
        app.append(ldt);
        app.append(json);
        app.append(2);
        app.append("RAW_TELEMETRY");
        app.endRow();

        if (trackSparse && sparseAcc != null) {
            sparseAcc.computeIfAbsent(dsId, k -> new SeederArchiveBridge.StreamAccumulator())
                    .observe(id, json, null, false);
        }
        minMaxCount[0] = Math.min(minMaxCount[0], id);
        minMaxCount[1] = Math.max(minMaxCount[1], id);
        minMaxCount[2]++;
        if (minMaxRes[0] == null || ts.isBefore(minMaxRes[0])) minMaxRes[0] = ts;
        if (minMaxRes[1] == null || ts.isAfter(minMaxRes[1])) minMaxRes[1] = ts;
    }

    private static void appendEvRow(
            DuckDBAppender app,
            int idScope,
            long obsId,
            long dsId,
            Long foiId,
            Instant ts,
            String resultJson,
            Map<Long, SeederArchiveBridge.StreamAccumulator> accByStream,
            Map<String, Long> eventLocators,
            TreeSet<Long> seenStreams,
            boolean trackOcr,
            long[] minMaxCount,
            Instant[] minMaxRes
    ) throws Exception {
        seenStreams.add(dsId);
        accByStream.computeIfAbsent(dsId, k -> new SeederArchiveBridge.StreamAccumulator())
                .observe(obsId, resultJson, eventLocators, trackOcr);
        LocalDateTime ldt = LocalDateTime.ofInstant(ts, ZoneOffset.UTC);

        app.beginRow();
        app.append(idScope);
        app.append(obsId);
        app.append(idScope);
        app.append(dsId);
        if (foiId != null) {
            app.append(idScope);
            app.append(foiId.longValue());
        } else {
            app.appendNull();
            app.appendNull();
        }
        app.append(ldt);
        app.append(ldt);
        app.append(resultJson);
        app.append(2);
        app.append("RAW_EVENTS");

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
        app.endRow();

        minMaxCount[0] = Math.min(minMaxCount[0], obsId);
        minMaxCount[1] = Math.max(minMaxCount[1], obsId);
        minMaxCount[2]++;
        if (minMaxRes[0] == null || ts.isBefore(minMaxRes[0])) minMaxRes[0] = ts;
        if (minMaxRes[1] == null || ts.isAfter(minMaxRes[1])) minMaxRes[1] = ts;
    }

    public static String buildGammaJson(Instant ts, String state, int gross, int g1, int g2, int g3, int g4) {
        return "{\"samplingTime\":\"" + ts + "\",\"alarmState\":\"" + state
                + "\",\"gammaGrossCount\":" + gross
                + ",\"gammaCount1\":" + g1 + ",\"gammaCount2\":" + g2
                + ",\"gammaCount3\":" + g3 + ",\"gammaCount4\":" + g4
                + ",\"gammaCountPerInterval1\":" + g1 + ",\"gammaCountPerInterval2\":" + g2
                + ",\"gammaCountPerInterval3\":" + g3 + ",\"gammaCountPerInterval4\":" + g4 + "}";
    }

    public static String buildNeutronJson(Instant ts, String state, int gross, int n1, int n2, int n3, int n4) {
        return "{\"samplingTime\":\"" + ts + "\",\"alarmState\":\"" + state
                + "\",\"neutronGrossCount\":" + gross
                + ",\"neutronCount1\":" + n1 + ",\"neutronCount2\":" + n2
                + ",\"neutronCount3\":" + n3 + ",\"neutronCount4\":" + n4 + "}";
    }

    public static String buildSetupGammaJson(
            Instant ts, int highBg, int lowBg, int holdin, double nSigma, String detectorsOnLine) {
        return String.format(Locale.ROOT,
                "{\"samplingTime\":\"%s\",\"highBackgroundFault\":%d,\"lowBackgroundFault\":%d," +
                "\"intervals\":5,\"occupancyHoldin\":%d,\"nSigma\":%.2f,\"detectorsOnLine\":\"%s\"," +
                "\"masterLowerLevelDiscriminator\":0.05,\"masterUpperLevelDiscriminator\":3.00," +
                "\"relayOutput\":1,\"algorithm\":\"SUM\",\"softwareVersion\":\"A\"," +
                "\"slaveLevelLowerDiscriminator\":0.05,\"slaveLevelUpperDiscriminator\":3.00," +
                "\"backgroundTime\":60,\"backgroundSigma\":5.00,\"firmwareVersion\":\"4.0\"}",
                ts, highBg, lowBg, holdin, nSigma, detectorsOnLine);
    }

    public static String buildOccupancyJson(
            Instant start, Instant end, double maxG, double maxN, boolean gAlarm, boolean nAlarm,
            double neutronBg, int occCount, String eventUuid) {
        StringBuilder sb = new StringBuilder(320);
        sb.append("{\"endTime\":\"").append(end)
                .append("\",\"maxGamma\":").append(round1(maxG))
                .append(",\"maxGammaCount\":").append(round1(maxG))
                .append(",\"startTime\":\"").append(start)
                .append("\",\"gammaAlarm\":").append(gAlarm)
                .append(",\"maxNeutron\":").append(round1(maxN))
                .append(",\"maxNeutronCount\":").append(round1(maxN))
                .append(",\"videoPaths\":[],\"webIdObsIds\":[],\"neutronAlarm\":").append(nAlarm)
                .append(",\"samplingTime\":\"").append(end)
                .append("\",\"adjudicatedIds\":[],\"occupancyCount\":").append(occCount)
                .append(",\"videoPathCount\":0,\"webIdObsIdsCount\":0,\"neutronBackground\":").append(round3(neutronBg))
                .append(",\"adjudicatedIdsCount\":0");
        if (eventUuid != null) {
            sb.append(",\"eventId\":\"").append(eventUuid).append('"');
        }
        sb.append('}');
        return sb.toString();
    }

    private static int ensureStreamSet(
            Connection c,
            EnricherCatalog cat,
            List<Long> streamIds,
            Map<String, Integer> cache
    ) throws SQLException {
        List<Long> sorted = new ArrayList<>(streamIds);
        Collections.sort(sorted);
        String[] shas = new String[sorted.size()];
        StringBuilder canonical = new StringBuilder(sorted.size() * 76);
        for (int i = 0; i < sorted.size(); i++) {
            long id = sorted.get(i);
            StreamMeta sm = cat.byId.get(id);
            String sha = sm != null ? sm.schemaSha256() : "";
            shas[i] = sha;
            canonical.append(id).append(':').append(sha).append('\n');
        }
        String setHash = CatalogMetadata.sha256Hex(canonical.toString());
        Integer cached = cache.get(setHash);
        if (cached != null) return cached;

        try (PreparedStatement ps = c.prepareStatement(
                "INSERT INTO oscar.oscar_archive_stream_set(stream_set_sha256, datastream_ids, schema_sha256s) " +
                "VALUES (?, ?::bigint[], ?::text[]) " +
                "ON CONFLICT (stream_set_sha256) DO UPDATE SET stream_set_sha256 = EXCLUDED.stream_set_sha256 " +
                "RETURNING id")) {
            ps.setString(1, setHash);
            Array idArr = c.createArrayOf("bigint", sorted.toArray(new Long[0]));
            Array shaArr = c.createArrayOf("text", shas);
            try {
                ps.setArray(2, idArr);
                ps.setArray(3, shaArr);
                try (ResultSet rs = ps.executeQuery()) {
                    rs.next();
                    int id = rs.getInt(1);
                    cache.put(setHash, id);
                    return id;
                }
            } finally {
                idArr.free();
                shaArr.free();
            }
        }
    }

    private static void insertArchiveObj(
            PreparedStatement psObj, UUID genId, String relPath, String kind, String sha, long bytes) throws SQLException {
        psObj.setObject(1, genId);
        psObj.setString(2, relPath);
        psObj.setString(3, kind);
        psObj.setString(4, sha);
        psObj.setLong(5, bytes);
        psObj.executeUpdate();
    }

    private static byte[] buildSchemasGz(EnricherCatalog cat, List<Long> dsIds) throws IOException {
        List<Long> sorted = new ArrayList<>(dsIds);
        Collections.sort(sorted);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("format", "oscar-datastream-schema-snapshot");
        root.put("version", 1);
        List<Map<String, Object>> schemas = new ArrayList<>(sorted.size());
        for (long id : sorted) {
            StreamMeta sm = cat.byId.get(id);
            if (sm == null) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("dataStreamId", id);
            item.put("json", sm.rawJson());
            schemas.add(item);
        }
        root.put("schemas", schemas);
        byte[] jsonBytes = CatalogMetadata.PRETTY_GSON.toJson(root).getBytes(StandardCharsets.UTF_8);
        var baos = new java.io.ByteArrayOutputStream(Math.max(1024, jsonBytes.length / 4));
        try (GZIPOutputStream gz = new GZIPOutputStream(baos)) {
            gz.write(jsonBytes);
        }
        return baos.toByteArray();
    }

    private static byte[] buildManifestJson(
            int idScope, int archiveVersion, UUID generationId, String profile,
            Instant windowStart, Instant windowEnd, String parquetRelPath, String parquetSha256,
            long parquetBytes, long rowCount, long minId, long maxId, List<Long> datastreamIds,
            String schemasRelPath, String schemasSha256, long schemasBytes, boolean isEventProfile, Instant createdAt) {
        List<Long> sortedIds = new ArrayList<>(datastreamIds);
        Collections.sort(sortedIds);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("format", "oscar-observation-archive");
        root.put("version", archiveVersion);
        root.put("generationId", generationId.toString());
        root.put("profile", profile);
        root.put("windowStart", windowStart.toString());
        root.put("windowEnd", windowEnd.toString());
        root.put("object", parquetRelPath);
        root.put("sha256", parquetSha256);
        root.put("bytes", parquetBytes);
        root.put("rowCount", rowCount);
        root.put("minimumId", minId);
        root.put("maximumId", maxId);
        root.put("idScope", idScope);
        root.put("datastreamSchemaIds", sortedIds);
        Map<String, Object> dsSchemas = new LinkedHashMap<>();
        dsSchemas.put("compression", "gzip");
        dsSchemas.put("object", schemasRelPath);
        dsSchemas.put("sha256", schemasSha256);
        dsSchemas.put("bytes", schemasBytes);
        root.put("datastreamSchemas", dsSchemas);
        List<String> cols = new ArrayList<>(List.of(
                "id_scope:INTEGER", "id_value:BIGINT", "datastream_scope:INTEGER", "datastream_id:BIGINT",
                "foi_scope:INTEGER?", "foi_id:BIGINT?", "phenomenon_time:TIMESTAMP", "result_time:TIMESTAMP",
                "result_json:VARCHAR", "archive_version:INTEGER", "profile:VARCHAR"));
        if (isEventProfile && archiveVersion >= 2) {
            cols.addAll(List.of(
                    "ocr_norm:VARCHAR?", "occ_obs_id:VARCHAR?", "event_id:VARCHAR?", "adj_code:INTEGER?",
                    "adj_count:INTEGER?", "gamma_alarm:BOOLEAN?", "neutron_alarm:BOOLEAN?",
                    "max_gamma:DOUBLE?", "max_neutron:DOUBLE?"));
        }
        root.put("columns", cols);
        root.put("sort", List.of("datastream_id", "phenomenon_time", "result_time", "id_value"));
        root.put("compression", "zstd");
        root.put("createdAt", createdAt.toString());
        return CatalogMetadata.PRETTY_GSON.toJson(root).getBytes(StandardCharsets.UTF_8);
    }

    private static void writeGzipAtomic0600(Path target, String ndjson) throws IOException {
        Path tmp = target.resolveSibling(target.getFileName() + ".partial-" + System.nanoTime());
        try {
            try (GZIPOutputStream gz = new GZIPOutputStream(new BufferedOutputStream(Files.newOutputStream(tmp)));
                 OutputStreamWriter w = new OutputStreamWriter(gz, StandardCharsets.UTF_8)) {
                w.write(ndjson);
            }
            applyOwnerRw(tmp);
            moveAtomic(tmp, target);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    private static void writeUtf8Atomic0600(Path target, String content) throws IOException {
        Path tmp = target.resolveSibling(target.getFileName() + ".partial-" + System.nanoTime());
        try {
            Files.writeString(tmp, content, StandardCharsets.UTF_8);
            applyOwnerRw(tmp);
            moveAtomic(tmp, target);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    private static void applyOwnerRw(Path p) {
        try { Files.setPosixFilePermissions(p, OWNER_RW); } catch (UnsupportedOperationException | IOException ignored) {}
    }

    private static void applyWorldRead(Path p) {
        try { Files.setPosixFilePermissions(p, WORLD_READ); } catch (UnsupportedOperationException | IOException ignored) {}
    }

    private static void moveAtomic(Path src, Path dst) throws IOException {
        try {
            Files.move(src, dst, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(src, dst, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String jsonStr(JsonObject obj, String key) {
        JsonElement el = obj.get(key);
        return (el != null && el.isJsonPrimitive()) ? el.getAsString() : "";
    }

    private static double round1(double v) { return Math.round(v * 10.0) / 10.0; }
    private static double round2(double v) { return Math.round(v * 100.0) / 100.0; }
    private static double round3(double v) { return Math.round(v * 1000.0) / 1000.0; }
}
