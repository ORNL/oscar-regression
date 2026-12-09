package org.ornl.oscar.seeder;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;

/**
 * Self-contained unit test suite verifying OSCAR v4.4.0 (Gelato) sharded storage geometry,
 * nlink=1 Files.copy / reflink preservation, sharded media queues (00..ff), YYYY/MM/ bucket
 * sharding (dailyfiles, adjudication, reports), legacy v1/flat compatibility, and
 * constant-size PostgreSQL 19 BRIN DDL in {@code tools/ten-year-seeder}.
 */
public final class TenYearSeederLayoutTest {

    private static int passed = 0;

    public static void main(String[] args) throws Exception {
        testStorageLayoutParsing();
        testRetainedMediaV2ShardingInodeReductionAndNlinkOne();
        testShardedMediaQueues00ToFf();
        testDailyFilesShardedAndLegacy();
        testHistoricalReportsShardedAndNlinkOne();
        testAdjudicationBucketShardedAndLegacy();
        testCommandStatusBrinDdl();
        testMediaQueueCountParsing();
        System.out.printf(Locale.ROOT, "PASS: TenYearSeederLayoutTest (%d tests passed)%n", passed);
    }

    private static void testStorageLayoutParsing() {
        assertEquals(StorageLayout.SHARDED_V44, StorageLayout.parse(null), "null defaults to SHARDED_V44");
        assertEquals(StorageLayout.SHARDED_V44, StorageLayout.parse("v4.4"), "v4.4 parses to SHARDED_V44");
        assertEquals(StorageLayout.SHARDED_V44, StorageLayout.parse("4.4.0"), "4.4.0 parses to SHARDED_V44");
        assertEquals(StorageLayout.SHARDED_V44, StorageLayout.parse("v2"), "v2 parses to SHARDED_V44");
        assertEquals(StorageLayout.SHARDED_V44, StorageLayout.parse("sharded"), "sharded parses to SHARDED_V44");
        assertEquals(StorageLayout.LEGACY_V1, StorageLayout.parse("legacy"), "legacy parses to LEGACY_V1");
        assertEquals(StorageLayout.LEGACY_V1, StorageLayout.parse("v1"), "v1 parses to LEGACY_V1");
        assertEquals(StorageLayout.LEGACY_V1, StorageLayout.parse("flat"), "flat parses to LEGACY_V1");

        boolean threw = false;
        try {
            StorageLayout.parse("bogus-layout");
        } catch (IllegalArgumentException expected) {
            threw = true;
        }
        assertTrue(threw, "invalid --storage-layout must throw IllegalArgumentException");
        passed++;
    }

