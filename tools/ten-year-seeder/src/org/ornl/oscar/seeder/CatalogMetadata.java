package org.ornl.oscar.seeder;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * Loads live OSCAR PostgreSQL metadata ({@code obs_datastreams}, {@code cmd_commandstreams},
 * {@code foi}, {@code sys}, {@code oscar_archive_schema_blob}) so the seeder uses exact
 * production IDs, UIDs, and schema snapshots without hardcoding any stream IDs.
 */
public final class CatalogMetadata {

    public static final int ID_SCOPE = 4;
    public static final String STORE_KEY = "obs";
    public static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
    public static final Gson PRETTY_GSON = new GsonBuilder().disableHtmlEscaping().setPrettyPrinting().create();

    private static final Pattern LANE_NUM_PATTERN = Pattern.compile("lane-(\\d{2})");

    public record DataStreamMeta(long id, String outputName, String systemUid, int laneNum, String rawJson, String schemaSha256) {}

    public final Map<Long, DataStreamMeta> byId = new HashMap<>();
    // lane (1..50) -> outputName -> datastreamId
    public final Map<Integer, Map<String, Long>> laneStreams = new HashMap<>();
    // lane (1..50) -> camera connectionStatus datastreamId
    public final Map<Integer, Long> laneCameraConnStream = new HashMap<>();
    // lane (1..50) -> foi_id
    public final Map<Integer, Long> laneFoiId = new HashMap<>();
    // lane (1..50) -> adjudicationControl commandstreamid
    public final Map<Integer, Long> laneAdjCmdStream = new HashMap<>();
    // lane (1..50) -> camera UID (cam 0)
    public final Map<Integer, String> laneCam0Uid = new HashMap<>();

    public long siteStatsStreamId = -1;
    public long mobileRs350LocId = 2001;
    public long mobileRs350FgId = 2002;
    public long mobileRs350BgId = 2003;
    public long mobileKromekLocId = 2004;
    public long mobileKromekRadId = 2005;

    // 5 phased fleet revisions -> stream_set_id in oscar_archive_stream_set + cached gzipped schemas sidecar bytes
    public final Map<Integer, Integer> telemetryStreamSetIdByRevision = new HashMap<>();
    public final Map<Integer, List<Long>> telemetryStreamIdsByRevision = new HashMap<>();
    public final Map<Integer, byte[]> telemetrySchemasGzByRevision = new HashMap<>();
    public final Map<Integer, String> telemetrySchemasGzShaByRevision = new HashMap<>();

