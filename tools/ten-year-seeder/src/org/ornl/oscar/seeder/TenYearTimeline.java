package org.ornl.oscar.seeder;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * Deterministic 10-year operational physics, fault, siting, and phased-equipment
 * timeline for a 50-lane radiation portal monitor (RPM) port of entry spanning
 * 2016-12-01T00:00:00Z through 2026-12-01T00:00:00Z (3,652 calendar days,
 * including leap days 2020-02-29 & 2024-02-29, 20 DST transitions, and 10
 * year-end boundaries).
 */
public final class TenYearTimeline {

    public static final LocalDate START_DATE = LocalDate.of(2016, 12, 1);
    public static final LocalDate END_DATE_EXCLUSIVE = LocalDate.of(2026, 12, 1);
    public static final int TOTAL_DAYS = (int) ChronoUnit.DAYS.between(START_DATE, END_DATE_EXCLUSIVE); // 3652
    public static final Instant START_INSTANT = START_DATE.atStartOfDay().toInstant(ZoneOffset.UTC);
    public static final Instant END_INSTANT = END_DATE_EXCLUSIVE.atStartOfDay().toInstant(ZoneOffset.UTC);

    public static final int MAX_LANES = 50;

    // Phased equipment rollout milestones
    public static final LocalDate LEGACY_RAW_GATED_END = LocalDate.of(2016, 12, 8);   // First 7 days v1 RAW_GATED
    public static final LocalDate PHASE_50_LANES_OCR = LocalDate.of(2018, 12, 1);     // Year 3: 50 lanes + OCR + WebID/EML
    public static final LocalDate PHASE_MOBILE_DETECTORS = LocalDate.of(2020, 12, 1); // Year 5: RS-350 + Kromek D5 GPS patrols
    public static final LocalDate PHASE_CARGO_UFF_V1 = LocalDate.of(2022, 12, 1);     // Year 6: Cargo UFF Scanner 1 + X-ray shine
    public static final LocalDate PHASE_XRAY_SHIELDING = LocalDate.of(2023, 9, 1);    // Year 7: Shielding retrofit cuts shine 75%
    public static final LocalDate PHASE_CARGO_UFF_V2 = LocalDate.of(2024, 12, 1);     // Year 8: Cargo UFF Scanner 2 + detector refresh

    // Recurring operational containers (valid ISO 6346 check digits)
    public static final String[] FREQUENT_CONTAINERS = {
            "EGHU3972694", "SCFU8572724", "MSMU8421903", "APZU4819205", "CMAU6129481",
            "TCLU4091826", "MAEU7182934", "HLXU5291048", "OOLU6192845", "NYKU3847192",
            "CAIU9182736", "TRLU7391042", "GESU5182940", "PONU8192034", "SUDU4192837",
            "TEMU6291834", "UETU3192846", "YMLU8491023", "ZIMU5192038", "EITU1925035"
    };

    public record PmtDriftEpisode(int lane, LocalDate start, LocalDate end, double peakMultiplier, boolean resolvedAtEnd) {}
    public record FaultWindow(int lane, LocalDate start, LocalDate end, String kind, String description) {}
    public record PowerCutWindow(Instant start, Instant end, String cause) {}
    public record RainStormWindow(Instant start, Instant end, double gammaBoostMultiplier) {}
    public record RetentionDrill(int lane, LocalDate date, int hourUtc, String isotope, String scenario, boolean activeHold) {}

    public final List<PmtDriftEpisode> pmtDrifts;
    public final List<FaultWindow> tamperFaults;
    public final List<FaultWindow> extendedOccupancyFaults;
    public final List<FaultWindow> photoEyeChatterFaults;
    public final List<FaultWindow> he3NeutronFaults;
    public final List<FaultWindow> laneOutages;
    public final List<PowerCutWindow> powerCuts;
    public final List<RainStormWindow> rainStorms;
    public final List<RetentionDrill> escalationDrills;
    public final List<String> containerPool;

    // Baseline nominal gamma/neutron counts per lane (slight lane-to-lane siting variation)
    private final double[] baseGammaByLane = new double[MAX_LANES + 1];
    private final double[] baseNeutronByLane = new double[MAX_LANES + 1];