    private static void testRetainedMediaV2ShardingInodeReductionAndNlinkOne() throws Exception {
        Path tmp = Files.createTempDirectory("oscar-seeder-media-v2-");
        try {
            Path sampleDir = tmp.resolve("sample");
            Files.createDirectories(sampleDir);
            Path[] frames = new Path[5];
            String[] shas = new String[5];
            long[] bytes = new long[5];
            for (int i = 0; i < 5; i++) {
                byte[] payload = ("fake-jpeg-frame-" + (i + 1)).getBytes(StandardCharsets.UTF_8);
                Path f = sampleDir.resolve(String.format(Locale.ROOT, "frame-%02d.jpg", i + 1));
                Files.write(f, payload);
                frames[i] = f;
                shas[i] = CatalogMetadata.sha256Hex(payload);
                bytes[i] = payload.length;
            }
            EventAndBucketsGenerator.MediaSample sample = new EventAndBucketsGenerator.MediaSample(frames, shas, bytes);

            Path videosV2 = tmp.resolve("videos-v2");
            Path videosV1 = tmp.resolve("videos-v1");
            Instant ts = Instant.parse("2026-12-09T14:30:00Z");
            String eventId = "occ-ev-440";
            String laneUid = "urn:osh:system:lane:lane-05";
            String camUid = "urn:osh:sensor:ffmpeg:lane:lane-05:0";

            Path v2Dir = EventAndBucketsGenerator.writeRetainedMediaSet(
                    videosV2, StorageLayout.SHARDED_V44, eventId, laneUid, camUid, ts,
                    "videos/clips/cam/test.mp4", sample, true, false, false);
            Path v1Dir = EventAndBucketsGenerator.writeRetainedMediaSet(
                    videosV1, StorageLayout.LEGACY_V1, eventId, laneUid, camUid, ts,
                    "videos/clips/cam/test.mp4", sample, true, false, false);

            String evEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(eventId.getBytes(StandardCharsets.UTF_8));
            String lnEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(laneUid.getBytes(StandardCharsets.UTF_8));
            String cmEnc = Base64.getUrlEncoder().withoutPadding().encodeToString(camUid.getBytes(StandardCharsets.UTF_8));

            Path expectedV2 = videosV2.resolve("retained-media/v2/events/2026/12")
                    .resolve(evEnc).resolve(lnEnc).resolve(cmEnc);
            assertEquals(expectedV2, v2Dir, "v4.4 retained-media path must collapse lanes/ and cameras/ under v2/events/YYYY/MM/");

            Path expectedV1 = videosV1.resolve("retained-media/v1/events")
                    .resolve(evEnc).resolve("lanes").resolve(lnEnc).resolve("cameras").resolve(cmEnc);
            assertEquals(expectedV1, v1Dir, "legacy layout must preserve v1/events/<ev>/lanes/<ln>/cameras/<cam>/");

            // Count per-event directories under YYYY/MM vs v1/events: 3 dirs (ev, lane, cam) vs 5 dirs (ev, lanes, lane, cameras, cam) = 40% fewer!
            long v2PerSetDirs;
            try (Stream<Path> s = Files.walk(videosV2.resolve("retained-media/v2/events/2026/12"))) {
                v2PerSetDirs = s.filter(p -> !p.equals(videosV2.resolve("retained-media/v2/events/2026/12")) && Files.isDirectory(p)).count();
            }
            long v1PerSetDirs;
            try (Stream<Path> s = Files.walk(videosV1.resolve("retained-media/v1/events"))) {
                v1PerSetDirs = s.filter(p -> !p.equals(videosV1.resolve("retained-media/v1/events")) && Files.isDirectory(p)).count();
            }
            assertEquals(3L, v2PerSetDirs, "v2 media set must allocate exactly 3 per-set directories");
            assertEquals(5L, v1PerSetDirs, "v1 media set allocates 5 per-set directories");

            // Verify manifest objectKey prefix and POSIX nlink=1 (Files.copy / reflink, NEVER Files.createLink hardlink)
            JsonObject mf = JsonParser.parseString(Files.readString(v2Dir.resolve("manifest.json"), StandardCharsets.UTF_8))
                    .getAsJsonObject();
            JsonArray assets = mf.getAsJsonArray("assets");
            assertEquals(5, assets.size(), "manifest must list 5 frame assets");
            String expectedPrefix = "retained-media/v2/events/2026/12/" + evEnc + "/" + lnEnc + "/" + cmEnc + "/";
            for (int i = 0; i < 5; i++) {
                String fname = String.format(Locale.ROOT, "frame-%02d.jpg", i + 1);
                assertEquals(expectedPrefix + fname, assets.get(i).getAsJsonObject().get("objectKey").getAsString(),
                        "manifest asset objectKey must match v2 path");
                Path framePath = v2Dir.resolve(fname);
                assertTrue(Files.isRegularFile(framePath), "frame must exist");
                Object nlink = Files.getAttribute(framePath, "unix:nlink");
                assertEquals(1, ((Number) nlink).intValue(),
                        "retained-media frame must have nlink=1 (Files.copy/reflink, never POSIX hardlink)");
            }
            passed++;
        } finally {
            deleteTree(tmp);
        }
    }

