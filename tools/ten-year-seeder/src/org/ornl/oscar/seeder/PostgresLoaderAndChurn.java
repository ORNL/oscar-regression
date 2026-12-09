package org.ornl.oscar.seeder;

import org.postgresql.PGConnection;
import org.postgresql.copy.CopyManager;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Locale;

/**
 * Stage 5: High-speed PostgreSQL 19 {@code COPY} loader, catalog finalizer,
 * sequence advancer (past the 32-bit {@code Integer.MAX_VALUE} cliff to >31B),
 * and real {@code osg_*} system-catalog DDL churn + MVCC simulator.
 */
public final class PostgresLoaderAndChurn {

    /**
     * Constant-size (~32 KiB) PostgreSQL 19 BRIN index DDL on {@code commandstatus.reporttime}
     * matching {@code QueryBuilderCommandStatusStore.createReportTimeBrinIndexQuery()} (ORNL/oscar#259).
     */
    public static final String COMMANDSTATUS_REPORTTIME_BRIN_INDEX_DDL =
            "CREATE INDEX IF NOT EXISTS commandstatus_reporttime_brin_idx "
            + "ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range = 32)";

    private PostgresLoaderAndChurn() {}

    public static void loadAndFinalize(
            String pgUrl,
            String pgUser,
            String pgPass,
            Path tsvDir,
            int ddlChurnCycles) throws Exception {
        long t0 = System.currentTimeMillis();
        try (Connection c = DriverManager.getConnection(pgUrl, pgUser, pgPass)) {
            c.setAutoCommit(false);
            try (Statement st = c.createStatement()) {
                st.execute("SET search_path TO oscar, public");
                st.execute("SET synchronous_commit = off");
                st.execute("SET session_replication_role = replica"); // Skip per-row triggers during bulk COPY
            }

            CopyManager cm = c.unwrap(PGConnection.class).getCopyAPI();

            // 1. Jobs & Generations (Events + Telemetry)
            copyIfPresent(cm, tsvDir.resolve("ev_jobs.tsv"),
                    "COPY oscar.oscar_archive_job (id, store_key, id_scope, profile, window_start, window_end, revision, state, attempt, error, created_at, updated_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_jobs.tsv"),
                    "COPY oscar.oscar_archive_job (id, store_key, id_scope, profile, window_start, window_end, revision, state, attempt, error, created_at, updated_at) FROM STDIN");

            copyIfPresent(cm, tsvDir.resolve("ev_gens.tsv"),
                    "COPY oscar.oscar_archive_generation (id, job_id, store_key, id_scope, profile, window_start, window_end, state, object_path, manifest_path, sha256, row_count, min_id, max_id, parity_verified, activated_at, sealed_at, max_result_time, min_result_time, summary_backfill_flags, telemetry_stream_set_id, telemetry_summary_complete) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_gens.tsv"),
                    "COPY oscar.oscar_archive_generation (id, job_id, store_key, id_scope, profile, window_start, window_end, state, object_path, manifest_path, sha256, row_count, min_id, max_id, parity_verified, activated_at, sealed_at, max_result_time, min_result_time, summary_backfill_flags, telemetry_stream_set_id, telemetry_summary_complete) FROM STDIN");