    public TenYearTimeline(long seed) {
        Random rng = new Random(seed);
        for (int lane = 1; lane <= MAX_LANES; lane++) {
            baseGammaByLane[lane] = 108.0 + (lane % 7) * 5.2 + rng.nextDouble() * 8.0;
            baseNeutronByLane[lane] = 1.6 + (lane % 5) * 0.25 + rng.nextDouble() * 0.4;
        }

        // 1. Subtle PMT / HV aging drift ramps (sub-fault gradual climb -> sharp maintenance recalibration)
        List<PmtDriftEpisode> drifts = new ArrayList<>();
        drifts.add(new PmtDriftEpisode(14, LocalDate.of(2018, 7, 15), LocalDate.of(2019, 4, 15), 1.19, true));
        drifts.add(new PmtDriftEpisode(28, LocalDate.of(2021, 1, 10), LocalDate.of(2021, 10, 1), 1.21, true));
        drifts.add(new PmtDriftEpisode(41, LocalDate.of(2023, 10, 1), LocalDate.of(2024, 6, 20), 1.17, true));
        drifts.add(new PmtDriftEpisode(14, LocalDate.of(2024, 8, 1), LocalDate.of(2025, 3, 10), 1.16, true));
        // Ongoing active subtle drift right up to present day (2026-12-01) for diagnostic discovery!
        drifts.add(new PmtDriftEpisode(9, LocalDate.of(2026, 4, 1), LocalDate.of(2026, 12, 5), 1.15, false));
        this.pmtDrifts = Collections.unmodifiableList(drifts);

        // 2. Broken / flapping tamper indicator episodes (occur -> repaired -> recur)
        List<FaultWindow> tampers = new ArrayList<>();
        tampers.add(new FaultWindow(7, LocalDate.of(2018, 3, 10), LocalDate.of(2018, 4, 2), "TAMPER_FLAP", "Intermittent cabinet microswitch bounce"));
        tampers.add(new FaultWindow(31, LocalDate.of(2020, 8, 14), LocalDate.of(2020, 9, 5), "TAMPER_STUCK", "Stuck-open enclosure tamper switch"));
        tampers.add(new FaultWindow(16, LocalDate.of(2023, 11, 1), LocalDate.of(2023, 11, 19), "TAMPER_FLAP", "Heavy-truck vibration tamper chatter"));
        tampers.add(new FaultWindow(7, LocalDate.of(2025, 7, 4), LocalDate.of(2025, 7, 12), "TAMPER_FLAP", "Recurring tamper switch corrosion"));
        tampers.add(new FaultWindow(44, LocalDate.of(2026, 11, 18), LocalDate.of(2026, 11, 26), "TAMPER_FLAP", "Recent tamper switch intermittent fault"));
        this.tamperFaults = Collections.unmodifiableList(tampers);

        // 3. Misaligned occupancy photo-eye -> extended / stuck occupancies (15-90 min)
        List<FaultWindow> extOcc = new ArrayList<>();
        extOcc.add(new FaultWindow(19, LocalDate.of(2019, 6, 1), LocalDate.of(2019, 6, 21), "EXT_OCC", "Misaligned exit photo-eye causing 15-90m occupancies"));
        extOcc.add(new FaultWindow(38, LocalDate.of(2023, 2, 10), LocalDate.of(2023, 2, 28), "EXT_OCC", "Frost/condensation on photo-eye reflector"));
        extOcc.add(new FaultWindow(19, LocalDate.of(2025, 11, 5), LocalDate.of(2025, 11, 14), "EXT_OCC", "Recurring occupancy sensor drift"));
        extOcc.add(new FaultWindow(27, LocalDate.of(2026, 11, 20), LocalDate.of(2026, 11, 24), "EXT_OCC", "Recent truck stall & sensor realignment"));
        this.extendedOccupancyFaults = Collections.unmodifiableList(extOcc);

        // 4. Rapid ghost-chatter false-occupancy photo-eye bursts
        List<FaultWindow> chatter = new ArrayList<>();
        chatter.add(new FaultWindow(25, LocalDate.of(2021, 4, 12), LocalDate.of(2021, 4, 16), "CHATTER", "Loose reflector wind-induced rapid false occupancies"));
        chatter.add(new FaultWindow(38, LocalDate.of(2024, 9, 2), LocalDate.of(2024, 9, 6), "CHATTER", "Heavy rain photo-eye ghost triggers"));
        this.photoEyeChatterFaults = Collections.unmodifiableList(chatter);

        // 5. He-3 neutron microphonic / cable noise episodes (Fault - Neutron High)
        List<FaultWindow> he3 = new ArrayList<>();
        he3.add(new FaultWindow(22, LocalDate.of(2020, 5, 3), LocalDate.of(2020, 5, 12), "NEUTRON_HIGH", "He-3 HV connector moisture microphonics"));
        he3.add(new FaultWindow(33, LocalDate.of(2023, 7, 18), LocalDate.of(2023, 7, 26), "NEUTRON_HIGH", "Aging neutron preamp noise burst"));
        he3.add(new FaultWindow(12, LocalDate.of(2025, 9, 8), LocalDate.of(2025, 9, 15), "NEUTRON_HIGH", "Intermittent neutron channel high-count fault"));
        this.he3NeutronFaults = Collections.unmodifiableList(he3);

        // 6. Extended lane outages & maintenance windows (incl. 18-month offline Lane 42!)
        List<FaultWindow> outages = new ArrayList<>();
        outages.add(new FaultWindow(42, LocalDate.of(2025, 5, 1), LocalDate.of(2026, 11, 30), "OFFLINE_CIVIL", "18-month civil resurfacing & gantry rebuild"));
        outages.add(new FaultWindow(11, LocalDate.of(2019, 11, 4), LocalDate.of(2019, 11, 18), "OFFLINE_NET", "Field Ethernet switch failure"));
        outages.add(new FaultWindow(29, LocalDate.of(2021, 8, 1), LocalDate.of(2021, 8, 14), "OFFLINE_HW", "Controller board replacement"));
        outages.add(new FaultWindow(46, LocalDate.of(2024, 1, 15), LocalDate.of(2024, 2, 5), "OFFLINE_HW", "Pillar impact repair"));
        outages.add(new FaultWindow(18, LocalDate.of(2026, 8, 10), LocalDate.of(2026, 8, 22), "OFFLINE_NET", "Fiber splice outage"));
        this.laneOutages = Collections.unmodifiableList(outages);

        // 7. 30 site-wide utility power cuts (~3/year, 20-110 minutes)
        List<PowerCutWindow> cuts = new ArrayList<>();
        for (int year = 0; year < 10; year++) {
            int[] dayOffsets = {42 + year * 3, 173 + (year % 5) * 7, 298 - (year % 4) * 6};
            String[] causes = {"Utility substation trip", "Severe thunderstorm feeder outage", "Planned generator transfer test"};
            for (int i = 0; i < 3; i++) {
                LocalDate d = START_DATE.plusYears(year).plusDays(dayOffsets[i]);
                if (!d.isBefore(END_DATE_EXCLUSIVE.minusDays(2))) continue;
                int hour = (3 + year * 5 + i * 7) % 22;
                int durationMin = 22 + rng.nextInt(88);
                Instant s = d.atTime(hour, 10).toInstant(ZoneOffset.UTC);
                cuts.add(new PowerCutWindow(s, s.plus(durationMin, ChronoUnit.MINUTES), causes[i]));
            }
        }
        this.powerCuts = Collections.unmodifiableList(cuts);

        // 8. 360 site-wide radon washout rainstorms (~36/year, 2-6 hours) + recent trailing 18-24h anchor storm
        List<RainStormWindow> storms = new ArrayList<>();
        for (int sIdx = 0; sIdx < 360; sIdx++) {
            int dayOff = Math.min(TOTAL_DAYS - 3, (int) ((sIdx * 10.12) + rng.nextInt(5)));
            Instant s = START_DATE.plusDays(dayOff).atTime(rng.nextInt(20), 0).toInstant(ZoneOffset.UTC);
            int durH = 2 + rng.nextInt(5);
            double boost = 1.16 + rng.nextDouble() * 0.16;
            storms.add(new RainStormWindow(s, s.plus(durH, ChronoUnit.HOURS), boost));
        }
        // Guaranteed recent Rn-222 -> Pb-214 3-hour rainfall washout within trailing 18-24h of END_DATE_EXCLUSIVE
        Instant recentRainStart = END_DATE_EXCLUSIVE.atTime(5, 0).toInstant(ZoneOffset.UTC);
        storms.add(new RainStormWindow(recentRainStart, recentRainStart.plus(1, ChronoUnit.HOURS), 1.24));
        storms.add(new RainStormWindow(recentRainStart.plus(1, ChronoUnit.HOURS), recentRainStart.plus(2, ChronoUnit.HOURS), 1.16));
        storms.add(new RainStormWindow(recentRainStart.plus(2, ChronoUnit.HOURS), recentRainStart.plus(3, ChronoUnit.HOURS), 1.08));
        this.rainStorms = Collections.unmodifiableList(storms);

        // 9. 24 high-priority threat-escalation secondary inspection drills (incl. active legal holds)
        List<RetentionDrill> drills = new ArrayList<>();
        String[] drillIsotopes = {"Cs-137", "Co-60", "Ir-192", "Ba-133", "Am-241", "Eu-152", "Ra-226", "Cf-252"};
        for (int i = 0; i < 24; i++) {
            LocalDate d = START_DATE.plusDays(95L + i * 148L);
            if (!d.isBefore(END_DATE_EXCLUSIVE.minusDays(2))) d = END_DATE_EXCLUSIVE.minusDays(5);
            int lane = 5 + ((i * 7) % 30);
            boolean hold = (i == 6 || i == 17 || i == 22); // Year 3, Year 8, Year 10 active legal holds
            drills.add(new RetentionDrill(lane, d, 10 + (i % 8), drillIsotopes[i % drillIsotopes.length],
                    hold ? "Secondary inspection escalation — active evidentiary hold" : "Secondary inspection escalation drill",
                    hold));
        }
        this.escalationDrills = Collections.unmodifiableList(drills);

        // 10. Deterministic 4,000-container valid ISO 6346 pool (seeded with FREQUENT_CONTAINERS first)
        List<String> pool = new ArrayList<>(4000);
        Collections.addAll(pool, FREQUENT_CONTAINERS);
        String[] owners = {"MSKU", "CMAU", "HLXU", "OOLU", "EGHU", "TCLU", "MAEU", "CAIU", "TRLU", "NYKU",
                "PONU", "SUDU", "GESU", "TEMU", "YMLU", "ZIMU", "SCFU", "APZU", "EITU", "QBLU"};
        while (pool.size() < 4000) {
            String owner = owners[rng.nextInt(owners.length)];
            int serial = 100000 + rng.nextInt(899999);
            String base = owner + serial;
            pool.add(base + iso6346CheckDigit(base));
        }
        this.containerPool = Collections.unmodifiableList(pool);
    }

