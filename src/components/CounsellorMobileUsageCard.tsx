import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { getTodayDateStringIST, formatDateToDevoteeFormat } from '../utils/dateUtils';
import {
  mobileUsageService,
  formatMinutesToDisplay,
  getDateStringOffsetIST,
  isIgnoredSystemPackage,
  resolveAppMetadata,
} from '../services/mobileUsageService';
import {
  DailyMobileUsageRecord,
  AppSession,
  AppUsageSummary,
  TimeSlot,
} from '../types/mobileUsage';
import { UserProfile } from '../types/auth';

interface Props {
  approvedCounselees: UserProfile[];
  visible: boolean;
  onClose: () => void;
}

type FilterPeriod = 'today' | 'yesterday' | 'week' | 'month';

/**
 * Clean up legacy app names (e.g. "user" -> "Google Pay") and exclude launcher noise
 * so both historical and newly synced Firestore records display readable app titles.
 */
const normalizeRecordForDisplay = (record: DailyMobileUsageRecord): DailyMobileUsageRecord => {
  const mergedAppsMap = new Map<string, AppUsageSummary>();

  (record.apps || []).forEach((app) => {
    if (isIgnoredSystemPackage(app.packageName)) return;

    const meta = resolveAppMetadata(app.packageName, app.appName);
    const cleanedSessions: AppSession[] = (app.sessions || []).map((sess) => ({
      ...sess,
      appName: meta.name,
    }));

    const existing = mergedAppsMap.get(app.packageName);
    if (existing) {
      existing.totalMinutes += app.totalMinutes;
      existing.sessionsCount += app.sessionsCount;
      existing.sessions = [...existing.sessions, ...cleanedSessions];
    } else {
      mergedAppsMap.set(app.packageName, {
        ...app,
        appName: meta.name,
        iconName: meta.icon !== 'apps-outline' ? meta.icon : app.iconName || 'apps-outline',
        iconColor: meta.color !== '#64748B' ? meta.color : app.iconColor || '#64748B',
        sessions: cleanedSessions,
      });
    }
  });

  const apps = Array.from(mergedAppsMap.values()).sort((a, b) => b.totalMinutes - a.totalMinutes);
  const totalScreenMinutes =
    apps.length > 0
      ? Math.round(apps.reduce((sum, a) => sum + (a.totalMinutes || 0), 0))
      : record.totalScreenMinutes || 0;

  apps.forEach((a) => {
    a.percentage = totalScreenMinutes > 0 ? Math.round((a.totalMinutes / totalScreenMinutes) * 100) : 0;
  });

  const nightSessions: AppSession[] = (record.nightSessions || [])
    .filter((s) => !isIgnoredSystemPackage(s.packageName))
    .map((s) => ({
      ...s,
      appName: resolveAppMetadata(s.packageName, s.appName).name,
    }));

  const nightUsageMinutes =
    nightSessions.length > 0
      ? Math.round(nightSessions.reduce((sum, s) => sum + (s.durationMinutes || 0), 0))
      : record.nightUsageMinutes || 0;

  return {
    ...record,
    apps,
    nightSessions,
    totalScreenMinutes,
    nightUsageMinutes,
    hasLateNightActivity: nightUsageMinutes >= 5,
  };
};

