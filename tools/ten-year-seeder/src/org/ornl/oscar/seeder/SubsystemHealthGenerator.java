package org.ornl.oscar.seeder;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.GZIPOutputStream;

/**
 * Deterministic synthetic Predictive Subsystem Health ("Long-Term Status of Health")
 * hourly rollup shard and service-annotation generator for OSCAR v4.1.0+ 10-year
 * datasets.
 *
 * <p>Writes atomic, {@code 0600}-permissioned monthly compressed NDJSON shards under
 * {@code <stateRoot>/subsystem-health/rollups/{lanes,mobile,host}/YYYY-MM.ndjson.gz}
 * and {@code <stateRoot>/subsystem-health/annotations.v1.json} matching
 * {@code SubsystemHealthModels} &amp; {@code SubsystemHealthStore} with zero SQL
 * tables or growing SQL indexes.</p>
 */
public final class SubsystemHealthGenerator {

    private static final DateTimeFormatter MONTH_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM", Locale.ROOT).withZone(ZoneOffset.UTC);
    private static final Set<PosixFilePermission> OWNER_RW = Set.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE
    );
    private static final String[] OPERATIONAL_VIEWS = {
            "east-gate", "west-gate", "north-gate", "south-gate", "cargo-portal"
    };

    private SubsystemHealthGenerator() {}

    /** Fast deterministic Mulberry32 PRNG matching the TypeScript generator. */
    private static final class Mulberry32 {
        private int state;

        Mulberry32(int seed) {
            this.state = seed;
        }

        double nextDouble() {
            state += 0x6D2B79F5;
            int t = (state ^ (state >>> 15)) * (1 | state);
            t = (t + ((t ^ (t >>> 7)) * (61 | t))) ^ t;
            return Integer.toUnsignedLong(t ^ (t >>> 14)) / 4294967296.0;
        }
    }

    public static void generateAll(
            Path stateRoot,
            LocalDate endDateExclusive,
            int totalDays,
            int laneCount,
            long seed) throws IOException {
        if (totalDays < 1) {
            throw new IllegalArgumentException("totalDays must be >= 1");
        }
        if (laneCount < 24) {
            throw new IllegalArgumentException("laneCount must be >= 24");
        }

        long endEpochSec = endDateExclusive.atStartOfDay().toInstant(ZoneOffset.UTC).getEpochSecond();
        long startEpochSec = endEpochSec - (long) totalDays * 86400L;

        Path rootDir = stateRoot.toAbsolutePath().normalize().resolve("subsystem-health");
        Path lanesDir = rootDir.resolve("rollups/lanes");
        Path mobileDir = rootDir.resolve("rollups/mobile");
        Path hostDir = rootDir.resolve("rollups/host");
        Files.createDirectories(lanesDir);
        Files.createDirectories(mobileDir);
        Files.createDirectories(hostDir);

        String currentMonth = "";
        StringBuilder laneBuf = new StringBuilder(1 << 18);
        StringBuilder mobileBuf = new StringBuilder(1 << 14);
        StringBuilder hostBuf = new StringBuilder(1 << 14);
        long laneRows = 0L;
        long mobileRows = 0L;
        long hostRows = 0L;
        long t0 = System.currentTimeMillis();

        for (int dayIdx = 0; dayIdx < totalDays; dayIdx++) {
            long dayEpochSec = startEpochSec + (long) dayIdx * 86400L;
            int dayOffsetFromEnd = totalDays - dayIdx;
            double progressFrac = totalDays <= 1 ? 1.0 : (double) dayIdx / (double) (totalDays - 1);
            String ym = MONTH_FMT.format(Instant.ofEpochSecond(dayEpochSec));
            if (!currentMonth.isEmpty() && !ym.equals(currentMonth)) {
                flushMonth(currentMonth, lanesDir, mobileDir, hostDir, laneBuf, mobileBuf, hostBuf);
            }
            currentMonth = ym;

            Mulberry32 rng = new Mulberry32((int) (seed ^ ((dayIdx + 1L) * 2654435761L)));
            for (int hourUtc = 0; hourUtc < 24; hourUtc++) {
                long bucketHourEpochSec = dayEpochSec + hourUtc * 3600L;
                for (int lane = 1; lane <= laneCount; lane++) {
                    appendLaneHourJson(laneBuf, lane, bucketHourEpochSec, dayOffsetFromEnd, hourUtc, totalDays, rng);
                    laneBuf.append('\n');
                    laneRows++;
                }
                if (hourUtc >= 7 && hourUtc <= 19) {
                    appendMobileHourJson(mobileBuf, bucketHourEpochSec, progressFrac, dayIdx, hourUtc, rng);
                    mobileRows += 2;
                }
                appendHostHourJson(hostBuf, bucketHourEpochSec, progressFrac, dayOffsetFromEnd, hourUtc, rng);
                hostBuf.append('\n');
                hostRows++;
            }
        }
        if (!currentMonth.isEmpty()) {
            flushMonth(currentMonth, lanesDir, mobileDir, hostDir, laneBuf, mobileBuf, hostBuf);
        }

        writeAnnotations(rootDir.resolve("annotations.v1.json"), endEpochSec, totalDays);
        System.out.printf(Locale.ROOT,
                "[SubsystemHealth] seeded %d days (%d lanes): %,d lane / %,d mobile / %,d host hourly rollups in %.1fs%n",
                totalDays, laneCount, laneRows, mobileRows, hostRows, (System.currentTimeMillis() - t0) / 1000.0);
    }

    private static void flushMonth(
            String ym,
            Path lanesDir,
            Path mobileDir,
            Path hostDir,
            StringBuilder laneBuf,
            StringBuilder mobileBuf,
            StringBuilder hostBuf) throws IOException {
        if (laneBuf.length() > 0) {
            writeGzipAtomic0600(lanesDir.resolve(ym + ".ndjson.gz"), laneBuf.toString());
            laneBuf.setLength(0);
        }
        if (mobileBuf.length() > 0) {
            writeGzipAtomic0600(mobileDir.resolve(ym + ".ndjson.gz"), mobileBuf.toString());
            mobileBuf.setLength(0);
        }
        if (hostBuf.length() > 0) {
            writeGzipAtomic0600(hostDir.resolve(ym + ".ndjson.gz"), hostBuf.toString());
            hostBuf.setLength(0);
        }
    }

    private static double rainfallWashoutMult(int dayOffsetFromEnd, int hourUtc) {
        boolean recent = dayOffsetFromEnd == 4;
        boolean periodic = dayOffsetFromEnd > 14 && (dayOffsetFromEnd % 30 == 4);
        if (!recent && !periodic) return 1.0;
        if (hourUtc == 9) return 1.24;
        if (hourUtc == 10) return 1.18;
        if (hourUtc == 11) return 1.11;
        return 1.0;
    }

    private static boolean isCorrelatedBurst(int dayOffsetFromEnd, int hourUtc) {
        return dayOffsetFromEnd == 2 && hourUtc == 14;
    }

    private static void appendLaneHourJson(
            StringBuilder sb,
            int lane,
            long bucketHourEpochSec,
            int dayOffsetFromEnd,
            int hourUtc,
            int totalDays,
            Mulberry32 rng) {
        String bucketHourUtc = Instant.ofEpochSecond(bucketHourEpochSec).toString();
        String datePrefix = bucketHourUtc.substring(0, 10);
        String laneNum2 = String.format(Locale.ROOT, "%02d", lane);
        String laneUid = "urn:osh:system:lane:lane-" + laneNum2;
        String laneLabel = "Lane" + laneNum2;
        String view = OPERATIONAL_VIEWS[((lane - 1) / 10) % OPERATIONAL_VIEWS.length];

        double baseGamma = 114.0 + (lane % 7) * 2.5;
        double baseNeutron = 1.5 + (lane % 5) * 0.12;
        double mildDiurnal = 1.0 + 0.015 * Math.sin(((hourUtc - 10) / 24.0) * 2.0 * Math.PI);
        double washout = rainfallWashoutMult(dayOffsetFromEnd, hourUtc);

        double g1 = (baseGamma * 0.25) * mildDiurnal * washout * (0.992 + rng.nextDouble() * 0.016);
        double g2 = (baseGamma * 0.25) * mildDiurnal * washout * (0.992 + rng.nextDouble() * 0.016);
        double g3 = (baseGamma * 0.25) * mildDiurnal * washout * (0.992 + rng.nextDouble() * 0.016);
        double g4 = (baseGamma * 0.25) * mildDiurnal * washout * (0.992 + rng.nextDouble() * 0.016);

        double n1 = (baseNeutron * 0.25) * (0.96 + rng.nextDouble() * 0.08);
        double n2 = (baseNeutron * 0.25) * (0.96 + rng.nextDouble() * 0.08);
        double n3 = (baseNeutron * 0.25) * (0.96 + rng.nextDouble() * 0.08);
        double n4 = (baseNeutron * 0.25) * (0.96 + rng.nextDouble() * 0.08);

        double[] gFano = {
                round3(0.98 + rng.nextDouble() * 0.12),
                round3(0.98 + rng.nextDouble() * 0.12),
                round3(0.98 + rng.nextDouble() * 0.12),
                round3(0.98 + rng.nextDouble() * 0.12)
        };
        int[] gBiSpikes = {0, 0, 0, 0};
        int[] nSpikes = {0, 0, 0, 0};
        double gammaFano = round3(1.0 + rng.nextDouble() * 0.14);
        double neutronFano = round3(1.0 + rng.nextDouble() * 0.15);

        int gammaHigh = 0;
        int gammaHighQuick = 0;
        int neutronHigh = 0;
        int tamperCount = 0;
        int tamperActiveSec = 0;
        Double tamperDwell = null;

        boolean daytime = hourUtc >= 6 && hourUtc <= 21;
        int occCount = daytime ? 28 + (int) Math.floor(rng.nextDouble() * 24) : 6 + (int) Math.floor(rng.nextDouble() * 10);
        int gAlarms = rng.nextDouble() < 0.22 ? 1 : 0;
        int nAlarms = rng.nextDouble() < 0.02 ? 1 : 0;
        int ghostOcc = 0;
        int speedMissing = (int) Math.floor(occCount * 0.02);
        Double speedMode = round1(8.2 + rng.nextDouble() * 2.4);

        int rpmDisc = 0;
        int rpmOffSec = 0;
        int ocrAttempts = Math.max(1, (int) Math.floor(occCount * 0.85));
        int ocrSuccess = (int) Math.floor(ocrAttempts * 0.94);
        double ocrConf = round3(0.91 + rng.nextDouble() * 0.06);
        List<String> ticks = new ArrayList<>();

        if (lane == 7) {
            int postStart = Math.min(totalDays - 1, 21);
            int recovDay = Math.min(totalDays - 1, 14);
            if (totalDays >= 18 && dayOffsetFromEnd == postStart && hourUtc == 10) {
                tamperCount = 1;
                tamperActiveSec = 420;
                tamperDwell = 420.0;
                ticks.add(tickJson(datePrefix + "T10:15:00Z", "TAMPER", "ADVISORY"));
            }
            boolean inPost = totalDays >= 18 && (
                    (dayOffsetFromEnd < postStart && dayOffsetFromEnd > recovDay)
                    || (dayOffsetFromEnd == postStart && hourUtc >= 12)
                    || (dayOffsetFromEnd == recovDay && hourUtc < 14));
            if (inPost) {
                g2 *= 1.28;
                g4 *= 1.24;
            }
            if (dayOffsetFromEnd <= recovDay || (dayOffsetFromEnd % 90 < 14)) {
                double g2b = 1.0, g4b = 1.0;
                if (hourUtc == 15) { g2b = 1.18; g4b = 1.14; }
                else if (hourUtc == 16) { g2b = 1.36; g4b = 1.30; }
                else if (hourUtc == 17) { g2b = 1.44; g4b = 1.36; }
                else if (hourUtc == 18) { g2b = 1.34; g4b = 1.28; }
                else if (hourUtc == 19) { g2b = 1.14; g4b = 1.10; }
                g2 *= g2b;
                g4 *= g4b;
            }
        }

        if (lane == 12 && (dayOffsetFromEnd <= 14 || (dayOffsetFromEnd % 60 < 10))
                && hourUtc >= 8 && hourUtc <= 17 && washout == 1.0
                && (hourUtc + dayOffsetFromEnd) % 3 == 0) {
            gammaHigh = 1 + ((dayOffsetFromEnd + hourUtc) % 2);
            gammaHighQuick = gammaHigh;
            ticks.add(tickJson(String.format(Locale.ROOT, "%sT%02d:23:10Z", datePrefix, hourUtc), "GAMMA_HIGH", "ADVISORY"));
        }

        if (lane == 19 && (dayOffsetFromEnd <= 10 || (dayOffsetFromEnd % 75 < 7))) {
            if (hourUtc % 2 == 0) {
                tamperCount = 1 + (hourUtc % 4 == 0 ? 1 : 0);
                double dwell = round1(10.0 + (hourUtc % 9));
                tamperDwell = dwell;
                tamperActiveSec = (int) Math.round(tamperCount * dwell);
                ticks.add(tickJson(String.format(Locale.ROOT, "%sT%02d:11:05Z", datePrefix, hourUtc), "TAMPER", "ADVISORY"));
            }
            if (daytime) {
                ghostOcc = 2 + (hourUtc % 3);
                ticks.add(tickJson(String.format(Locale.ROOT, "%sT%02d:34:19Z", datePrefix, hourUtc), "GHOST_OCC", "ADVISORY"));
            }
            speedMissing = Math.max(1, (int) Math.round(occCount * 0.65));
            speedMode = null;
        }

        if (lane == 24) {
            if (dayOffsetFromEnd <= 10 || (dayOffsetFromEnd % 80 < 8)) {
                if (hourUtc == 5) { n1 *= 3.4; nSpikes[0] = 2; }
                else if (hourUtc == 6) {
                    n1 *= 5.8;
                    nSpikes[0] = 5;
                    neutronHigh = 1;
                    neutronFano = round3(3.6 + rng.nextDouble() * 0.6);
                    ticks.add(tickJson(datePrefix + "T06:08:44Z", "NEUTRON_HIGH", "MAINTENANCE"));
                } else if (hourUtc == 7) { n1 *= 3.0; nSpikes[0] = 2; }
            }
            if (dayOffsetFromEnd <= 4 && hourUtc % 2 == 0) {
                gBiSpikes[2] = 4 + (hourUtc % 3);
                gFano[2] = round3(4.8 + rng.nextDouble() * 0.9);
                gammaFano = round3(3.9 + rng.nextDouble() * 0.7);
                g3 *= 1.12;
            }
        }

        if (lane >= 1 && lane <= 5 && isCorrelatedBurst(dayOffsetFromEnd, hourUtc)) {
            rpmDisc = 1;
            rpmOffSec = 18;
            ticks.add(tickJson(datePrefix + "T14:22:01Z", "RPM_OFFLINE", "CRITICAL"));
        }

        double gMean = round2(g1 + g2 + g3 + g4);
        double gVar = round2(gMean * gammaFano);
        double gStd = Math.sqrt(Math.max(1.0, gVar));
        double nMean = round3(n1 + n2 + n3 + n4);
        double nVar = round3(nMean * neutronFano);
        Double nightLuma = (hourUtc < 5 || hourUtc > 21) ? round1(4.0 + rng.nextDouble() * 6.0) : null;

        sb.append("{\"bucketHourEpochSec\":").append(bucketHourEpochSec)
                .append(",\"bucketHourUtc\":\"").append(bucketHourUtc)
                .append("\",\"laneUid\":\"").append(laneUid)
                .append("\",\"laneLabel\":\"").append(laneLabel)
                .append("\",\"equipmentFamily\":\"RAPISCAN_RPM\",\"driverModel\":\"Rapiscan TSA VM-250\",\"operationalView\":\"")
                .append(view).append("\"")
                .append(",\"gammaSampleCount\":3600")
                .append(",\"gammaBgMean\":").append(gMean)
                .append(",\"gammaBgP50\":").append(round2(gMean * 0.996))
                .append(",\"gammaBgP95\":").append(round2(gMean + 1.645 * gStd))
                .append(",\"gammaBgMin\":").append(round2(Math.max(1.0, gMean - 2.4 * gStd)))
                .append(",\"gammaBgMax\":").append(round2(gMean + 2.8 * gStd))
                .append(",\"gammaBgVariance\":").append(gVar)
                .append(",\"gammaFanoRatio\":").append(gammaFano)
                .append(",\"gammaChannelMeans\":[").append(round2(g1)).append(',').append(round2(g2)).append(',').append(round2(g3)).append(',').append(round2(g4)).append(']')
                .append(",\"gammaChannelMin\":[").append(round2(g1 * 0.91)).append(',').append(round2(g2 * 0.91)).append(',').append(round2(g3 * (gBiSpikes[2] > 0 ? 0.45 : 0.91))).append(',').append(round2(g4 * 0.91)).append(']')
                .append(",\"gammaChannelMax\":[").append(round2(g1 * 1.09)).append(',').append(round2(g2 * 1.09)).append(',').append(round2(g3 * (gBiSpikes[2] > 0 ? 1.92 : 1.09))).append(',').append(round2(g4 * 1.09)).append(']')
                .append(",\"gammaChannelFano\":[").append(gFano[0]).append(',').append(gFano[1]).append(',').append(gFano[2]).append(',').append(gFano[3]).append(']')
                .append(",\"gammaChannelBidirectionalSpikes\":[").append(gBiSpikes[0]).append(',').append(gBiSpikes[1]).append(',').append(gBiSpikes[2]).append(',').append(gBiSpikes[3]).append(']')
                .append(",\"neutronSampleCount\":3600")
                .append(",\"neutronBgMean\":").append(nMean)
                .append(",\"neutronBgP50\":").append(round3(nMean * 0.97))
                .append(",\"neutronBgP95\":").append(round3(nMean * 1.65))
                .append(",\"neutronBgMax\":").append(round3(nMean * (nSpikes[0] > 0 ? 3.2 : 2.1)))
                .append(",\"neutronBgVariance\":").append(nVar)
                .append(",\"neutronFanoRatio\":").append(neutronFano)
                .append(",\"neutronChannelMeans\":[").append(round3(n1)).append(',').append(round3(n2)).append(',').append(round3(n3)).append(',').append(round3(n4)).append(']')
                .append(",\"neutronChannelMax\":[").append(round3(n1 * (nSpikes[0] > 0 ? 2.6 : 1.45))).append(',').append(round3(n2 * 1.45)).append(',').append(round3(n3 * 1.45)).append(',').append(round3(n4 * 1.45)).append(']')
                .append(",\"neutronChannelSpikes\":[").append(nSpikes[0]).append(',').append(nSpikes[1]).append(',').append(nSpikes[2]).append(',').append(nSpikes[3]).append(']')
                .append(",\"gammaHighCount\":").append(gammaHigh)
                .append(",\"gammaLowCount\":0")
                .append(",\"neutronHighCount\":").append(neutronHigh)
                .append(",\"gammaHighQuickRecoveryCount\":").append(gammaHighQuick)
                .append(",\"subThresholdGammaAlarmCount\":0,\"bgSuppressionDipCount\":0,\"masterOnlyGammaInducedNeutronAlarms\":0")
                .append(",\"occupancyCount\":").append(occCount)
                .append(",\"gammaAlarmCount\":").append(gAlarms)
                .append(",\"neutronAlarmCount\":").append(nAlarms)
                .append(",\"gammaAndNeutronAlarmCount\":0")
                .append(",\"ghostOccupancyLt1s\":").append(ghostOcc)
                .append(",\"speedSampleCount\":").append(Math.max(0, occCount - speedMissing))
                .append(",\"speedMissingOrZero\":").append(speedMissing)
                .append(",\"speedArtifactGt100Count\":0")
                .append(",\"speedModeKph\":").append(speedMode == null ? "null" : speedMode)
                .append(",\"tamperTransitionCount\":").append(tamperCount)
                .append(",\"tamperActiveSeconds\":").append(tamperActiveSec)
                .append(",\"tamperMedianDwellSec\":").append(tamperDwell == null ? "null" : tamperDwell)
                .append(",\"rpmDisconnectCount\":").append(rpmDisc)
                .append(",\"rpmOfflineSeconds\":").append(rpmOffSec)
                .append(",\"cameraDisconnectCount\":0,\"cameraOfflineSeconds\":0")
                .append(",\"nightLowLumaPct\":").append(nightLuma == null ? "null" : nightLuma)
                .append(",\"ocrAttemptCount\":").append(ocrAttempts)
                .append(",\"ocrSuccessCount\":").append(ocrSuccess)
                .append(",\"ocrConfidenceP50\":").append(ocrConf)
                .append(",\"webrelayErrorCount\":0")
                .append(",\"faultTicks\":[").append(String.join(",", ticks)).append("]}");
    }

    private static void appendMobileHourJson(
            StringBuilder sb,
            long bucketHourEpochSec,
            double progressFrac,
            int dayIdx,
            int hourUtc,
            Mulberry32 rng) {
        String bucketHourUtc = Instant.ofEpochSecond(bucketHourEpochSec).toString();
        double shiftFrac = (hourUtc - 7) / 12.0;

        double rsRuntime = round1(580.0 - 230.0 * progressFrac + (rng.nextDouble() - 0.5) * 4.0);
        double rsP50 = round1(58.0 + 92.0 * progressFrac + (rng.nextDouble() - 0.5) * 3.0);
        double rsP95 = round1(115.0 + 225.0 * progressFrac + (rng.nextDouble() - 0.5) * 6.0);
        int rsLock = (progressFrac > 0.75 && hourUtc == 7 && dayIdx % 2 == 0) ? 1 : 0;

        double d5Runtime = round1(540.0 - 155.0 * progressFrac + (rng.nextDouble() - 0.5) * 4.0);
        double d5P50 = round1(62.0 + 74.0 * progressFrac + (rng.nextDouble() - 0.5) * 3.0);
        double d5P95 = round1(120.0 + 198.0 * progressFrac + (rng.nextDouble() - 0.5) * 5.0);
        double d5K40 = round2(0.2 + 2.15 * progressFrac + (rng.nextDouble() - 0.5) * 0.08);
        double d5Fwhm = round2(6.8 + 1.75 * progressFrac + (rng.nextDouble() - 0.5) * 0.06);
        int d5Lock = (progressFrac > 0.8 && hourUtc == 8 && dayIdx % 3 == 0) ? 1 : 0;

        sb.append(String.format(Locale.ROOT,
                "{\"bucketHourEpochSec\":%d,\"bucketHourUtc\":\"%s\",\"deviceUid\":\"urn:osh:mobile:rs350-01\"," +
                "\"label\":\"RS350-Unit01\",\"deviceModel\":\"RS-350\",\"firmwareVersion\":\"2.4.1\"," +
                "\"equipmentFamily\":\"MOBILE_SPECTROSCOPIC\",\"batteryChargeMinPct\":%.1f,\"batteryChargeMaxPct\":%.1f," +
                "\"estimatedFullRuntimeMin\":%.1f,\"coldStartStabP50Sec\":%.1f,\"coldStartStabP95Sec\":%.1f," +
                "\"stabilizationLockLossCount\":%d,\"k40PeakDriftPct\":%.2f,\"energyResolutionFwhmPct\":%.2f," +
                "\"rtcClockSkewMaxSec\":%.2f,\"gpsFixSamples\":60,\"gpsFixLostSamples\":%d,\"disconnectCount\":0,\"offlineSeconds\":0}\n",
                bucketHourEpochSec, bucketHourUtc,
                round1(Math.max(15.0, 95.0 - shiftFrac * 62.0)), round1(Math.min(100.0, 99.0 - shiftFrac * 55.0)),
                rsRuntime, rsP50, rsP95, rsLock, round2(0.25 + 0.55 * progressFrac), round2(6.9 + 0.4 * progressFrac),
                round2(0.8 + 1.4 * progressFrac), rng.nextDouble() < 0.05 ? 1 : 0));

        sb.append(String.format(Locale.ROOT,
                "{\"bucketHourEpochSec\":%d,\"bucketHourUtc\":\"%s\",\"deviceUid\":\"urn:osh:mobile:kromek-d5-02\"," +
                "\"label\":\"KromekD5-Unit02\",\"deviceModel\":\"Kromek D5\",\"firmwareVersion\":\"3.1.0\"," +
                "\"equipmentFamily\":\"MOBILE_SPECTROSCOPIC\",\"batteryChargeMinPct\":%.1f,\"batteryChargeMaxPct\":%.1f," +
                "\"estimatedFullRuntimeMin\":%.1f,\"coldStartStabP50Sec\":%.1f,\"coldStartStabP95Sec\":%.1f," +
                "\"stabilizationLockLossCount\":%d,\"k40PeakDriftPct\":%.2f,\"energyResolutionFwhmPct\":%.2f," +
                "\"rtcClockSkewMaxSec\":%.2f,\"gpsFixSamples\":60,\"gpsFixLostSamples\":%d,\"disconnectCount\":0,\"offlineSeconds\":0}\n",
                bucketHourEpochSec, bucketHourUtc,
                round1(Math.max(18.0, 96.0 - shiftFrac * 58.0)), round1(Math.min(100.0, 99.0 - shiftFrac * 52.0)),
                d5Runtime, d5P50, d5P95, d5Lock, d5K40, d5Fwhm,
                round2(0.6 + 1.1 * progressFrac), rng.nextDouble() < 0.06 ? 1 : 0));
    }

    private static void appendHostHourJson(
            StringBuilder sb,
            long bucketHourEpochSec,
            double progressFrac,
            int dayOffsetFromEnd,
            int hourUtc,
            Mulberry32 rng) {
        String bucketHourUtc = Instant.ofEpochSecond(bucketHourEpochSec).toString();
        double nvmeWear = round1(2.0 + 81.0 * progressFrac);
        double nvmeSpare = round1(Math.max(10.0, 100.0 - 87.0 * progressFrac));
        double nvmeEndurance = round2(Math.max(0.4, 12.5 * (1.0 - 0.93 * progressFrac)));
        long nvmeMediaErr = dayOffsetFromEnd <= 7 ? 2L : 0L;
        double upsRuntime = round1(54.0 - 20.0 * progressFrac);
        boolean brownout = (dayOffsetFromEnd <= 28 && dayOffsetFromEnd > 0 && dayOffsetFromEnd % 4 == 1 && hourUtc == 15)
                || (dayOffsetFromEnd > 28 && dayOffsetFromEnd % 35 == 3 && hourUtc == 16);
        boolean burst = isCorrelatedBurst(dayOffsetFromEnd, hourUtc);
        double diskPct = round1(24.0 + 54.0 * progressFrac);
        long diskTotal = 1_000_000_000_000L;
        long diskUsed = Math.round((diskPct / 100.0) * diskTotal);

        sb.append(String.format(Locale.ROOT,
                "{\"bucketHourEpochSec\":%d,\"bucketHourUtc\":\"%s\",\"osFamily\":\"Ubuntu 24.04 LTS\",\"ssdModel\":\"Enterprise NVMe PM9A3\"," +
                "\"nvmeWearPctUsed\":%.1f,\"nvmeAvailableSparePct\":%.1f,\"nvmeMediaErrors\":%d,\"nvmeUnsafeShutdowns\":%d," +
                "\"nvmeTempCMax\":%.1f,\"nvmeProjectedEnduranceYrs\":%.2f,\"usbBackupWearPctUsed\":%.1f,\"hoursSinceVerifiedBackup\":%.1f,\"backupEnabled\":true," +
                "\"diskUsedPct\":%.1f,\"diskUsedBytes\":%d,\"diskTotalBytes\":%d," +
                "\"cpuTempCMax\":%.1f,\"cpuThermalThrottleDelta\":0,\"cpuThermalThrottleCount\":0," +
                "\"nicLinkSpeedMbps\":1000,\"nicRxTxErrorsDelta\":%d,\"nicRxDroppedDelta\":%d,\"nicCarrierChangesDelta\":%d," +
                "\"ntpMaxOffsetMs\":%.2f,\"ntpSynced\":true,\"tlsCertDaysRemaining\":%d," +
                "\"upsStatus\":\"%s\",\"upsOnBatteryEvents\":%d,\"upsBrownoutCount\":%d,\"upsReplaceBattery\":%s," +
                "\"upsFullChargeRuntimeMin\":%.1f,\"upsInputVoltageMin\":%.1f," +
                "\"uffSmbErrorCount\":0,\"uffSmbLatencyP95Ms\":%.1f,\"tunnelDisconnectCount\":0," +
                "\"jvmHeapUsedPct\":%.1f,\"jvmGcPauseMs\":%d,\"activeThreads\":%d}",
                bucketHourEpochSec, bucketHourUtc,
                nvmeWear, nvmeSpare, nvmeMediaErr, (long) Math.floor(1 + 9 * progressFrac),
                round1(38.0 + 8.0 * progressFrac + (hourUtc >= 14 && hourUtc <= 18 ? 4.0 : 0.0)),
                nvmeEndurance, round1(1.0 + 24.0 * progressFrac), round1((hourUtc % 24) + 0.4),
                diskPct, diskUsed, diskTotal,
                round1(49.0 + (hourUtc >= 14 && hourUtc <= 18 ? 9.0 : 0.0) + rng.nextDouble() * 4.0),
                burst ? 14 : 0, burst ? 42 : 0, burst ? 1 : 0,
                round2(1.1 + rng.nextDouble() * 1.8), Math.max(15, 365 - ((3650 - dayOffsetFromEnd) % 330)),
                brownout ? "ON_BATTERY" : "ONLINE", brownout ? 1 : 0, brownout ? 1 : 0,
                dayOffsetFromEnd <= 7 ? "true" : "false",
                upsRuntime, brownout ? round1(99.5 + rng.nextDouble() * 4.0) : round1(119.2 + rng.nextDouble() * 1.5),
                round1(18.0 + rng.nextDouble() * 12.0),
                round1(38.0 + rng.nextDouble() * 12.0), Math.round(14 + rng.nextDouble() * 18), Math.round(92 + rng.nextDouble() * 16)));
    }

    private static void writeAnnotations(Path path, long endEpochSec, int totalDays) throws IOException {
        long lane07Cal = endEpochSec - Math.min(Math.max(1, totalDays - 1), 14) * 86400L + 14 * 3600L;
        long lane19Clean = endEpochSec - Math.min(Math.max(1, totalDays - 1), 12) * 86400L + 11 * 3600L;
        long netFix = endEpochSec - Math.min(Math.max(1, totalDays - 1), 2) * 86400L + 16 * 3600L;
        long upsCheck = endEpochSec - Math.min(Math.max(1, totalDays - 1), 9) * 86400L + 15 * 3600L;

        String json = String.format(Locale.ROOT,
                "{\n" +
                "  \"schemaVersion\": 1,\n" +
                "  \"updatedAt\": \"%s\",\n" +
                "  \"annotations\": [\n" +
                "    {\"annotationId\":\"00000000-0000-4100-8000-000000000007\",\"scopeType\":\"LANE\",\"targetUid\":\"urn:osh:system:lane:lane-07\",\"targetLabel\":\"Lane07\",\"serviceTimeUtc\":\"%s\",\"category\":\"CALIBRATION\",\"summary\":\"Aligned Lane07 g2/g4 via MCA8000D after cabinet door maintenance; baseline offset recovered\",\"author\":\"maintenance-tech\",\"linkedIndicatorIds\":[]},\n" +
                "    {\"annotationId\":\"00000000-0000-4100-8000-000000000019\",\"scopeType\":\"LANE\",\"targetUid\":\"urn:osh:system:lane:lane-19\",\"targetLabel\":\"Lane19\",\"serviceTimeUtc\":\"%s\",\"category\":\"CLEANING_ALIGNMENT\",\"summary\":\"Cleaned exit break-beam optics and scheduled Lane19 tamper reed switch replacement\",\"author\":\"maintenance-tech\",\"linkedIndicatorIds\":[]},\n" +
                "    {\"annotationId\":\"00000000-0000-4100-8000-000000000101\",\"scopeType\":\"NETWORK\",\"targetUid\":\"network:east-switch\",\"targetLabel\":\"East Gate Field Switch\",\"serviceTimeUtc\":\"%s\",\"category\":\"NETWORK_FIX\",\"summary\":\"Reseated fiber SFP uplink after correlated 5-lane dropout burst on Lanes 01-05\",\"author\":\"maintenance-tech\",\"linkedIndicatorIds\":[]},\n" +
                "    {\"annotationId\":\"00000000-0000-4100-8000-000000000201\",\"scopeType\":\"HOST\",\"targetUid\":\"host:local\",\"targetLabel\":\"OSCAR Host & UPS\",\"serviceTimeUtc\":\"%s\",\"category\":\"HARDWARE_REPLACE\",\"summary\":\"Logged UPS battery runtime decay inspection and NVMe SMART wear trend review\",\"author\":\"maintenance-tech\",\"linkedIndicatorIds\":[]}\n" +
                "  ]\n" +
                "}\n",
                Instant.ofEpochSecond(endEpochSec),
                Instant.ofEpochSecond(lane07Cal),
                Instant.ofEpochSecond(lane19Clean),
                Instant.ofEpochSecond(netFix),
                Instant.ofEpochSecond(upsCheck));
        writeUtf8Atomic0600(path, json);
    }

    private static String tickJson(String ts, String category, String severity) {
        return "{\"timestampUtc\":\"" + ts + "\",\"category\":\"" + category + "\",\"severity\":\"" + severity + "\"}";
    }

    private static void writeGzipAtomic0600(Path target, String ndjson) throws IOException {
        Path tmp = target.resolveSibling(target.getFileName().toString() + ".partial-" + System.nanoTime());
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
        Path tmp = target.resolveSibling(target.getFileName().toString() + ".partial-" + System.nanoTime());
        try {
            Files.writeString(tmp, content, StandardCharsets.UTF_8);
            applyOwnerRw(tmp);
            moveAtomic(tmp, target);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    private static void applyOwnerRw(Path p) {
        try {
            Files.setPosixFilePermissions(p, OWNER_RW);
        } catch (UnsupportedOperationException | IOException ignored) {
        }
    }

    private static void moveAtomic(Path src, Path dst) throws IOException {
        try {
            Files.move(src, dst, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(src, dst, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static double round3(double v) {
        return Math.round(v * 1000.0) / 1000.0;
    }
}