    public int activeLaneCount(LocalDate date) {
        return date.isBefore(PHASE_50_LANES_OCR) ? 35 : 50;
    }

    public boolean isOcrEnabled(LocalDate date) {
        return !date.isBefore(PHASE_50_LANES_OCR);
    }

    public boolean isMobileActive(LocalDate date) {
        return !date.isBefore(PHASE_MOBILE_DETECTORS);
    }

    public boolean isCargoUffActive(LocalDate date) {
        return !date.isBefore(PHASE_CARGO_UFF_V1);
    }

    public boolean isLegacyRawGatedDay(LocalDate date) {
        return date.isBefore(LEGACY_RAW_GATED_END);
    }

    public int fleetRevision(LocalDate date) {
        if (date.isBefore(PHASE_50_LANES_OCR)) return 1;
        if (date.isBefore(PHASE_MOBILE_DETECTORS)) return 2;
        if (date.isBefore(PHASE_CARGO_UFF_V1)) return 3;
        if (date.isBefore(PHASE_CARGO_UFF_V2)) return 4;
        return 5;
    }

    public boolean isPeakRolloverMonth(int year, int month) {
        return (year == 2022 && month == 11) || (year == 2025 && month == 11);
    }

    public boolean isLaneOffline(int lane, LocalDate date, Instant ts) {
        if (lane > activeLaneCount(date)) return true;
        for (FaultWindow fw : laneOutages) {
            if (fw.lane() == lane && !date.isBefore(fw.start()) && !date.isAfter(fw.end())) {
                return true;
            }
        }
        for (PowerCutWindow pc : powerCuts) {
            if (!ts.isBefore(pc.start()) && ts.isBefore(pc.end())) {
                return true;
            }
        }
        return false;
    }

