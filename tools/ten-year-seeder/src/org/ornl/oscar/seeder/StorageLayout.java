package org.ornl.oscar.seeder;

import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.Objects;

/**
 * Storage geometry selector for the 10-year operational dataset seeder.
 *
 * <p>{@link #SHARDED_V44} (default for OSCAR {@code v4.4.0+}) writes:
 * <ul>
 *   <li>{@code retained-media/v2/events/YYYY/MM/<encEvent>/<encLane>/<encCam>/}
 *       (collapsing legacy {@code lanes/} and {@code cameras/} wrappers for 40% fewer per-set inodes)</li>
 *   <li>{@code YYYY/MM/} sharded {@code dailyfiles/}, {@code adjudication/}, and {@code reports/} buckets</li>
 *   <li>256-way hex-sharded {@code retained-media/v1/catalog-queue/items/00..ff/} and
 *       {@code retained-media/v1/pressure-queue/items/00..ff/} when media queues are seeded</li>
 * </ul>
 *
 * <p>{@link #LEGACY_V1} preserves pre-4.4 flat bucket files and {@code retained-media/v1/events/}
 * geometry for backward-compatibility and dual-read upgrade testing.</p>
 */
public enum StorageLayout {
    SHARDED_V44("v4.4"),
    LEGACY_V1("legacy");

    public static final String RETAINED_MEDIA_V1_EVENTS_PREFIX = "retained-media/v1/events/";
    public static final String RETAINED_MEDIA_V2_EVENTS_PREFIX = "retained-media/v2/events/";
    public static final String CATALOG_QUEUE_ITEM_PREFIX = "retained-media/v1/catalog-queue/items/";
    public static final String PRESSURE_QUEUE_ITEM_PREFIX = "retained-media/v1/pressure-queue/items/";

    private final String cliName;

    StorageLayout(String cliName) {
        this.cliName = cliName;
    }

    public String cliName() {
        return cliName;
    }

    public boolean isShardedV44() {
        return this == SHARDED_V44;
    }