            // 2. Archive objects, ID blocks, verifications
            copyIfPresent(cm, tsvDir.resolve("ev_objs.tsv"),
                    "COPY oscar.oscar_archive_object (generation_id, relative_path, kind, sha256, bytes, state) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_objs.tsv"),
                    "COPY oscar.oscar_archive_object (generation_id, relative_path, kind, sha256, bytes, state) FROM STDIN");

            copyIfPresent(cm, tsvDir.resolve("ev_idblocks.tsv"),
                    "COPY oscar.oscar_archive_id_block (generation_id, min_id, max_id) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_idblocks.tsv"),
                    "COPY oscar.oscar_archive_id_block (generation_id, min_id, max_id) FROM STDIN");

            copyIfPresent(cm, tsvDir.resolve("ev_vers.tsv"),
                    "COPY oscar.oscar_archive_verification (generation_id, verification_type, status, expected_rows, actual_rows, detail, verified_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_vers.tsv"),
                    "COPY oscar.oscar_archive_verification (generation_id, verification_type, status, expected_rows, actual_rows, detail, verified_at) FROM STDIN");

            // 3. Full event + sparse telemetry oscar_archive_schema
            String schemaCols = "(generation_id, datastream_id, schema_json, schema_sha256, summary_populated, summary_version, " +
                    "row_count, gamma_alarm_count, neutron_alarm_count, gamma_neutron_alarm_count, non_alarm_occupancy_count, " +
                    "gamma_true_count, neutron_true_count, any_alarm_count, unadjudicated_alarm_count, adjudicated_alarm_count, " +
                    "unadjudicated_gamma_alarm_count, unadjudicated_neutron_alarm_count, unadjudicated_gamma_neutron_alarm_count, " +
                    "adjudicated_gamma_alarm_count, adjudicated_neutron_alarm_count, adjudicated_gamma_neutron_alarm_count, " +
                    "gamma_high_fault_count, gamma_low_fault_count, neutron_fault_count, neutron_high_fault_count, " +
                    "extended_occupancy_fault_count, tamper_true_count, rs350_gamma_alarm_count, rs350_neutron_alarm_count, " +
                    "alarm_category_gamma_count, alarm_category_neutron_count, ocr_bloom, ocr_min_norm, ocr_max_norm, " +
                    "min_lat, max_lat, min_lon, max_lon)";
            copyIfPresent(cm, tsvDir.resolve("ev_schemas.tsv"), "COPY oscar.oscar_archive_schema " + schemaCols + " FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("tel_schemas.tsv"), "COPY oscar.oscar_archive_schema " + schemaCols + " FROM STDIN");

            // 4. Event locators, commands, commandstatus, overlays, holds, backups, deletions, mutable obs, latest
            copyIfPresent(cm, tsvDir.resolve("ev_locators.tsv"),
                    "COPY oscar.oscar_event_locator (store_key, id_scope, public_id, observation_id, generation_id, state, updated_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_cmds.tsv"),
                    "COPY oscar.cmd (id, commandstreamid, senderid, foiid, issuetime, status, error, params) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_cmdstatus.tsv"),
                    "COPY oscar.commandstatus (id, commandid, progress, reporttime, statuscode, executiontime, message, result) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_overlays.tsv"),
                    "COPY oscar.oscar_obs_overlay (store_key, id_scope, observation_id, generation_id, datastream_id, foi_id, phenomenon_time, result_time, result_json, schema_json, updated_at, schema_sha256, base_summary_mask, base_datastream_id, base_foi_id, base_generation_sha256) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_holds.tsv"),
                    "COPY oscar.oscar_retention_hold (id, store_key, id_scope, subject_type, subject_id, reason, created_by, created_at, released_at, released_by, resolution_mode) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("backup_epochs.tsv"),
                    "COPY oscar.oscar_backup_epoch (id, state, postgres_lsn, archive_generation_count, archive_generation_inventory_sha256, archive_generation_inventory_bytes, manifest_path, sha256, created_at, verified_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("deletion_plans.tsv"),
                    "COPY oscar.oscar_deletion_plan (id, store_key, id_scope, subject_type, subject_id, state, estimated_rows, estimated_bytes, hold_count, confirmation_hash, requested_by, confirmed_by, created_at, expires_at, confirmed_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("deletion_ledger.tsv"),
                    "COPY oscar.oscar_deletion_ledger (id, plan_id, store_key, id_scope, subject_type, subject_id, object_path, outcome, detail, recorded_at) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_mutable_obs.tsv"),
                    "COPY oscar.obs (id, datastreamid, foiid, phenomenontime, resulttime, result, archivegenerationid) FROM STDIN");
            copyIfPresent(cm, tsvDir.resolve("ev_latest.tsv"),
                    "COPY oscar.oscar_obs_latest (store_key, id_scope, datastream_id, generation_id, observation_id, foi_id, phenomenon_time, result_time, result_json, schema_json, profile, latest_lat, latest_lon, latest_alt, updated_at, schema_sha256) FROM STDIN");

            c.commit();
            System.out.printf(Locale.ROOT, "[PGLoad] Bulk COPY committed in %.1fs%n", (System.currentTimeMillis() - t0) / 1000.0);
        }
        finalizeAndChurn(pgUrl, pgUser, pgPass, ddlChurnCycles);
    }

    public static void finalizeAndChurn(
            String pgUrl,
            String pgUser,
            String pgPass,
            int ddlChurnCycles) throws Exception {
        long t0 = System.currentTimeMillis();
        try (Connection c = DriverManager.getConnection(pgUrl, pgUser, pgPass)) {
            c.setAutoCommit(false);
            // Re-enable normal trigger semantics and populate derived catalog metadata
            try (Statement st = c.createStatement()) {
                st.execute("SET search_path TO oscar, public");
                st.execute("SET session_replication_role = origin");

                // Populate oscar_archive_stream_catalog from both oscar_archive_schema and oscar_archive_stream_set
                System.out.println("[PGLoad] Populating oscar_archive_stream_catalog...");
                st.execute("TRUNCATE oscar.oscar_archive_stream_catalog");
                st.execute("INSERT INTO oscar.oscar_archive_stream_catalog (store_key, id_scope, datastream_id, min_window_start, max_window_end, has_telemetry_profile) " +
                        "WITH all_stream_windows AS ( " +
                        "  SELECT g.store_key, g.id_scope, s.datastream_id, g.window_start, g.window_end, " +
                        "         (g.profile IN ('RAW_TELEMETRY','DAILY_TELEMETRY')) AS is_tel " +
                        "  FROM oscar.oscar_archive_generation g " +
                        "  JOIN oscar.oscar_archive_schema s ON s.generation_id = g.id " +
                        "  WHERE g.state IN ('ACTIVE','SEALED') " +
                        "  UNION ALL " +
                        "  SELECT g.store_key, g.id_scope, unnest(ss.datastream_ids) AS datastream_id, g.window_start, g.window_end, true AS is_tel " +
                        "  FROM oscar.oscar_archive_generation g " +
                        "  JOIN oscar.oscar_archive_stream_set ss ON ss.id = g.telemetry_stream_set_id " +
                        "  WHERE g.state IN ('ACTIVE','SEALED') " +
                        ") " +
                        "SELECT store_key, id_scope, datastream_id, MIN(window_start), MAX(window_end), BOOL_OR(is_tel) " +
                        "FROM all_stream_windows GROUP BY store_key, id_scope, datastream_id");

                // Populate oscar_obs_latest for telemetry streams (schema-valid JSON per recordSchema)
                System.out.println("[PGLoad] Populating schema-valid telemetry oscar_obs_latest...");
                st.execute("INSERT INTO oscar.oscar_obs_latest " +
                        "(store_key, id_scope, datastream_id, generation_id, observation_id, foi_id, phenomenon_time, result_time, result_json, schema_json, profile, latest_lat, latest_lon, latest_alt, updated_at, schema_sha256) " +
                        "SELECT 'obs', 4, sc.datastream_id, latest_g.id, latest_g.max_id, NULL, " +
                        "       latest_g.window_end - interval '5 seconds', latest_g.window_end - interval '5 seconds', " +
                        "       CASE ds.data -> 'recordSchema' ->> 'name' " +
                        "         WHEN 'gammaCounts' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'alarmState', 'Background', 'gammaGrossCount', 118, " +
                        "           'gammaCount1', 31, 'gammaCount2', 29, 'gammaCount3', 30, 'gammaCount4', 28, " +
                        "           'gammaCountPerInterval1', 31, 'gammaCountPerInterval2', 29, 'gammaCountPerInterval3', 30, 'gammaCountPerInterval4', 28) " +
                        "         WHEN 'neutronCounts' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'alarmState', 'Background', 'neutronGrossCount', 3, " +
                        "           'neutronCount1', 1, 'neutronCount2', 1, 'neutronCount3', 1, 'neutronCount4', 0) " +
                        "         WHEN 'connectionStatus' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'isConnected', true) " +
                        "         WHEN 'gammaThreshold' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'latestGammaBackground', 118.0, 'nSigma', 7.0, 'sigma', 10.86, 'threshold', 194.04) " +
                        "         WHEN 'occupancyStatus' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'alarmState', 'Clear', 'isOccupied', false, " +
                        "           'occupancyStartTime', '1970-01-01T00:00:00Z', 'extendedOccupancyFault', false, 'extendedOccupancyThresholdMinutes', 15) " +
                        "         WHEN 'speed' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'speedKPH', 12.4, 'speedMPH', 7.7, 'speedTime', 2.4) " +
                        "         WHEN 'location' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'lat', 35.9277, 'lon', -84.3106, 'alt', 250.0) " +
                        "         WHEN 'foregroundReport' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'gammaGrossCount', 142, 'neutronGrossCount', 2, 'alarmCategoryCode', 'NORM', 'lat', 35.9277, 'lon', -84.3106) " +
                        "         WHEN 'backgroundReport' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'gammaGrossCount', 115, 'neutronGrossCount', 2) " +
                        "         WHEN 'KromekDetectorRadiometricsV1Report' THEN jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), " +
                        "           'gammaGrossCount', 110, 'neutronGrossCount', 1, 'alarmState', 'Background', 'lat', 35.9285, 'lon', -84.3095) " +
                        "         ELSE jsonb_build_object(" +
                        "           'samplingTime', to_char(latest_g.window_end - interval '5 seconds', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')) " +
                        "       END, " +
                        "       NULL, latest_g.profile, " +
                        "       CASE WHEN ds.data -> 'recordSchema' ->> 'name' IN ('location','foregroundReport','KromekDetectorRadiometricsV1Report') THEN 35.9277 ELSE NULL END, " +
                        "       CASE WHEN ds.data -> 'recordSchema' ->> 'name' IN ('location','foregroundReport','KromekDetectorRadiometricsV1Report') THEN -84.3106 ELSE NULL END, " +
                        "       CASE WHEN ds.data -> 'recordSchema' ->> 'name' = 'location' THEN 250.0 ELSE NULL END, " +
                        "       now(), sb.schema_sha256 " +
                        "FROM oscar.oscar_archive_stream_catalog sc " +
                        "JOIN LATERAL ( " +
                        "  SELECT g.id, g.max_id, g.window_end, g.profile " +
                        "  FROM oscar.oscar_archive_generation g " +
                        "  WHERE g.store_key = 'obs' AND g.id_scope = 4 AND g.state IN ('ACTIVE','SEALED') " +
                        "    AND g.profile = 'RAW_TELEMETRY' AND g.window_end <= sc.max_window_end " +
                        "  ORDER BY g.window_end DESC LIMIT 1 " +
                        ") latest_g ON true " +
                        "LEFT JOIN oscar.obs_datastreams ds ON ds.id = sc.datastream_id " +
                        "LEFT JOIN LATERAL ( " +
                        "  SELECT schema_sha256 FROM oscar.oscar_archive_schema_blob WHERE schema_json = ds.data LIMIT 1 " +
                        ") sb ON true " +
                        "WHERE sc.has_telemetry_profile = true " +
                        "ON CONFLICT (store_key, id_scope, datastream_id) DO NOTHING");

                // Synchronize obs_datastreams min/max phenomenon & result times
                System.out.println("[PGLoad] Updating obs_datastreams time ranges...");
                st.execute("UPDATE oscar.obs_datastreams d " +
                        "SET min_phenomenon_time = (sc.min_window_start AT TIME ZONE 'UTC'), " +
                        "    max_phenomenon_time = (sc.max_window_end AT TIME ZONE 'UTC'), " +
                        "    min_result_time = (sc.min_window_start AT TIME ZONE 'UTC'), " +
                        "    max_result_time = (sc.max_window_end AT TIME ZONE 'UTC') " +
                        "FROM oscar.oscar_archive_stream_catalog sc " +
                        "WHERE sc.datastream_id = d.id AND sc.store_key = 'obs' AND sc.id_scope = 4");

                // Synchronize oscar_mutable_stream_counts from ONLY oscar.obs
                st.execute("TRUNCATE oscar.oscar_mutable_stream_counts, oscar.oscar_mutable_stream_counts_delta");
                st.execute("INSERT INTO oscar.oscar_mutable_stream_counts (store_key, id_scope, datastream_id, total_rows, null_result_time_rows) " +
                        "SELECT 'obs', 4, datastreamid, count(*), count(*) FILTER (WHERE resulttime IS NULL) " +
                        "FROM ONLY oscar.obs GROUP BY datastreamid");

                // Advance all PostgreSQL sequences cleanly above seeded maxima.
                // Note: oscar.obs.id has no PG sequence; OscarTieredObsStore seeds its AtomicLong
                // directly from GREATEST(MAX(oscar.obs.id), MAX(oscar_archive_generation.max_id)),
                // which is already > 31,042,000,000 (> 14x 32-bit Integer.MAX_VALUE).
                System.out.println("[PGLoad] Advancing PostgreSQL catalog & command sequences...");
                st.execute("SELECT setval('oscar.sys_id_seq', GREATEST(100::bigint, COALESCE((SELECT max(id) FROM oscar.sys), 100) + 10))");
                st.execute("SELECT setval('oscar.foi_id_seq', GREATEST(100::bigint, COALESCE((SELECT max(id) FROM oscar.foi), 100) + 10))");
                st.execute("SELECT setval('oscar.obs_datastreams_id_seq', GREATEST(1000::bigint, COALESCE((SELECT max(id) FROM oscar.obs_datastreams), 1000) + 100))");
                st.execute("SELECT setval('oscar.cmd_commandstreams_id_seq', GREATEST(100::bigint, COALESCE((SELECT max(id) FROM oscar.cmd_commandstreams), 100) + 10))");
                st.execute("SELECT setval('oscar.oscar_archive_stream_set_id_seq', GREATEST(1::bigint, COALESCE((SELECT max(id) FROM oscar.oscar_archive_stream_set), 1) + 1))");
                st.execute("SELECT setval('oscar.cmd_id_seq', GREATEST(1000::bigint, COALESCE((SELECT max(id) FROM oscar.cmd), 1000) + 100))");
                st.execute("SELECT setval('oscar.commandstatus_id_seq', GREATEST(1000::bigint, COALESCE((SELECT max(id) FROM oscar.commandstatus), 1000) + 100))");
                st.execute("SELECT setval('oscar.oscar_deletion_ledger_id_seq', GREATEST(1::bigint, COALESCE((SELECT max(id) FROM oscar.oscar_deletion_ledger), 1) + 10))");

                c.commit();

                // Simulate realistic 10-year PostgreSQL system-catalog DDL churn (osg_* create + 7 indexes + NO INHERIT + DROP)
                if (ddlChurnCycles > 0) {
                    System.out.printf(Locale.ROOT, "[PGLoad] Replaying %,d real osg_* DDL partition create/index/detach/drop cycles...%n", ddlChurnCycles);
                    long tChurn = System.currentTimeMillis();
                    c.setAutoCommit(true);
                    for (int i = 0; i < ddlChurnCycles; i++) {
                        String tbl = "oscar.osg_churn_" + i;
                        st.execute("CREATE TABLE " + tbl + " (LIKE oscar.obs INCLUDING DEFAULTS)");
                        st.execute("ALTER TABLE " + tbl + " ADD PRIMARY KEY (id)");
                        st.execute("CREATE INDEX osg_c_ds_" + i + " ON " + tbl + " (datastreamid)");
                        st.execute("CREATE INDEX osg_c_pt_" + i + " ON " + tbl + " (phenomenontime)");
                        st.execute("CREATE INDEX osg_c_rt_" + i + " ON " + tbl + " (resulttime)");
                        st.execute("CREATE INDEX osg_c_foi_" + i + " ON " + tbl + " (foiid)");
                        st.execute("CREATE INDEX osg_c_ti_" + i + " ON " + tbl + " (phenomenontime ASC NULLS FIRST, id ASC)");
                        st.execute("CREATE UNIQUE INDEX osg_c_uq_" + i + " ON " + tbl + " (datastreamid, COALESCE(foiid, -1::bigint), phenomenontime, COALESCE(resulttime, '-infinity'::timestamp))");
                        st.execute("ALTER TABLE " + tbl + " INHERIT oscar.obs");
                        st.execute("ALTER TABLE " + tbl + " NO INHERIT oscar.obs");
                        st.execute("DROP TABLE " + tbl);
                        if ((i + 1) % 500 == 0) {
                            System.out.printf(Locale.ROOT, "[PGLoad] DDL churn %d/%d (%.1fs)%n",
                                    i + 1, ddlChurnCycles, (System.currentTimeMillis() - tChurn) / 1000.0);
                        }
                    }
                }

                // Realistic MVCC update churn on oscar_obs_overlay (without VACUUM FULL!)
                c.setAutoCommit(true);
                st.execute("UPDATE oscar.oscar_obs_overlay SET updated_at = updated_at + interval '1 second'");
                st.execute("UPDATE oscar.oscar_obs_overlay SET updated_at = updated_at + interval '1 second'");

                // Ensure OSCAR v4.4.0 constant-size (~32 KiB) BRIN index exists on commandstatus.reporttime (ORNL/oscar#259)
                System.out.println("[PGLoad] Ensuring constant-size BRIN index commandstatus_reporttime_brin_idx...");
                st.execute(COMMANDSTATUS_REPORTTIME_BRIN_INDEX_DDL);

                // ANALYZE all oscar tables so PostgreSQL 19 planner statistics reflect true Year-10 cardinality
                System.out.println("[PGLoad] Running ANALYZE across oscar schema...");
                st.execute("ANALYZE");

                // Print live Year-10 PostgreSQL size & catalog audit summary
                System.out.println("=== YEAR-10 POSTGRESQL 19 AUDIT SUMMARY ===");
                try (ResultSet rs = st.executeQuery(
                        "SELECT pg_size_pretty(pg_database_size('gis')) AS db_sz, " +
                        "       age(datfrozenxid) AS xid_age, " +
                        "       round(100.0 * age(datfrozenxid) / 2147483647.0, 4) AS xid_pct " +
                        "FROM pg_database WHERE datname = 'gis'")) {
                    if (rs.next()) {
                        System.out.printf(Locale.ROOT, "Database size: %s | XID age: %,d (%s%%)%n",
                                rs.getString(1), rs.getLong(2), rs.getString(3));
                    }
                }
                try (ResultSet rs = st.executeQuery(
                        "SELECT profile, count(*), sum(row_count) FROM oscar.oscar_archive_generation GROUP BY 1 ORDER BY 1")) {
                    while (rs.next()) {
                        System.out.printf(Locale.ROOT, "  %-18s gens=%,9d  rows=%,14d%n",
                                rs.getString(1), rs.getLong(2), rs.getLong(3));
                    }
                }
                try (ResultSet rs = st.executeQuery(
                        "SELECT c.relname, pg_size_pretty(pg_total_relation_size(c.oid)) AS total_sz, " +
                        "       pg_size_pretty(pg_indexes_size(c.oid)) AS idx_sz, COALESCE(s.n_live_tup, 0) " +
                        "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace " +
                        "LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid " +
                        "WHERE n.nspname = 'oscar' AND c.relkind = 'r' " +
                        "ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 15")) {
                    while (rs.next()) {
                        System.out.printf(Locale.ROOT, "  %-34s total=%-9s idx=%-9s live=%,12d%n",
                                rs.getString(1), rs.getString(2), rs.getString(3), rs.getLong(4));
                    }
                }
            }
        }
        System.out.printf(Locale.ROOT, "[PGLoad] Finished in %.1fs%n", (System.currentTimeMillis() - t0) / 1000.0);
    }

    private static void copyIfPresent(CopyManager cm, Path file, String copySql) throws IOException, SQLException {
        if (!Files.exists(file) || Files.size(file) == 0) {
            return;
        }
        long t0 = System.currentTimeMillis();
        try (BufferedReader r = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            long rows = cm.copyIn(copySql, r);
            System.out.printf(Locale.ROOT, "  COPY %-24s -> %,12d rows (%.2fs)%n",
                    file.getFileName(), rows, (System.currentTimeMillis() - t0) / 1000.0);
        }
    }
}