    public boolean isPowerCut(Instant ts) {
        for (PowerCutWindow pc : powerCuts) {
            if (!ts.isBefore(pc.start()) && ts.isBefore(pc.end())) return true;
        }
        return false;
    }

    public double stormMultiplier(Instant ts) {
        for (RainStormWindow st : rainStorms) {
            if (!ts.isBefore(st.start()) && ts.isBefore(st.end())) {
                return st.gammaBoostMultiplier();
            }
        }
        return 1.0;
    }

    public double pmtDriftMultiplier(int lane, LocalDate date) {
        for (PmtDriftEpisode ep : pmtDrifts) {
            if (ep.lane() == lane && !date.isBefore(ep.start()) && !date.isAfter(ep.end())) {
                long span = Math.max(1L, ChronoUnit.DAYS.between(ep.start(), ep.end()));
                long elapsed = ChronoUnit.DAYS.between(ep.start(), date);
                double frac = Math.min(1.0, (double) elapsed / span);
                return 1.0 + (ep.peakMultiplier() - 1.0) * frac;
            }
        }
        return 1.0;
    }

    /**
     * Computes realistic background gamma gross count for a lane at timestamp:
     * nominal baseline * seasonal thermal oscillation * diurnal afternoon drift *
     * multi-month PMT aging ramp * radon washout storm boost.
     */
    public double gammaBackground(int lane, LocalDate date, Instant ts) {
        int doy = date.getDayOfYear();
        int hour = ts.atZone(ZoneOffset.UTC).getHour();
        double seasonal = 1.0 + 0.08 * Math.sin(2.0 * Math.PI * (doy - 110) / 365.25);
        double diurnal = 1.0 + 0.045 * Math.sin(2.0 * Math.PI * (hour - 9) / 24.0);
        double pmt = pmtDriftMultiplier(lane, date);
        double storm = stormMultiplier(ts);
        return baseGammaByLane[lane] * seasonal * diurnal * pmt * storm;
    }