export const MobileUsageModal: React.FC<Props> = ({ approvedCounselees, visible, onClose }) => {
  const { theme } = useTheme();
  const [period, setPeriod] = useState<FilterPeriod>('today');
  const [loading, setLoading] = useState<boolean>(false);
  const [records, setRecords] = useState<DailyMobileUsageRecord[]>([]);
  const [lastSyncedDateByUid, setLastSyncedDateByUid] = useState<Record<string, string>>({});
  const [selectedRecord, setSelectedRecord] = useState<DailyMobileUsageRecord | null>(null);
  const [sessionDetailVisible, setSessionDetailVisible] = useState<boolean>(false);

  const todayStr = getTodayDateStringIST();

  const getDateRangeForPeriod = (p: FilterPeriod): { start: string; end: string } => {
    if (p === 'today') {
      return { start: todayStr, end: todayStr };
    }
    if (p === 'yesterday') {
      const yStr = getDateStringOffsetIST(-1);
      return { start: yStr, end: yStr };
    }
    if (p === 'week') {
      return { start: getDateStringOffsetIST(-6), end: todayStr };
    }
    return { start: getDateStringOffsetIST(-29), end: todayStr };
  };

  const loadUsageData = async (targetPeriod: FilterPeriod) => {
    setLoading(true);
    try {
      const dates = getDateRangeForPeriod(targetPeriod);
      const monthStart = getDateStringOffsetIST(-29);

      const [periodData, recentMonthData] = await Promise.all([
        dates.start === dates.end
          ? mobileUsageService.getDailyUsageForCounsellor(dates.start)
          : mobileUsageService.getWeeklyOrMonthlyUsageForCounsellor(dates.start, dates.end),
        targetPeriod === 'month'
          ? Promise.resolve<DailyMobileUsageRecord[] | null>(null)
          : mobileUsageService.getWeeklyOrMonthlyUsageForCounsellor(monthStart, todayStr),
      ]);

      setRecords(periodData);

      const historySource = recentMonthData ?? periodData;
      const latestMap: Record<string, string> = {};
      historySource.forEach((r) => {
        if (!r?.uid || !r?.date) return;
        if (!latestMap[r.uid] || r.date > latestMap[r.uid]) {
          latestMap[r.uid] = r.date;
        }
      });
      setLastSyncedDateByUid(latestMap);
    } catch {
      setRecords([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      loadUsageData(period);
    }
  }, [period, visible]);

  // Aggregate & normalize records by counselee UID
  const recordsByUid = useMemo(() => {
    const map = new Map<string, DailyMobileUsageRecord>();

    records.forEach((raw) => {
      const normalized = normalizeRecordForDisplay(raw);
      const existing = map.get(normalized.uid);

      if (!existing) {
        map.set(normalized.uid, {
          ...normalized,
          apps: normalized.apps.map((a) => ({ ...a, sessions: [...a.sessions] })),
          nightSessions: [...normalized.nightSessions],
        });
      } else {
        existing.totalScreenMinutes += normalized.totalScreenMinutes;
        existing.nightUsageMinutes += normalized.nightUsageMinutes;
        if (normalized.hasLateNightActivity) existing.hasLateNightActivity = true;
        existing.nightSessions = [...existing.nightSessions, ...normalized.nightSessions];

        normalized.apps.forEach((app) => {
          const found = existing.apps.find((a) => a.packageName === app.packageName);
          if (found) {
            found.totalMinutes += app.totalMinutes;
            found.sessionsCount += app.sessionsCount;
            found.sessions = [...found.sessions, ...app.sessions];
          } else {
            existing.apps.push({ ...app, sessions: [...app.sessions] });
          }
        });

        if (existing.totalScreenMinutes > 0) {
          existing.apps.forEach((a) => {
            a.percentage = Math.round((a.totalMinutes / existing.totalScreenMinutes) * 100);
          });
        }
        existing.apps.sort((a, b) => b.totalMinutes - a.totalMinutes);
      }
    });

    return map;
  }, [records]);

  // Order counselees: synced devotees first (sorted by highest screen time), then waiting/pending
  const sortedCounselees = useMemo(() => {
    return [...approvedCounselees].sort((a, b) => {
      const recA = recordsByUid.get(a.uid);
      const recB = recordsByUid.get(b.uid);
      if (recA && !recB) return -1;
      if (!recA && recB) return 1;
      if (recA && recB) return recB.totalScreenMinutes - recA.totalScreenMinutes;
      const lastA = lastSyncedDateByUid[a.uid] || '';
      const lastB = lastSyncedDateByUid[b.uid] || '';
      if (lastA && !lastB) return -1;
      if (!lastA && lastB) return 1;
      return (a.displayName || '').localeCompare(b.displayName || '');
    });
  }, [approvedCounselees, recordsByUid, lastSyncedDateByUid]);

  const lateNightAlertCount = Array.from(recordsByUid.values()).filter(
    (r) => r.hasLateNightActivity
  ).length;

  const syncedInPeriodCount = approvedCounselees.filter((u) => recordsByUid.has(u.uid)).length;

  const handleOpenDevoteeDetail = (record: DailyMobileUsageRecord) => {
    setSelectedRecord(record);
    setSessionDetailVisible(true);
  };

  const groupSessionsBySlot = (sessions: AppSession[]) => {
    const sorted = [...sessions].sort((a, b) => a.startTime - b.startTime);
    const groups: Record<TimeSlot, AppSession[]> = {
      morning: [],
      afternoon: [],
      evening: [],
      night: [],
    };
    sorted.forEach((s) => {
      if (groups[s.timeSlot]) {
        groups[s.timeSlot].push(s);
      }
    });
    return groups;
  };

  const formatSessionTimeLabel = (sess: AppSession): string => {
    if (period === 'week' || period === 'month') {
      const d = new Date(sess.startTime + 330 * 60 * 1000);
      const dayNum = d.getUTCDate();
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${dayNum} ${months[d.getUTCMonth()]} • ${sess.startTimeFormatted} – ${sess.endTimeFormatted}`;
    }
    return `${sess.startTimeFormatted} – ${sess.endTimeFormatted}`;
  };

  const activeRange = getDateRangeForPeriod(period);
  const periodRangeDisplay =
    activeRange.start === activeRange.end
      ? formatDateToDevoteeFormat(activeRange.start)
      : `${formatDateToDevoteeFormat(activeRange.start)} – ${formatDateToDevoteeFormat(activeRange.end)}`;

  return (
    <>
      {/* Main Details Modal */}
      <Modal
        visible={visible}
        animationType="slide"
        transparent={true}
        onRequestClose={onClose}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { backgroundColor: theme.colors.card }]}>
            {/* Modal Header */}
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[styles.modalTitle, { color: theme.colors.text }]}>
                    Mobile Usage
                  </Text>
                  {lateNightAlertCount > 0 && (
                    <View style={styles.alertBadge}>
                      <Ionicons name="moon" size={10} color="#FFFFFF" />
                      <Text style={styles.alertBadgeText}>{lateNightAlertCount} Night</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.modalSubtitle, { color: theme.colors.textMuted }]}>
                  {periodRangeDisplay} • {syncedInPeriodCount}/{approvedCounselees.length} synced
                </Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                style={[styles.closeBtn, { backgroundColor: theme.liteColor }]}
              >
                <Ionicons name="close" size={20} color={theme.colors.text} />
              </TouchableOpacity>
            </View>

            {/* Period Selector Tabs */}
            <View style={[styles.tabsRow, { backgroundColor: theme.liteColor, borderColor: theme.colors.border }]}>
              {(['today', 'yesterday', 'week', 'month'] as FilterPeriod[]).map((p) => {
                const isActive = period === p;
                const labels: Record<FilterPeriod, string> = {
                  today: 'Today',
                  yesterday: 'Yesterday',
                  week: '7 Days',
                  month: '30 Days',
                };
                return (
                  <TouchableOpacity
                    key={p}
                    style={[
                      styles.tabBtn,
                      isActive && [styles.activeTabBtn, { backgroundColor: theme.thickColor }],
                    ]}
                    onPress={() => setPeriod(p)}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.tabText,
                        { color: isActive ? '#FFFFFF' : theme.colors.textMuted },
                        isActive && { fontWeight: '700' },
                      ]}
                    >
                      {labels[p]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Counselee List inside Modal */}
            <ScrollView contentContainerStyle={styles.modalScrollContent}>
              {loading ? (
                <View style={styles.loadingBox}>
                  <ActivityIndicator size="small" color={theme.thickColor} />
                  <Text style={[styles.loadingText, { color: theme.colors.textMuted }]}>
                    Loading screen usage...
                  </Text>
                </View>
              ) : approvedCounselees.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Ionicons name="people-outline" size={32} color={theme.colors.textMuted} />
                  <Text style={[styles.emptyTitle, { color: theme.colors.text }]}>
                    No Approved Counselees
                  </Text>
                </View>
              ) : (
                <View style={styles.listContainer}>
                  {recordsByUid.size === 0 && (
                    <View style={[styles.infoBanner, { backgroundColor: theme.liteColor, borderColor: theme.colors.border }]}>
                      <Ionicons name="information-circle-outline" size={18} color={theme.thickColor} />
                      <Text style={[styles.infoBannerText, { color: theme.colors.text }]}>
                        No devotees have opened the app for {period === 'today' ? 'today' : periodRangeDisplay} yet. Switch to{' '}
                        <Text style={{ fontWeight: '700' }}>7 Days</Text> or <Text style={{ fontWeight: '700' }}>30 Days</Text> to view synced reports.
                      </Text>
                    </View>
                  )}

                  {sortedCounselees.map((counselee) => {
                    const usage = recordsByUid.get(counselee.uid);
                    if (!usage) {
                      const lastSyncedDate = lastSyncedDateByUid[counselee.uid];
                      const hasSyncedBefore = Boolean(lastSyncedDate);
                      return (
                        <View
                          key={counselee.uid}
                          style={[styles.counseleeRow, { borderColor: theme.colors.borderLight }]}
                        >
                          <View style={styles.devoteeInfo}>
                            <Text style={[styles.devoteeName, { color: theme.colors.text }]}>
                              {counselee.displayName || 'Devotee'}
                            </Text>
                            <Text style={[styles.devoteeSub, { color: theme.colors.textMuted }]}>
                              {hasSyncedBefore
                                ? `Active • Last synced: ${formatDateToDevoteeFormat(lastSyncedDate)}`
                                : 'Never synced (older app or non-Android)'}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.pendingPill,
                              { backgroundColor: hasSyncedBefore ? '#EFF6FF' : '#FEF3C7' },
                            ]}
                          >
                            <Text
                              style={[
                                styles.pendingPillText,
                                { color: hasSyncedBefore ? '#1D4ED8' : '#B45309' },
                              ]}
                            >
                              {hasSyncedBefore
                                ? period === 'today'
                                  ? 'Waiting Open'
                                  : 'No Data'
                                : 'Not Synced'}
                            </Text>
                          </View>
                        </View>
                      );
                    }

                    return (
                      <TouchableOpacity
                        key={counselee.uid}
                        style={[styles.counseleeCard, { borderColor: theme.colors.borderLight }]}
                        onPress={() => handleOpenDevoteeDetail(usage)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.counseleeTopRow}>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Text style={[styles.devoteeName, { color: theme.colors.text }]}>
                                {counselee.displayName || usage.counseleeName}
                              </Text>
                              {usage.hasLateNightActivity && (
                                <View style={styles.nightAlertPill}>
                                  <Ionicons name="moon" size={11} color="#DC2626" />
                                  <Text style={styles.nightAlertPillText}>
                                    Night: {formatMinutesToDisplay(usage.nightUsageMinutes)}
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={[styles.totalTimeText, { color: theme.thickColor }]}>
                              Total: {formatMinutesToDisplay(usage.totalScreenMinutes)} • {usage.apps.length}{' '}
                              {usage.apps.length === 1 ? 'app' : 'apps'}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Text style={[styles.viewDetailsText, { color: theme.thickColor }]}>Details</Text>
                            <Ionicons name="chevron-forward" size={14} color={theme.thickColor} />
                          </View>
                        </View>

                        {usage.apps.length > 0 && (
                          <View style={styles.appChipsRow}>
                            {usage.apps.slice(0, 4).map((app) => (
                              <View
                                key={app.packageName}
                                style={[styles.appChip, { backgroundColor: theme.liteColor }]}
                              >
                                <Ionicons name={app.iconName as any} size={12} color={app.iconColor} />
                                <Text style={[styles.appChipText, { color: theme.colors.text }]}>
                                  {app.appName}: <Text style={{ fontWeight: '700' }}>{formatMinutesToDisplay(app.totalMinutes)}</Text> ({app.percentage}%)
                                </Text>
                              </View>
                            ))}
                            {usage.apps.length > 4 && (
                              <View style={[styles.appChip, { backgroundColor: '#F1F5F9' }]}>
                                <Text style={[styles.appChipText, { color: theme.colors.textMuted, fontWeight: '600' }]}>
                                  +{usage.apps.length - 4} more apps
                                </Text>
                              </View>
                            )}
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Sub-Modal: Total Summary + Every App Hours + Exact Usage Times */}
      <Modal
        visible={sessionDetailVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSessionDetailVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { backgroundColor: theme.colors.card }]}>
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { color: theme.colors.text }]}>
                  {selectedRecord?.counseleeName} — Mobile Activity
                </Text>
                <Text style={[styles.modalSubtitle, { color: theme.colors.textMuted }]}>
                  {periodRangeDisplay}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSessionDetailVisible(false)}
                style={[styles.closeBtn, { backgroundColor: theme.liteColor }]}
              >
                <Ionicons name="close" size={20} color={theme.colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.modalContent}>
              {selectedRecord && (
                <>
                  {/* 1. Prominent Total Screen Time Card Above All Apps */}
                  <View style={[styles.totalHeroCard, { backgroundColor: theme.liteColor, borderColor: theme.colors.border }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.totalHeroLabel, { color: theme.colors.textMuted }]}>
                        TOTAL SCREEN TIME ({periodRangeDisplay})
                      </Text>
                      <Text style={[styles.totalHeroValue, { color: theme.thickColor }]}>
                        {formatMinutesToDisplay(selectedRecord.totalScreenMinutes)}
                      </Text>
                    </View>
                    <View style={styles.totalHeroStats}>
                      <View style={[styles.heroStatPill, { backgroundColor: theme.colors.card }]}>
                        <Ionicons name="apps-outline" size={13} color={theme.thickColor} />
                        <Text style={[styles.heroStatText, { color: theme.colors.text }]}>
                          {selectedRecord.apps.length} {selectedRecord.apps.length === 1 ? 'App' : 'Apps'}
                        </Text>
                      </View>
                      {selectedRecord.nightUsageMinutes > 0 && (
                        <View style={[styles.heroStatPill, { backgroundColor: '#FEE2E2' }]}>
                          <Ionicons name="moon" size={12} color="#DC2626" />
                          <Text style={[styles.heroStatText, { color: '#DC2626' }]}>
                            Night: {formatMinutesToDisplay(selectedRecord.nightUsageMinutes)}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {selectedRecord.hasLateNightActivity && (
                    <View style={styles.lateNightBanner}>
                      <Ionicons name="moon" size={18} color="#DC2626" />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.lateNightTitle}>
                          Late Night Activity: {formatMinutesToDisplay(selectedRecord.nightUsageMinutes)}
                        </Text>
                        <Text style={styles.lateNightSub}>
                          Screen was active during sleep hours (10:00 PM – 4:00 AM).
                        </Text>
                      </View>
                    </View>
                  )}

                  {/* 2. Clean App-by-App Total Hours List (All Apps, Sorted Highest First) */}
                  <Text style={[styles.sectionHeading, { color: theme.thickColor }]}>
                    Apps Used & Total Time
                  </Text>

                  {selectedRecord.apps.length === 0 ? (
                    <Text style={[styles.noAppsText, { color: theme.colors.textMuted }]}>
                      No app usage recorded for this period.
                    </Text>
                  ) : (
                    <View style={[styles.appsTableCard, { borderColor: theme.colors.borderLight }]}>
                      {selectedRecord.apps.map((app, index) => (
                        <View
                          key={app.packageName}
                          style={[
                            styles.appBreakdownRow,
                            index < selectedRecord.apps.length - 1 && {
                              borderBottomWidth: 1,
                              borderBottomColor: theme.colors.borderLight,
                            },
                          ]}
                        >
                          <View style={styles.appBreakdownTop}>
                            <View style={styles.appNameLeft}>
                              <View style={[styles.appIconCircle, { backgroundColor: `${app.iconColor}18` }]}>
                                <Ionicons name={app.iconName as any} size={16} color={app.iconColor} />
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.appSummaryName, { color: theme.colors.text }]}>
                                  {app.appName}
                                </Text>
                                <Text style={[styles.appSessionsMeta, { color: theme.colors.textMuted }]}>
                                  {app.sessionsCount} {app.sessionsCount === 1 ? 'session' : 'sessions'}
                                </Text>
                              </View>
                            </View>
                            <View style={styles.appDurationRight}>
                              <Text style={[styles.appSummaryTotal, { color: theme.thickColor }]}>
                                {formatMinutesToDisplay(app.totalMinutes)}
                              </Text>
                              <Text style={[styles.appPercentageSub, { color: theme.colors.textMuted }]}>
                                {app.percentage}%
                              </Text>
                            </View>
                          </View>

                          {/* Clean proportion bar */}
                          <View style={styles.progressTrack}>
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  width: `${Math.min(100, Math.max(3, app.percentage))}%`,
                                  backgroundColor: app.iconColor || theme.thickColor,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      ))}
                    </View>
                  )}

                  {/* 3. Exact Usage Times Underneath (Chronological Morning/Afternoon/Evening/Night) */}
                  <Text style={[styles.sectionHeading, { color: theme.thickColor, marginTop: 14 }]}>
                    Exact Usage Times (Chronological)
                  </Text>

                  {(() => {
                    const allSessions = selectedRecord.apps.flatMap((a) => a.sessions);
                    const grouped = groupSessionsBySlot(allSessions);

                    const slotLabels: { slot: TimeSlot; title: string; icon: string; color: string }[] = [
                      { slot: 'morning', title: 'Morning (4:00 AM – 12:00 PM)', icon: 'sunny-outline', color: '#F59E0B' },
                      { slot: 'afternoon', title: 'Afternoon (12:00 PM – 5:00 PM)', icon: 'partly-sunny-outline', color: '#3B82F6' },
                      { slot: 'evening', title: 'Evening (5:00 PM – 10:00 PM)', icon: 'sunset-outline', color: '#EA580C' },
                      { slot: 'night', title: 'Late Night (10:00 PM – 4:00 AM)', icon: 'moon-outline', color: '#DC2626' },
                    ];

                    return slotLabels.map((sl) => {
                      const list = grouped[sl.slot];
                      if (list.length === 0) return null;

                      const slotTotalMin = Math.round(
                        list.reduce((sum, s) => sum + (s.durationMinutes || 0), 0)
                      );

                      return (
                        <View
                          key={sl.slot}
                          style={[
                            styles.slotBlock,
                            sl.slot === 'night' && styles.slotBlockNight,
                            { borderColor: theme.colors.borderLight },
                          ]}
                        >
                          <View style={styles.slotHeader}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                              <Ionicons name={sl.icon as any} size={15} color={sl.color} />
                              <Text style={[styles.slotTitle, { color: sl.color }]}>{sl.title}</Text>
                            </View>
                            <Text style={[styles.slotTotalText, { color: sl.color }]}>
                              {formatMinutesToDisplay(slotTotalMin)}
                            </Text>
                          </View>

                          {list.map((sess, idx) => (
                            <View key={idx} style={styles.timelineRow}>
                              <Text style={[styles.timelineTime, { color: theme.colors.textMuted }]}>
                                {formatSessionTimeLabel(sess)}
                              </Text>
                              <Text style={[styles.timelineApp, { color: theme.colors.text }]} numberOfLines={1}>
                                {sess.appName}
                              </Text>
                              <Text style={[styles.timelineDuration, { color: theme.thickColor }]}>
                                {formatMinutesToDisplay(sess.durationMinutes)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      );
                    });
                  })()}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
};

export const CounsellorMobileUsageCard = MobileUsageModal;

const styles = StyleSheet.create({
  alertBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DC2626',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 8,
  },
  alertBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '700',
  },
  tabsRow: {
    flexDirection: 'row',
    borderRadius: 8,
    borderWidth: 1,
    padding: 3,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
    borderRadius: 6,
  },
  activeTabBtn: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  tabText: {
    fontSize: 12,
  },
  loadingBox: {
    paddingVertical: 24,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 12,
  },
  emptyBox: {
    paddingVertical: 30,
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 4,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  listContainer: {
    gap: 10,
  },
  counseleeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  devoteeInfo: {
    flex: 1,
    paddingRight: 8,
  },
  devoteeName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  devoteeSub: {
    fontSize: 11,
    marginTop: 2,
  },
  pendingPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  pendingPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  counseleeCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  counseleeTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  nightAlertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  nightAlertPillText: {
    color: '#DC2626',
    fontSize: 10.5,
    fontWeight: '700',
  },
  totalTimeText: {
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  viewDetailsText: {
    fontSize: 12,
    fontWeight: '600',
  },
  appChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  appChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  appChipText: {
    fontSize: 11,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  modalSubtitle: {
    fontSize: 11.5,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  modalContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 12,
  },
  totalHeroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  totalHeroLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  totalHeroValue: {
    fontSize: 26,
    fontWeight: '800',
    marginTop: 2,
  },
  totalHeroStats: {
    alignItems: 'flex-end',
    gap: 6,
  },
  heroStatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  heroStatText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  lateNightBanner: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    padding: 12,
    borderRadius: 10,
  },
  lateNightTitle: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
  lateNightSub: {
    color: '#991B1B',
    fontSize: 11.5,
    marginTop: 1,
  },
  sectionHeading: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  noAppsText: {
    fontSize: 12.5,
    fontStyle: 'italic',
  },
  appsTableCard: {
    borderWidth: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  appBreakdownRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  appBreakdownTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  appNameLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  appIconCircle: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appSummaryName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  appSessionsMeta: {
    fontSize: 11,
  },
  appDurationRight: {
    alignItems: 'flex-end',
  },
  appSummaryTotal: {
    fontSize: 14,
    fontWeight: '800',
  },
  appPercentageSub: {
    fontSize: 11,
    fontWeight: '600',
  },
  progressTrack: {
    height: 5,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  slotBlock: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  slotBlockNight: {
    backgroundColor: 'rgba(220, 38, 38, 0.03)',
    borderColor: '#FECACA',
  },
  slotHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  slotTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  slotTotalText: {
    fontSize: 12,
    fontWeight: '700',
  },
  timelineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 2,
    gap: 8,
  },
  timelineTime: {
    fontSize: 11,
    minWidth: 128,
  },
  timelineApp: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  timelineDuration: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