    public static StorageLayout parse(String raw) {
        if (raw == null || raw.isBlank()) {
            return SHARDED_V44;
        }
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "v4.4", "v4.4.0", "4.4", "4.4.0", "v2", "sharded", "gelato" -> SHARDED_V44;
            case "legacy", "v1", "flat", "pre-4.4" -> LEGACY_V1;
            default -> throw new IllegalArgumentException(
                    "Unsupported --storage-layout value '" + raw + "' (expected v4.4 or legacy)");
        };
    }

    public static String yearMonthSegment(LocalDate date) {
        Objects.requireNonNull(date, "date");
        return String.format(Locale.ROOT, "%04d/%02d", date.getYear(), date.getMonthValue());
    }

    public static String yearMonthSegment(Instant timestamp) {
        Objects.requireNonNull(timestamp, "timestamp");
        YearMonth ym = YearMonth.from(timestamp.atZone(ZoneOffset.UTC));
        return String.format(Locale.ROOT, "%04d/%02d", ym.getYear(), ym.getMonthValue());
    }

    public static String queueShardHex(long sequence) {
        if (sequence < 0) {
            throw new IllegalArgumentException("Queue sequence must not be negative: " + sequence);
        }
        return String.format(Locale.ROOT, "%02x", (int) (sequence & 0xFFL));
    }

    /** Resolves a bucket object file path inside {@code bucketRoot} for the given UTC date. */
    public Path bucketObjectPath(Path bucketRoot, LocalDate date, String fileName) {
        Objects.requireNonNull(bucketRoot, "bucketRoot");
        Objects.requireNonNull(date, "date");
        Objects.requireNonNull(fileName, "fileName");
        if (this == SHARDED_V44) {
            return bucketRoot
                    .resolve(String.format(Locale.ROOT, "%04d", date.getYear()))
                    .resolve(String.format(Locale.ROOT, "%02d", date.getMonthValue()))
                    .resolve(fileName);
        }
        return bucketRoot.resolve(fileName);
    }

    /** Formats a bucket-prefixed relative reference (e.g. {@code adjudication/2026/12/file.n42}). */
    public String bucketRelativeKey(String bucketName, LocalDate date, String fileName) {
        Objects.requireNonNull(bucketName, "bucketName");
        Objects.requireNonNull(date, "date");
        Objects.requireNonNull(fileName, "fileName");
        if (this == SHARDED_V44) {
            return bucketName + "/" + yearMonthSegment(date) + "/" + fileName;
        }
        return bucketName + "/" + fileName;
    }

    /** Returns the retained-media object key prefix (relative to the {@code videos} bucket) ending in {@code /}. */
    public String retainedMediaRelativePrefix(
            Instant createdAt,
            String encodedEventId,
            String encodedLaneUid,
            String encodedCameraUid) {
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(encodedEventId, "encodedEventId");
        Objects.requireNonNull(encodedLaneUid, "encodedLaneUid");
        Objects.requireNonNull(encodedCameraUid, "encodedCameraUid");
        if (this == SHARDED_V44) {
            return RETAINED_MEDIA_V2_EVENTS_PREFIX + yearMonthSegment(createdAt) + "/"
                    + encodedEventId + "/" + encodedLaneUid + "/" + encodedCameraUid + "/";
        }
        return RETAINED_MEDIA_V1_EVENTS_PREFIX + encodedEventId
                + "/lanes/" + encodedLaneUid + "/cameras/" + encodedCameraUid + "/";
    }

    /** Resolves the retained-media set directory inside the {@code videos} bucket root. */
    public Path retainedMediaSetDir(
            Path videosBucketRoot,
            Instant createdAt,
            String encodedEventId,
            String encodedLaneUid,
            String encodedCameraUid) {
        Objects.requireNonNull(videosBucketRoot, "videosBucketRoot");
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(encodedEventId, "encodedEventId");
        Objects.requireNonNull(encodedLaneUid, "encodedLaneUid");
        Objects.requireNonNull(encodedCameraUid, "encodedCameraUid");
        if (this == SHARDED_V44) {
            YearMonth ym = YearMonth.from(createdAt.atZone(ZoneOffset.UTC));
            return videosBucketRoot
                    .resolve("retained-media")
                    .resolve("v2")
                    .resolve("events")
                    .resolve(String.format(Locale.ROOT, "%04d", ym.getYear()))
                    .resolve(String.format(Locale.ROOT, "%02d", ym.getMonthValue()))
                    .resolve(encodedEventId)
                    .resolve(encodedLaneUid)
                    .resolve(encodedCameraUid);
        }
        return videosBucketRoot
                .resolve("retained-media")
                .resolve("v1")
                .resolve("events")
                .resolve(encodedEventId)
                .resolve("lanes")
                .resolve(encodedLaneUid)
                .resolve("cameras")
                .resolve(encodedCameraUid);
    }

    /** Returns the retained-media events root prefix recorded in deletion audit ledger rows. */
    public String retainedMediaEventsRootPrefix() {
        return this == SHARDED_V44 ? RETAINED_MEDIA_V2_EVENTS_PREFIX : RETAINED_MEDIA_V1_EVENTS_PREFIX;
    }

    /** Resolves a catalog-queue item path under the {@code videos} bucket root. */
    public Path catalogQueueItemPath(Path videosBucketRoot, long sequence) {
        Objects.requireNonNull(videosBucketRoot, "videosBucketRoot");
        String fileName = String.format(Locale.ROOT, "%019d.json", sequence);
        Path base = videosBucketRoot.resolve(CATALOG_QUEUE_ITEM_PREFIX);
        return this == SHARDED_V44
                ? base.resolve(queueShardHex(sequence)).resolve(fileName)
                : base.resolve(fileName);
    }

    /** Resolves a pressure-queue item path under the {@code videos} bucket root. */
    public Path pressureQueueItemPath(Path videosBucketRoot, long sequence) {
        Objects.requireNonNull(videosBucketRoot, "videosBucketRoot");
        String fileName = String.format(Locale.ROOT, "%019d.json", sequence);
        Path base = videosBucketRoot.resolve(PRESSURE_QUEUE_ITEM_PREFIX);
        return this == SHARDED_V44
                ? base.resolve(queueShardHex(sequence)).resolve(fileName)
                : base.resolve(fileName);
    }
}