    public double neutronBackground(int lane, LocalDate date) {
        int doy = date.getDayOfYear();
        double cosmic = 1.0 + 0.04 * Math.cos(2.0 * Math.PI * (doy - 15) / 365.25);
        return baseNeutronByLane[lane] * cosmic;
    }

    public boolean isXrayShineLane(int lane, LocalDate date) {
        if (!isCargoUffActive(date)) return false;
        if (lane >= 1 && lane <= 4) return true;
        return false;
    }

    public double xrayShineProbability(int lane, LocalDate date, int hourUtc) {
        if (!isXrayShineLane(lane, date)) return 0.0;
        if (hourUtc < 6 || hourUtc > 22) return 0.0; // X-ray bay daytime/evening ops
        double base = (lane <= 2) ? 0.11 : 0.06;
        if (!date.isBefore(PHASE_CARGO_UFF_V2) && lane >= 3) {
            return 0.09; // Recurrence on lanes 3-4 after Year-8 second scanner
        }
        if (!date.isBefore(PHASE_XRAY_SHIELDING)) {
            return base * 0.25; // Year-7 shielding retrofit
        }
        return base;
    }

    public FaultWindow activeTamperFault(int lane, LocalDate date) {
        for (FaultWindow fw : tamperFaults) {
            if (fw.lane() == lane && !date.isBefore(fw.start()) && !date.isAfter(fw.end())) return fw;
        }
        return null;
    }

    public boolean isExtendedOccupancyFault(int lane, LocalDate date) {
        for (FaultWindow fw : extendedOccupancyFaults) {
            if (fw.lane() == lane && !date.isBefore(fw.start()) && !date.isAfter(fw.end())) return true;
        }
        return false;
    }

    public boolean isPhotoEyeChatter(int lane, LocalDate date) {
        for (FaultWindow fw : photoEyeChatterFaults) {
            if (fw.lane() == lane && !date.isBefore(fw.start()) && !date.isAfter(fw.end())) return true;
        }
        return false;
    }

    public boolean isHe3NeutronFault(int lane, LocalDate date) {
        for (FaultWindow fw : he3NeutronFaults) {
            if (fw.lane() == lane && !date.isBefore(fw.start()) && !date.isAfter(fw.end())) return true;
        }
        return false;
    }

    public RetentionDrill drillFor(int lane, LocalDate date) {
        for (RetentionDrill d : escalationDrills) {
            if (d.lane() == lane && d.date().equals(date)) return d;
        }
        return null;
    }

    /** True if {@code date} falls in the trailing 7-day diagnostic study window or 2024/2025 July recurrence windows. */
    public boolean isHealthStudyWindow(LocalDate date) {
        long daysFromEnd = ChronoUnit.DAYS.between(date, END_DATE_EXCLUSIVE);
        if (daysFromEnd >= 0 && daysFromEnd <= 6) return true;
        return (date.getYear() == 2024 || date.getYear() == 2025)
                && date.getMonthValue() == 7
                && date.getDayOfMonth() >= 10 && date.getDayOfMonth() <= 16;
    }

