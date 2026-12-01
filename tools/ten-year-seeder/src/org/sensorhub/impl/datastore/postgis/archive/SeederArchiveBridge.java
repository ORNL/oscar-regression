package org.sensorhub.impl.datastore.postgis.archive;

import org.sensorhub.api.common.BigId;
import org.sensorhub.impl.datastore.postgis.builder.filter.JsonCqlEvaluator;

import java.util.Map;

/**
 * Package-local bridge allowing the test-only ten-year dataset seeder to invoke
 * OSCAR's exact production {@link ArchiveStreamStatsAccumulator},
 * {@link ProjectedEventColumns}, {@link OcrBloomFilter}, and {@link BigId}
 * encoders without duplicating or diverging from production contracts.
 */
public final class SeederArchiveBridge {

    private SeederArchiveBridge() {}

    public static String encodeObsId(int idScope, long idValue) {
        return BigId.toString32(BigId.fromLong(idScope, idValue));
    }

    public static int computeSummaryMask(String resultJson) {
        return JsonCqlEvaluator.computeSummaryMask(resultJson);
    }

    public record Projected(
            String ocrNorm,
            String occObsId,
            String eventId,
            Integer adjCode,
            Integer adjCount,
            Boolean gammaAlarm,
            Boolean neutronAlarm,
            Double maxGamma,
            Double maxNeutron) {}

    public static Projected extractProjected(String resultJson) {
        ProjectedEventColumns p = ProjectedEventColumns.extract(resultJson);
        return new Projected(
                p.ocrNorm(),
                p.occObsId(),
                p.eventId(),
                p.adjCode(),
                p.adjCount(),
                p.gammaAlarm(),
                p.neutronAlarm(),
                p.maxGamma(),
                p.maxNeutron());
    }

    public static final class StreamAccumulator {
        private final ArchiveStreamStatsAccumulator delegate = new ArchiveStreamStatsAccumulator();

        public int observe(long obsId, String resultJson, Map<String, Long> eventLocators, boolean trackOcr) {
            return delegate.observeRow(obsId, resultJson, eventLocators, trackOcr);
        }

        public ArchiveCatalog.StreamSummaryCounters finish() {
            return delegate.finish();
        }
    }
}