    public static CatalogMetadata load(String pgUrl, String pgUser, String pgPass) throws Exception {
        CatalogMetadata meta = new CatalogMetadata();
        try (Connection c = DriverManager.getConnection(pgUrl, pgUser, pgPass);
             Statement st = c.createStatement()) {
            st.execute("SET search_path TO oscar, public");

            // 1. Load FOIs
            try (ResultSet rs = st.executeQuery("SELECT id, data::text FROM foi")) {
                while (rs.next()) {
                    long id = rs.getLong(1);
                    String txt = rs.getString(2);
                    int lane = extractLaneNum(txt);
                    if (lane >= 1 && lane <= 50) {
                        meta.laneFoiId.put(lane, id);
                    }
                }
            }

            // 2. Load adjudication commandstreams
            try (ResultSet rs = st.executeQuery(
                    "SELECT id, data->>'controlInputName', data->'system@id'->>'uniqueID' FROM cmd_commandstreams")) {
                while (rs.next()) {
                    long id = rs.getLong(1);
                    String inputName = rs.getString(2);
                    String sysUid = rs.getString(3);
                    if ("adjudicationControl".equals(inputName) && sysUid != null) {
                        int lane = extractLaneNum(sysUid);
                        if (lane >= 1 && lane <= 50) {
                            meta.laneAdjCmdStream.put(lane, id);
                        }
                    }
                }
            }

            // 3. Load obs_datastreams and ensure every datastream JSON exists in oscar_archive_schema_blob
            Map<String, String> blobsToInsert = new LinkedHashMap<>();
            try (ResultSet rs = st.executeQuery("SELECT id, data::text FROM obs_datastreams ORDER BY id")) {
                while (rs.next()) {
                    long id = rs.getLong(1);
                    String rawJson = rs.getString(2);
                    JsonObject obj = JsonParser.parseString(rawJson).getAsJsonObject();
                    String outputName = str(obj, "outputName");
                    String sysUid = "";
                    JsonElement sysEl = obj.get("system@id");
                    if (sysEl != null && sysEl.isJsonObject()) {
                        sysUid = str(sysEl.getAsJsonObject(), "uniqueID");
                    }
                    int lane = extractLaneNum(sysUid);
                    String sha = sha256Hex(rawJson);
                    blobsToInsert.put(sha, rawJson);

                    DataStreamMeta dm = new DataStreamMeta(id, outputName, sysUid, lane, rawJson, sha);
                    meta.byId.put(id, dm);

                    if ("siteStatistics".equals(outputName)) {
                        meta.siteStatsStreamId = id;
                    } else if (lane >= 1 && lane <= 50) {
                        if (sysUid.contains(":ffmpeg:")) {
                            if (sysUid.endsWith(":0")) {
                                meta.laneCam0Uid.put(lane, sysUid);
                                if ("connectionStatus".equals(outputName)) {
                                    meta.laneCameraConnStream.put(lane, id);
                                }
                            }
                        } else {
                            meta.laneStreams.computeIfAbsent(lane, k -> new HashMap<>()).put(outputName, id);
                        }
                    }
                }
            }

            // Upsert any newly registered datastream schemas (e.g. mobile RS-350 / Kromek) into oscar_archive_schema_blob
            try (PreparedStatement ps = c.prepareStatement(
                    "INSERT INTO oscar_archive_schema_blob(schema_sha256, schema_json) VALUES (?, ?::jsonb) ON CONFLICT DO NOTHING")) {
                for (Map.Entry<String, String> e : blobsToInsert.entrySet()) {
                    ps.setString(1, e.getKey());
                    ps.setString(2, e.getValue());
                    ps.addBatch();
                }
                ps.executeBatch();
            }

            // 4. Register 5 phased RAW_TELEMETRY stream-set revisions in oscar_archive_stream_set
            String[] telOutputs = {"gammaCounts", "gammaThreshold", "neutronCounts", "connectionStatus", "occupancyStatus", "emlScanContextual"};
            for (int rev = 1; rev <= 5; rev++) {
                int maxLane = (rev == 1) ? 35 : 50;
                boolean includeMobile = (rev >= 3);
                TreeMap<Long, String> sorted = new TreeMap<>();
                for (int lane = 1; lane <= maxLane; lane++) {
                    Map<String, Long> m = meta.laneStreams.getOrDefault(lane, Map.of());
                    for (String out : telOutputs) {
                        Long dsId = m.get(out);
                        if (dsId != null) {
                            sorted.put(dsId, meta.byId.get(dsId).schemaSha256());
                        }
                    }
                    Long camConn = meta.laneCameraConnStream.get(lane);
                    if (camConn != null) {
                        sorted.put(camConn, meta.byId.get(camConn).schemaSha256());
                    }
                }
                if (includeMobile) {
                    long[] mobIds = {meta.mobileRs350LocId, meta.mobileRs350FgId, meta.mobileRs350BgId,
                            meta.mobileKromekLocId, meta.mobileKromekRadId};
                    for (long mid : mobIds) {
                        DataStreamMeta dm = meta.byId.get(mid);
                        if (dm != null) sorted.put(mid, dm.schemaSha256());
                    }
                }
                // For rev 4 & 5, include speed/setupGamma on refreshed & study lanes so stream_set_sha256 genuinely evolves
                if (rev >= 4) {
                    for (int lane : new int[]{1, 2, 3, 4, 14, 19, 28}) {
                        Long sp = meta.laneStreams.getOrDefault(lane, Map.of()).get("speed");
                        if (sp != null) sorted.put(sp, meta.byId.get(sp).schemaSha256());
                    }
                }
                if (rev >= 5) {
                    for (int lane : new int[]{14, 19, 28, 41}) {
                        Long sg = meta.laneStreams.getOrDefault(lane, Map.of()).get("setupGamma");
                        if (sg != null) sorted.put(sg, meta.byId.get(sg).schemaSha256());
                    }
                }

                List<Long> idList = new ArrayList<>(sorted.keySet());
                String[] shas = new String[idList.size()];
                StringBuilder canonical = new StringBuilder(idList.size() * 76);
                for (int i = 0; i < idList.size(); i++) {
                    long id = idList.get(i);
                    String sh = sorted.get(id);
                    shas[i] = sh;
                    canonical.append(id).append(':').append(sh).append('\n');
                }
                String setHash = sha256Hex(canonical.toString());

                int streamSetId;
                try (PreparedStatement ins = c.prepareStatement(
                        "INSERT INTO oscar_archive_stream_set(stream_set_sha256, datastream_ids, schema_sha256s) " +
                                "VALUES (?, ?::bigint[], ?::text[]) ON CONFLICT (stream_set_sha256) DO UPDATE SET stream_set_sha256=EXCLUDED.stream_set_sha256 RETURNING id")) {
                    ins.setString(1, setHash);
                    java.sql.Array idArr = c.createArrayOf("bigint", idList.toArray(new Long[0]));
                    java.sql.Array shaArr = c.createArrayOf("text", shas);
                    try {
                        ins.setArray(2, idArr);
                        ins.setArray(3, shaArr);
                        try (ResultSet rs = ins.executeQuery()) {
                            rs.next();
                            streamSetId = rs.getInt(1);
                        }
                    } finally {
                        idArr.free();
                        shaArr.free();
                    }
                }

                byte[] gz = buildSchemasGz(meta, idList);
                meta.telemetryStreamSetIdByRevision.put(rev, streamSetId);
                meta.telemetryStreamIdsByRevision.put(rev, Collections.unmodifiableList(idList));
                meta.telemetrySchemasGzByRevision.put(rev, gz);
                meta.telemetrySchemasGzShaByRevision.put(rev, sha256Hex(gz));
            }
        }
        return meta;
    }

