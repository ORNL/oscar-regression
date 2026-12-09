package org.ornl.oscar.seeder;

import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * CLI entry point for generating a representative 10-year, 50-lane OSCAR v4.0.3+
 * operational dataset across PostgreSQL 19, Parquet V2, retained media, dailyfile
 * CSV journals, secondary buckets, and synchronized Cargo UFF schedules.
 */
public final class OscarTenYearSeeder {

    public static void main(String[] args) throws Exception {
        Map<String, String> opts = parseArgs(args);
        String stage = opts.getOrDefault("stage", "all");
        int threads = Integer.parseInt(opts.getOrDefault("threads", "24"));
        int totalDays = Integer.parseInt(opts.getOrDefault("days", String.valueOf(TenYearTimeline.TOTAL_DAYS)));
        int ddlChurn = Integer.parseInt(opts.getOrDefault("ddl-churn", "2000"));
        boolean full1Hz = Boolean.parseBoolean(opts.getOrDefault("full-1hz", "false"));
        long seed = Long.parseLong(opts.getOrDefault("seed", "20261201"));
        StorageLayout storageLayout = StorageLayout.parse(opts.getOrDefault("storage-layout", "v4.4"));
        int seedMediaQueueCount = parseMediaQueueCount(opts.getOrDefault("seed-media-queues", "0"));

        Path seedDir = Path.of(opts.getOrDefault("seed-dir", "./oscar-10yr-seed"));
        Path archiveRoot = Path.of(opts.getOrDefault("archive-root", "/mnt/oscar-10yr/@archive"));
        Path stateRoot = Path.of(opts.getOrDefault("state-root", "/mnt/oscar-10yr/@oscar_state"));
        Path tsvDir = Path.of(opts.getOrDefault("tsv-dir", "/mnt/oscar-10yr/@work/tsv"));
        String pgUrl = opts.getOrDefault("pg-url", "jdbc:postgresql://127.0.0.1:15432/gis");
        String pgUser = opts.getOrDefault("pg-user", "oscar_bootstrap");
        String pgPass = opts.getOrDefault("pg-pass", System.getenv().getOrDefault("PGPASSWORD", ""));
        if (!"subsystem-health".equals(stage) && pgPass.isEmpty()) {
            throw new IllegalArgumentException("PostgreSQL password required via --pg-pass=... or PGPASSWORD env var");
        }

        long t0 = System.currentTimeMillis();
        System.out.printf(Locale.ROOT,
                "=== OSCAR 10-Year 50-Lane Operational Seeder ===%n" +
                "stage=%s | days=%d | threads=%d | full1Hz=%s | ddlChurn=%d | layout=%s | seedMediaQueues=%d%n" +
                "archive=%s | state=%s | tsv=%s%n",
                stage, totalDays, threads, full1Hz, ddlChurn, storageLayout.cliName(), seedMediaQueueCount,
                archiveRoot, stateRoot, tsvDir);

        if ("subsystem-health".equals(stage)) {
            SubsystemHealthGenerator.generateAll(
                    stateRoot, TenYearTimeline.END_DATE_EXCLUSIVE, totalDays, TenYearTimeline.MAX_LANES, seed);
            System.out.printf(Locale.ROOT, "=== Seeder stage '%s' finished in %.1fs ===%n",
                    stage, (System.currentTimeMillis() - t0) / 1000.0);
            return;
        }
        if ("enrich-health".equals(stage)) {
            HealthSignalEnricher.main(args);
            return;
        }

        TenYearTimeline timeline = new TenYearTimeline(seed);
        CatalogMetadata meta = CatalogMetadata.load(pgUrl, pgUser, pgPass);
        System.out.printf(Locale.ROOT,
                "Loaded PG metadata: %d datastreams, %d lanes, %d FOIs, %d adj cmdstreams, %d stream-set revisions%n",
                meta.byId.size(), meta.laneStreams.size(), meta.laneFoiId.size(),
                meta.laneAdjCmdStream.size(), meta.telemetryStreamSetIdByRevision.size());

        if ("all".equals(stage) || "events".equals(stage)) {
            EventAndBucketsGenerator.generateAll(
                    timeline, meta, seedDir, archiveRoot, stateRoot, tsvDir, threads,
                    storageLayout, seedMediaQueueCount);
        }
        if ("all".equals(stage) || "telemetry".equals(stage)) {
            TelemetryGenerator.generateAll(timeline, meta, archiveRoot, tsvDir, threads, totalDays, full1Hz);
        }
        if ("all".equals(stage) || "dailyfiles".equals(stage)) {
            DailyFileGenerator.generateAll(
                    timeline, stateRoot.resolve("files/dailyfiles"), threads, totalDays, storageLayout);
        }
        boolean syntheticHealthRollups = Boolean.parseBoolean(opts.getOrDefault("synthetic-health-rollups", "false"));
        if ("all".equals(stage) && syntheticHealthRollups) {
            // Opt-in only: default fresh --stage all builds emit pure raw Parquet/PG (with native channel-level
            // physics in TenYearTimeline/TelemetryGenerator/EventAndBucketsGenerator) so v4.1.0's real
            // SubsystemHealthBackfillWorker exercises authentic archive backfill instead of reading pre-baked rollups.
            SubsystemHealthGenerator.generateAll(
                    stateRoot, TenYearTimeline.END_DATE_EXCLUSIVE, totalDays, TenYearTimeline.MAX_LANES, seed);
        }
        if ("all".equals(stage) || "pgload".equals(stage)) {
            PostgresLoaderAndChurn.loadAndFinalize(pgUrl, pgUser, pgPass, tsvDir, ddlChurn);
        } else if ("pgfinalize".equals(stage)) {
            PostgresLoaderAndChurn.finalizeAndChurn(pgUrl, pgUser, pgPass, ddlChurn);
        }

        System.out.printf(Locale.ROOT, "=== Seeder stage '%s' finished in %.1fs ===%n",
                stage, (System.currentTimeMillis() - t0) / 1000.0);
    }

    private static Map<String, String> parseArgs(String[] args) {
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
        return m;
    }

    static int parseMediaQueueCount(String raw) {
        if (raw == null || raw.isBlank() || "false".equalsIgnoreCase(raw.trim())) {
            return 0;
        }
        if ("true".equalsIgnoreCase(raw.trim())) {
            return 256;
        }
        int parsed = Integer.parseInt(raw.trim());
        if (parsed < 0) {
            throw new IllegalArgumentException("--seed-media-queues must be non-negative: " + parsed);
        }
        return parsed;
    }
}
