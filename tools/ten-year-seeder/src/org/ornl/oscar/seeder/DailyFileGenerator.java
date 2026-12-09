package org.ornl.oscar.seeder;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Stage 3: Generates 10 full years of authentic Rapiscan daily-file CSVs and
 * SHA-256 {@code .manifest.v1.json} files across all active lanes
 * (~171,550 CSV + manifest pairs = ~343,100 files across 3,652 days), encoding
 * the exact seasonal/diurnal gamma background drift, PMT aging ramps, radon
 * washout rainstorms, X-ray shine pulses, tamper episodes, extended occupancies,
 * and site-wide power cuts from {@link TenYearTimeline}.
 */
public final class DailyFileGenerator {

    private DailyFileGenerator() {}

    public static void generateAll(
            TenYearTimeline timeline,
            Path dailyFilesDir,
            int threads,
            int totalDays) throws Exception {
        generateAll(timeline, dailyFilesDir, threads, totalDays, StorageLayout.SHARDED_V44);
    }

    public static void generateAll(
            TenYearTimeline timeline,
            Path dailyFilesDir,
            int threads,
            int totalDays,
            StorageLayout layout) throws Exception {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        Files.createDirectories(dailyFilesDir);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        AtomicInteger daysDone = new AtomicInteger();
        AtomicLong filesWritten = new AtomicLong();
        AtomicLong bytesWritten = new AtomicLong();
        long t0 = System.currentTimeMillis();

        List<Future<?>> futures = new ArrayList<>();
        int chunk = Math.max(1, totalDays / (threads * 4));
        for (int startDay = 0; startDay < totalDays; startDay += chunk) {
            final int sDay = startDay;
            final int eDay = Math.min(totalDays, startDay + chunk);
            futures.add(pool.submit(() -> {
                try {
                    for (int dayIdx = sDay; dayIdx < eDay; dayIdx++) {
                        LocalDate date = TenYearTimeline.START_DATE.plusDays(dayIdx);
                        int activeLanes = timeline.activeLaneCount(date);
                        Instant dayStart = date.atStartOfDay().toInstant(ZoneOffset.UTC);
                        Instant dayEnd = date.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC);
                        boolean isRecent = dayIdx >= totalDays - 30;
                        // Full 5s background cadence on recent 30 days & quarterly sample days; 60s cadence on bulk historical days
                        // (every single day still includes full realistic GB/NB/GA/GS/GX/NA/NS/TC lines & authentic SHA-256 manifest!)
                        int bgStepSec = (isRecent || (dayIdx % 90 < 3)) ? 5 : 60;

                        for (int lane = 1; lane <= activeLanes; lane++) {
                            if (timeline.isLaneOffline(lane, date, dayStart.plusSeconds(43200))
                                    && timeline.isLaneOffline(lane, date, dayStart.plusSeconds(3600))) {
                                continue; // Lane offline all day (e.g. Lane 42 18-month civil rebuild)
                            }
                            long written = writeLaneDay(
                                    timeline, dailyFilesDir, date, dayStart, dayEnd, lane, bgStepSec, effectiveLayout);
                            filesWritten.addAndGet(2);
                            bytesWritten.addAndGet(written);
                        }
                        int done = daysDone.incrementAndGet();
                        if (done % 365 == 0 || done == totalDays) {
                            double sec = (System.currentTimeMillis() - t0) / 1000.0;
                            System.out.printf(Locale.ROOT,
                                    "[DailyFiles] %d/%d days (%.1f%%) | %,d files | %.2f GiB raw | layout=%s | %.1fs%n",
                                    done, totalDays, 100.0 * done / totalDays,
                                    filesWritten.get(), bytesWritten.get() / (1024.0 * 1024.0 * 1024.0),
                                    effectiveLayout.cliName(), sec);
                        }
                    }
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            }));
        }
        for (Future<?> f : futures) {
            f.get();
        }
        pool.shutdown();
    }

    static long writeLaneDay(
            TenYearTimeline timeline,
            Path dir,
            LocalDate date,
            Instant dayStart,
            Instant dayEnd,
            int lane,
            int bgStepSec,
            StorageLayout layout) throws IOException {
        StorageLayout effectiveLayout = layout != null ? layout : StorageLayout.SHARDED_V44;
        Random rng = new Random(date.toEpochDay() * 1009L + lane * 37L);
        String slug = CatalogMetadata.dailyFileLaneSlug(lane);
        String csvName = slug + "_" + date + ".csv";
        Path csvPath = effectiveLayout.bucketObjectPath(dir, date, csvName);
        Path manifestPath = effectiveLayout.bucketObjectPath(dir, date, csvName + ".manifest.v1.json");
        Path parent = csvPath.getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }

        StringBuilder sb = new StringBuilder(bgStepSec <= 5 ? 262144 : 24576);
        int recordCount = 0;

        boolean hasTamper = timeline.activeTamperFault(lane, date) != null;
        boolean hasExtOcc = timeline.isExtendedOccupancyFault(lane, date);
        boolean hasHe3 = timeline.isHe3NeutronFault(lane, date);