    public static byte[] buildSchemasGz(CatalogMetadata meta, List<Long> dsIds) throws IOException {
        List<Long> sorted = new ArrayList<>(dsIds);
        Collections.sort(sorted);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("format", "oscar-datastream-schema-snapshot");
        root.put("version", 1);
        List<Map<String, Object>> schemas = new ArrayList<>(sorted.size());
        for (long id : sorted) {
            DataStreamMeta dm = meta.byId.get(id);
            if (dm == null) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("dataStreamId", id);
            item.put("json", dm.rawJson());
            schemas.add(item);
        }
        root.put("schemas", schemas);
        byte[] jsonBytes = PRETTY_GSON.toJson(root).getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream baos = new ByteArrayOutputStream(Math.max(1024, jsonBytes.length / 4));
        try (GZIPOutputStream gz = new GZIPOutputStream(baos)) {
            gz.write(jsonBytes);
        }
        return baos.toByteArray();
    }

    public static byte[] buildManifestJson(
            int archiveVersion,
            UUID generationId,
            String profile,
            Instant windowStart,
            Instant windowEnd,
            String parquetRelPath,
            String parquetSha256,
            long parquetBytes,
            long rowCount,
            long minId,
            long maxId,
            List<Long> datastreamIds,
            String schemasRelPath,
            String schemasSha256,
            long schemasBytes,
            boolean isEventProfile,
            Instant createdAt) {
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
        root.put("idScope", ID_SCOPE);
        root.put("datastreamSchemaIds", sortedIds);

        Map<String, Object> dsSchemas = new LinkedHashMap<>();
        dsSchemas.put("compression", "gzip");
        dsSchemas.put("object", schemasRelPath);
        dsSchemas.put("sha256", schemasSha256);
        dsSchemas.put("bytes", schemasBytes);
        root.put("datastreamSchemas", dsSchemas);

        List<String> cols = new ArrayList<>(List.of(
                "id_scope:INTEGER",
                "id_value:BIGINT",
                "datastream_scope:INTEGER",
                "datastream_id:BIGINT",
                "foi_scope:INTEGER?",
                "foi_id:BIGINT?",
                "phenomenon_time:TIMESTAMP",
                "result_time:TIMESTAMP",
                "result_json:VARCHAR",
                "archive_version:INTEGER",
                "profile:VARCHAR"
        ));
        if (isEventProfile && archiveVersion >= 2) {
            cols.addAll(List.of(
                    "ocr_norm:VARCHAR?",
                    "occ_obs_id:VARCHAR?",
                    "event_id:VARCHAR?",
                    "adj_code:INTEGER?",
                    "adj_count:INTEGER?",
                    "gamma_alarm:BOOLEAN?",
                    "neutron_alarm:BOOLEAN?",
                    "max_gamma:DOUBLE?",
                    "max_neutron:DOUBLE?"
            ));
        }
        root.put("columns", cols);
        root.put("sort", List.of("datastream_id", "phenomenon_time", "result_time", "id_value"));
        root.put("compression", "zstd");
        root.put("createdAt", createdAt.toString());
        return PRETTY_GSON.toJson(root).getBytes(StandardCharsets.UTF_8);
    }

    public static String sha256Hex(String s) {
        return sha256Hex(s.getBytes(StandardCharsets.UTF_8));
    }

    public static String sha256Hex(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String sha256File(Path path) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[65536];
            try (var in = Files.newInputStream(path)) {
                int r;
                while ((r = in.read(buf)) != -1) {
                    md.update(buf, 0, r);
                }
            }
            return HexFormat.of().formatHex(md.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String laneUid(int lane) {
        return String.format("urn:osh:system:lane:lane-%02d", lane);
    }

    /** Matches DailyFileJournalService's deterministic lane filename slug: lane-NN-<sha256[:12]>. */
    public static String dailyFileLaneSlug(int lane) {
        String uid = laneUid(lane);
        String hash = sha256Hex(uid).substring(0, 12);
        return String.format("lane-%02d-%s", lane, hash);
    }

    public static String pgCopyEscape(String s) {
        if (s == null) return "\\N";
        StringBuilder sb = new StringBuilder(s.length() + 16);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\' -> sb.append("\\\\");
                case '\t' -> sb.append("\\t");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                default -> sb.append(c);
            }
        }
        return sb.toString();
    }

    public static String pgByteaHex(byte[] bytes) {
        if (bytes == null) return "\\N";
        return "\\\\x" + HexFormat.of().formatHex(bytes);
    }

    private static int extractLaneNum(String s) {
        if (s == null) return -1;
        Matcher m = LANE_NUM_PATTERN.matcher(s.toLowerCase());
        if (m.find()) {
            return Integer.parseInt(m.group(1));
        }
        return -1;
    }

    private static String str(JsonObject obj, String key) {
        JsonElement el = obj.get(key);
        return (el != null && el.isJsonPrimitive()) ? el.getAsString() : "";
    }
}