    private static void testShardedMediaQueues00ToFf() throws Exception {
        Path tmp = Files.createTempDirectory("oscar-seeder-queues-");
        try {
            Path videos = tmp.resolve("videos");
            EventAndBucketsGenerator.seedShardedMediaQueues(videos, StorageLayout.SHARDED_V44, 256);

            for (int seq = 0; seq < 256; seq++) {
                String shard = String.format(Locale.ROOT, "%02x", seq);
                String name = String.format(Locale.ROOT, "%019d.json", seq);
                Path catItem = videos.resolve("retained-media/v1/catalog-queue/items").resolve(shard).resolve(name);
                Path prsItem = videos.resolve("retained-media/v1/pressure-queue/items").resolve(shard).resolve(name);
                assertTrue(Files.isRegularFile(catItem), "missing sharded catalog queue item: " + catItem);
                assertTrue(Files.isRegularFile(prsItem), "missing sharded pressure queue item: " + prsItem);
            }
            assertTrue(Files.isRegularFile(videos.resolve("retained-media/v1/.catalog-queue-state.json")),
                    "catalog queue state must exist");
            assertTrue(Files.isRegularFile(videos.resolve("retained-media/v1/.pressure-queue-state.json")),
                    "pressure queue state must exist");

            // Legacy mode writes unsharded top-level items
            Path legacyVideos = tmp.resolve("videos-legacy");
            EventAndBucketsGenerator.seedShardedMediaQueues(legacyVideos, StorageLayout.LEGACY_V1, 3);
            assertTrue(Files.isRegularFile(legacyVideos.resolve("retained-media/v1/catalog-queue/items/0000000000000000000.json")),
                    "legacy catalog queue item must exist at top level");
            passed++;
        } finally {
            deleteTree(tmp);
        }
    }