    /**
     * Per-channel gamma multipliers {@code [g1, g2, g3, g4]} capturing Lane07 afternoon sun-facing
     * diurnal PMT thermal swing (g2/g4 &gt;25% at 16:00-18:00 UTC) and post-tamper pillar alignment
     * step-change on the final day, while keeping all other channels nominal.
     */
    public double[] gammaChannelMultipliers(int lane, LocalDate date, Instant ts) {
        double[] m = {1.0, 1.0, 1.0, 1.0};
        if (lane == 7 && isHealthStudyWindow(date)) {
            int hour = ts.atZone(ZoneOffset.UTC).getHour();
            boolean rain = date.equals(END_DATE_EXCLUSIVE) && hour >= 5 && hour <= 7;
            if (!rain) {
                if (date.equals(END_DATE_EXCLUSIVE)) {
                    m[1] = 1.32; // Post-tamper sustained g2 misalignment (>20% for >=12h -> DIAG-GAMMA-ALIGNMENT)
                }
                if (hour >= 16 && hour <= 18) {
                    double g2d = (hour == 17) ? 1.46 : 1.36;
                    double g4d = (hour == 17) ? 1.40 : 1.32;
                    m[1] = Math.max(m[1], g2d);
                    m[3] = g4d;
                }
            }
        }
        return m;
    }

    public boolean isLane12ShiftGammaHighHour(int lane, LocalDate date, int hourUtc) {
        return lane == 12 && isHealthStudyWindow(date)
                && (hourUtc == 9 || hourUtc == 11 || hourUtc == 13 || hourUtc == 15);
    }

    public boolean isLane12SuppressionHour(int lane, LocalDate date, int hourUtc) {
        return lane == 12 && isHealthStudyWindow(date) && (hourUtc == 10 || hourUtc == 14);
    }

    public boolean isLane19DiagnosticStudyDay(int lane, LocalDate date) {
        return lane == 19 && isHealthStudyWindow(date);
    }

    public boolean isLane24MorningCoronaHour(int lane, LocalDate date, int hourUtc) {
        return lane == 24 && isHealthStudyWindow(date) && hourUtc >= 5 && hourUtc <= 7;
    }

    public boolean isLane24HvArcHour(int lane, LocalDate date, int hourUtc) {
        long daysFromEnd = ChronoUnit.DAYS.between(date, END_DATE_EXCLUSIVE);
        return lane == 24 && (daysFromEnd == 0 || daysFromEnd == 1) && (hourUtc % 2 == 0);
    }

    public boolean isLane31DegradedCameraDay(int lane, LocalDate date) {
        return lane == 31 && isHealthStudyWindow(date);
    }

    public boolean isCorrelatedDropWindow(int lane, LocalDate date, Instant ts) {
        if (lane < 1 || lane > 5) return false;
        long daysFromEnd = ChronoUnit.DAYS.between(date, END_DATE_EXCLUSIVE);
        if (daysFromEnd != 2) return false;
        var zdt = ts.atZone(ZoneOffset.UTC);
        return zdt.getHour() == 14 && zdt.getMinute() == 22;
    }

    public boolean isPowerLossTamperStudyDay(int lane, LocalDate date) {
        if (lane < 1 || lane > 5) return false;
        return ChronoUnit.DAYS.between(date, END_DATE_EXCLUSIVE) == 3;
    }

    /** Introduces a realistic 1-char OCR confusion error for fuzzy Levenshtein ±1 testing. */
    public static String applyNoisyOcrChar(String containerId, Random rng) {
        char[] c = containerId.toCharArray();
        for (int i = 4; i < c.length; i++) {
            if (c[i] == '6') { c[i] = 'G'; return new String(c); }
            if (c[i] == '0') { c[i] = 'O'; return new String(c); }
            if (c[i] == '8') { c[i] = 'B'; return new String(c); }
            if (c[i] == '5') { c[i] = 'S'; return new String(c); }
        }
        int idx = 4 + rng.nextInt(Math.max(1, c.length - 4));
        c[idx] = (c[idx] == '1') ? 'I' : '8';
        return new String(c);
    }

    public static int iso6346CheckDigit(String prefix10) {
        int sum = 0;
        for (int i = 0; i < 10; i++) {
            char ch = prefix10.charAt(i);
            int val;
            if (ch >= '0' && ch <= '9') {
                val = ch - '0';
            } else {
                int offset = ch - 'A' + 10;
                if (offset >= 11) offset++;
                if (offset >= 22) offset++;
                if (offset >= 33) offset++;
                val = offset;
            }
            sum += val * (1 << i);
        }
        return (sum % 11) % 10;
    }
}