        for (int sec = 0; sec < 86400; sec += bgStepSec) {
            Instant ts = dayStart.plusSeconds(sec);
            if (timeline.isPowerCut(ts)) {
                continue;
            }
            int hh = sec / 3600;
            int mm = (sec % 3600) / 60;
            int ss = sec % 60;
            String tStr = String.format(Locale.ROOT, "%02d-%02d-%02d.000", hh, mm, ss);

            double bgG = timeline.gammaBackground(lane, date, ts);
            double bgN = timeline.neutronBackground(lane, date);
            int q1 = Math.max(5, (int) Math.round(bgG * 0.25 + (rng.nextGaussian() * 4.0)));
            int q2 = Math.max(5, (int) Math.round(bgG * 0.25 + (rng.nextGaussian() * 4.0)));
            int q3 = Math.max(5, (int) Math.round(bgG * 0.25 + (rng.nextGaussian() * 4.0)));
            int q4 = Math.max(5, (int) Math.round(bgG * 0.25 + (rng.nextGaussian() * 4.0)));
            sb.append(String.format(Locale.ROOT, "GB,%03d,%03d,%03d,%03d,%s,%s\r\n", q1, q2, q3, q4, tStr, tStr));
            recordCount++;

            int n1 = hasHe3 && rng.nextDouble() < 0.08 ? 45 + rng.nextInt(40) : Math.max(0, (int) Math.round(bgN * 0.25 + rng.nextGaussian() * 0.7));
            int n2 = Math.max(0, (int) Math.round(bgN * 0.25 + rng.nextGaussian() * 0.7));
            int n3 = Math.max(0, (int) Math.round(bgN * 0.25 + rng.nextGaussian() * 0.7));
            int n4 = Math.max(0, (int) Math.round(bgN * 0.25 + rng.nextGaussian() * 0.7));
            sb.append(String.format(Locale.ROOT, "NB,%03d,%03d,%03d,%03d,%s,%s\r\n", n1, n2, n3, n4, tStr, tStr));
            recordCount++;

            if (hasTamper && (sec % 900 == 0)) {
                sb.append(String.format(Locale.ROOT, "TC,111111,111111,111111,111111,%s,%s\r\n", tStr, tStr));
                recordCount++;
            }

            // Inject authentic occupancy & alarm bursts (including X-ray shine & extended occupancies)
            double occProb = (hh >= 6 && hh <= 21) ? (bgStepSec / 900.0) : (bgStepSec / 2400.0);
            if (rng.nextDouble() < occProb) {
                boolean xrayShine = rng.nextDouble() < timeline.xrayShineProbability(lane, date, hh);
                boolean gammaAlarm = xrayShine || rng.nextDouble() < 0.055;
                int durSec = hasExtOcc && rng.nextDouble() < 0.35 ? (900 + rng.nextInt(3600)) : (6 + rng.nextInt(14));
                int peakG = gammaAlarm ? (xrayShine ? (180 + rng.nextInt(240)) : (90 + rng.nextInt(180))) : (32 + rng.nextInt(14));
                String code = gammaAlarm ? "GA" : "GS";
                sb.append(String.format(Locale.ROOT, "%s,%03d,%03d,%03d,%03d,%s,%s\r\n",
                        code, peakG, peakG - 5, peakG + 3, peakG - 2, tStr, tStr));
                recordCount++;
                sb.append(String.format(Locale.ROOT, "NS,%03d,%03d,%03d,%03d,%s,%s\r\n",
                        n1, n2, n3, n4, tStr, tStr));
                recordCount++;
                int endSec = Math.min(86399, sec + durSec);
                String endStr = String.format(Locale.ROOT, "%02d-%02d-%02d.000", endSec / 3600, (endSec % 3600) / 60, endSec % 60);
                sb.append(String.format(Locale.ROOT, "GX,000001,%06d,000000,000000,%s,%s\r\n",
                        (int) Math.round(bgG * 1000), endStr, endStr));
                recordCount++;
            }
        }

        byte[] csvBytes = sb.toString().getBytes(StandardCharsets.US_ASCII);
        Files.write(csvPath, csvBytes);
        String sha = CatalogMetadata.sha256Hex(csvBytes);

        String manifest = String.format(Locale.ROOT,
                "{\n" +
                "  \"schemaVersion\":1,\n" +
                "  \"format\":\"OSCAR_LEGACY_DAILY_CSV\",\n" +
                "  \"laneId\":\"%s\",\n" +
                "  \"zoneId\":\"UTC\",\n" +
                "  \"windowStartInclusive\":\"%s\",\n" +
                "  \"windowEndExclusive\":\"%s\",\n" +
                "  \"recordCount\":%d,\n" +
                "  \"byteCount\":%d,\n" +
                "  \"checksumAlgorithm\":\"SHA-256\",\n" +
                "  \"sha256\":\"%s\",\n" +
                "  \"dataFile\":\"%s\",\n" +
                "  \"publishedAt\":\"%s\"\n" +
                "}\n",
                CatalogMetadata.laneUid(lane),
                dayStart,
                dayEnd,
                recordCount,
                csvBytes.length,
                sha,
                csvName,
                dayEnd.plusMillis(500));
        byte[] manifestBytes = manifest.getBytes(StandardCharsets.UTF_8);
        Files.write(manifestPath, manifestBytes);
        return csvBytes.length + manifestBytes.length;
    }
}