    private static void testDailyFilesShardedAndLegacy() throws Exception {
        Path tmp = Files.createTempDirectory("oscar-seeder-dailyfiles-");
        try {
            TenYearTimeline timeline = new TenYearTimeline(20261201L);
            LocalDate date = LocalDate.of(2026, 12, 1);
            Instant dayStart = date.atStartOfDay().toInstant(ZoneOffset.UTC);
            Instant dayEnd = date.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC);
            String slug = CatalogMetadata.dailyFileLaneSlug(1);
            String csvName = slug + "_" + date + ".csv";

            Path v44Root = tmp.resolve("daily-v44");
            DailyFileGenerator.writeLaneDay(timeline, v44Root, date, dayStart, dayEnd, 1, 3600, StorageLayout.SHARDED_V44);
            Path shardedCsv = v44Root.resolve("2026/12").resolve(csvName);
            Path shardedMf = v44Root.resolve("2026/12").resolve(csvName + ".manifest.v1.json");
            assertTrue(Files.isRegularFile(shardedCsv), "v4.4 dailyfile CSV must be under YYYY/MM/");
            assertTrue(Files.isRegularFile(shardedMf), "v4.4 dailyfile manifest must be under YYYY/MM/");
            JsonObject mf = JsonParser.parseString(Files.readString(shardedMf, StandardCharsets.UTF_8)).getAsJsonObject();
            assertEquals(csvName, mf.get("dataFile").getAsString(), "manifest dataFile must remain basename");
            assertEquals(CatalogMetadata.sha256File(shardedCsv), mf.get("sha256").getAsString(), "manifest sha256 must match CSV");

            Path legacyRoot = tmp.resolve("daily-legacy");
            DailyFileGenerator.writeLaneDay(timeline, legacyRoot, date, dayStart, dayEnd, 1, 3600, StorageLayout.LEGACY_V1);
            assertTrue(Files.isRegularFile(legacyRoot.resolve(csvName)), "legacy dailyfile CSV must remain flat");
            assertTrue(Files.isRegularFile(legacyRoot.resolve(csvName + ".manifest.v1.json")), "legacy dailyfile manifest must remain flat");
            passed++;
        } finally {
            deleteTree(tmp);
        }
    }

    private static void testHistoricalReportsShardedAndNlinkOne() throws Exception {
        Path tmp = Files.createTempDirectory("oscar-seeder-reports-");
        try {
            Path samplePdf = tmp.resolve("sample.pdf");
            Path sampleJson = tmp.resolve("sample.json");
            Files.writeString(samplePdf, "%PDF-1.4\n%%EOF\n", StandardCharsets.UTF_8);
            Files.writeString(sampleJson, "{\"ok\":true}\n", StandardCharsets.UTF_8);

            Path reportsV44 = tmp.resolve("reports-v44");
            EventAndBucketsGenerator.generateHistoricalReports(
                    reportsV44, List.of(samplePdf), List.of(sampleJson), 6, 2, StorageLayout.SHARDED_V44);

            List<Path> v44Files;
            try (Stream<Path> s = Files.walk(reportsV44)) {
                v44Files = s.filter(Files::isRegularFile).sorted().toList();
            }
            assertEquals(6, v44Files.size(), "expected 6 sharded historical report files");
            for (Path p : v44Files) {
                Path rel = reportsV44.relativize(p);
                assertEquals(3, rel.getNameCount(), "sharded report must have YYYY/MM/<file> depth: " + rel);
                assertTrue(rel.getName(0).toString().matches("\\d{4}"), "year dir must be 4 digits: " + rel);
                assertTrue(rel.getName(1).toString().matches("(0[1-9]|1[0-2])"), "month dir must be 01..12: " + rel);
                Object nlink = Files.getAttribute(p, "unix:nlink");
                assertEquals(1, ((Number) nlink).intValue(), "report file must have nlink=1: " + rel);
            }

            Path reportsLegacy = tmp.resolve("reports-legacy");
            EventAndBucketsGenerator.generateHistoricalReports(
                    reportsLegacy, List.of(samplePdf), List.of(sampleJson), 3, 2, StorageLayout.LEGACY_V1);
            try (Stream<Path> s = Files.list(reportsLegacy)) {
                assertEquals(3L, s.filter(Files::isRegularFile).count(), "legacy reports must remain flat");
            }
            passed++;
        } finally {
            deleteTree(tmp);
        }
    }

    private static void testAdjudicationBucketShardedAndLegacy() {
        Path bucket = Path.of("/tmp/adj");
        LocalDate d = LocalDate.of(2025, 7, 19);
        assertEquals(Path.of("/tmp/adj/2025/07/spectrum_42.n42"),
                StorageLayout.SHARDED_V44.bucketObjectPath(bucket, d, "spectrum_42.n42"),
                "v4.4 adjudication object path must include YYYY/MM/");
        assertEquals("adjudication/2025/07/spectrum_42.n42",
                StorageLayout.SHARDED_V44.bucketRelativeKey("adjudication", d, "spectrum_42.n42"),
                "v4.4 adjudication relative key must include YYYY/MM/");
        assertEquals(Path.of("/tmp/adj/spectrum_42.n42"),
                StorageLayout.LEGACY_V1.bucketObjectPath(bucket, d, "spectrum_42.n42"),
                "legacy adjudication path must remain flat");
        assertEquals("adjudication/spectrum_42.n42",
                StorageLayout.LEGACY_V1.bucketRelativeKey("adjudication", d, "spectrum_42.n42"),
                "legacy adjudication relative key must remain flat");
        passed++;
    }

    private static void testCommandStatusBrinDdl() {
        String ddl = PostgresLoaderAndChurn.COMMANDSTATUS_REPORTTIME_BRIN_INDEX_DDL;
        assertTrue(ddl.contains("CREATE INDEX IF NOT EXISTS commandstatus_reporttime_brin_idx"),
                "BRIN DDL must be idempotent and named commandstatus_reporttime_brin_idx");
        assertTrue(ddl.contains("ON oscar.commandstatus USING brin (reporttime)"),
                "BRIN DDL must target oscar.commandstatus USING brin (reporttime)");
        assertTrue(ddl.contains("WITH (pages_per_range = 32)"),
                "BRIN DDL must specify pages_per_range = 32");
        passed++;
    }

    private static void testMediaQueueCountParsing() {
        assertEquals(0, OscarTenYearSeeder.parseMediaQueueCount("0"), "0 disables media queue seeding");
        assertEquals(0, OscarTenYearSeeder.parseMediaQueueCount("false"), "false disables media queue seeding");
        assertEquals(256, OscarTenYearSeeder.parseMediaQueueCount("true"), "true seeds 256 items across 00..ff");
        assertEquals(42, OscarTenYearSeeder.parseMediaQueueCount("42"), "explicit numeric count parsed");
        passed++;
    }

    private static void deleteTree(Path root) throws Exception {
        if (!Files.exists(root)) return;
        try (Stream<Path> s = Files.walk(root)) {
            for (Path p : s.sorted(Comparator.reverseOrder()).toList()) {
                Files.deleteIfExists(p);
            }
        }
    }

    private static void assertTrue(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    private static void assertEquals(Object expected, Object actual, String msg) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(msg + " (expected=" + expected + ", actual=" + actual + ")");
        }
    }
}
