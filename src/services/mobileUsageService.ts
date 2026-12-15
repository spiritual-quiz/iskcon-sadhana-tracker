import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, getDocs, setDoc, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';
import { UserProfile } from '../types/auth';
import { formatDateToString, getNowInIST, getTodayDateStringIST } from '../utils/dateUtils';
import {
  AppSession,
  AppUsageSummary,
  DailyMobileUsageRecord,
  TimeSlot,
} from '../types/mobileUsage';

// Minimum duration in ms to record an app session (15 seconds) to filter accidental switches
const MIN_SESSION_DURATION_MS = 15 * 1000;

// Throttle interval for battery safety: sync at most once every 120 minutes on the same IST day
const SYNC_THROTTLE_MS = 120 * 60 * 1000;

const IST_OFFSET_MS = 330 * 60 * 1000;

interface AppMeta {
  name: string;
  icon: string;
  color: string;
  category: AppUsageSummary['category'];
}

const KNOWN_PACKAGES: Record<string, AppMeta> = {
  // Video & Entertainment
  'com.google.android.youtube': { name: 'YouTube', icon: 'logo-youtube', color: '#FF0000', category: 'video' },
  'com.google.android.apps.youtube.kids': { name: 'YouTube Kids', icon: 'logo-youtube', color: '#FF0000', category: 'video' },
  'com.google.android.apps.youtube.music': { name: 'YouTube Music', icon: 'musical-notes-outline', color: '#FF0000', category: 'video' },
  'com.netflix.mediaclient': { name: 'Netflix', icon: 'film-outline', color: '#E50914', category: 'video' },
  'com.amazon.avod.thirdpartyclient': { name: 'Prime Video', icon: 'videocam-outline', color: '#00A8E1', category: 'video' },
  'in.startv.hotstar': { name: 'JioHotstar', icon: 'play-circle-outline', color: '#1E40AF', category: 'video' },
  'com.jio.media.ondemand': { name: 'JioCinema', icon: 'play-circle-outline', color: '#D9008D', category: 'video' },
  'com.spotify.music': { name: 'Spotify', icon: 'musical-notes', color: '#1DB954', category: 'video' },

  // Chat & Messaging
  'com.whatsapp': { name: 'WhatsApp', icon: 'logo-whatsapp', color: '#25D366', category: 'chat' },
  'com.whatsapp.w4b': { name: 'WhatsApp Business', icon: 'logo-whatsapp', color: '#128C7E', category: 'chat' },
  'org.telegram.messenger': { name: 'Telegram', icon: 'paper-plane-outline', color: '#0088CC', category: 'chat' },
  'com.facebook.orca': { name: 'Messenger', icon: 'chatbubble-ellipses', color: '#0084FF', category: 'chat' },
  'com.google.android.apps.messaging': { name: 'Messages', icon: 'chatbox-outline', color: '#1A73E8', category: 'chat' },
  'com.google.android.apps.tachyon': { name: 'Google Meet', icon: 'videocam-outline', color: '#00897B', category: 'chat' },
  'us.zoom.videomeetings': { name: 'Zoom', icon: 'videocam-outline', color: '#2D8CFF', category: 'chat' },
  'com.discord': { name: 'Discord', icon: 'chatbubbles-outline', color: '#5865F2', category: 'chat' },

  // Social Media
  'com.instagram.android': { name: 'Instagram', icon: 'logo-instagram', color: '#E1306C', category: 'social' },
  'com.facebook.katana': { name: 'Facebook', icon: 'logo-facebook', color: '#1877F2', category: 'social' },
  'com.twitter.android': { name: 'X (Twitter)', icon: 'logo-twitter', color: '#111827', category: 'social' },
  'com.x.android': { name: 'X (Twitter)', icon: 'logo-twitter', color: '#111827', category: 'social' },
  'com.snapchat.android': { name: 'Snapchat', icon: 'chatbubble-outline', color: '#EAB308', category: 'social' },
  'com.linkedin.android': { name: 'LinkedIn', icon: 'logo-linkedin', color: '#0A66C2', category: 'social' },
  'com.reddit.frontpage': { name: 'Reddit', icon: 'logo-reddit', color: '#FF4500', category: 'social' },
  'com.pinterest': { name: 'Pinterest', icon: 'images-outline', color: '#E60023', category: 'social' },

  // Browsers & Search
  'com.android.chrome': { name: 'Chrome Browser', icon: 'globe-outline', color: '#4285F4', category: 'browser' },
  'org.mozilla.firefox': { name: 'Firefox Browser', icon: 'globe-outline', color: '#FF7139', category: 'browser' },
  'com.opera.browser': { name: 'Opera Browser', icon: 'globe-outline', color: '#FF1B2D', category: 'browser' },
  'com.microsoft.emmx': { name: 'Edge Browser', icon: 'globe-outline', color: '#0078D7', category: 'browser' },
  'com.brave.browser': { name: 'Brave Browser', icon: 'globe-outline', color: '#FB542B', category: 'browser' },
  'com.sec.android.app.sbrowser': { name: 'Samsung Internet', icon: 'globe-outline', color: '#6366F1', category: 'browser' },
  'com.google.android.googlequicksearchbox': { name: 'Google Search', icon: 'search-outline', color: '#4285F4', category: 'browser' },

  // Finance & UPI
  'com.google.android.apps.nbu.paisa.user': { name: 'Google Pay', icon: 'wallet-outline', color: '#1A73E8', category: 'utility' },
  'com.phonepe.app': { name: 'PhonePe', icon: 'wallet-outline', color: '#5F259F', category: 'utility' },
  'net.one97.paytm': { name: 'Paytm', icon: 'wallet-outline', color: '#00BAF2', category: 'utility' },
  'com.dreamplug.androidapp': { name: 'CRED', icon: 'card-outline', color: '#111827', category: 'utility' },
  'com.kotak811mobilebankingapp.instantsavingsupiscanandpayrecharge': { name: 'Kotak811', icon: 'card-outline', color: '#DC2626', category: 'utility' },
  'in.org.npci.upiapp': { name: 'BHIM UPI', icon: 'wallet-outline', color: '#F97316', category: 'utility' },

  // Shopping & Delivery
  'in.amazon.mShop.android.shopping': { name: 'Amazon', icon: 'cart-outline', color: '#FF9900', category: 'other' },
  'com.flipkart.android': { name: 'Flipkart', icon: 'cart-outline', color: '#2874F0', category: 'other' },
  'com.blinkit.delivery': { name: 'Blinkit', icon: 'basket-outline', color: '#F59E0B', category: 'other' },
  'com.application.zomato': { name: 'Zomato', icon: 'restaurant-outline', color: '#E23744', category: 'other' },
  'in.swiggy.android': { name: 'Swiggy', icon: 'restaurant-outline', color: '#FC8019', category: 'other' },
  'com.meesho.supply': { name: 'Meesho', icon: 'bag-outline', color: '#F43397', category: 'other' },

  // Productivity, Calls & System Utilities
  'com.google.android.gm': { name: 'Gmail', icon: 'mail-outline', color: '#EA4335', category: 'utility' },
  'com.google.android.apps.docs': { name: 'Google Docs / Drive', icon: 'document-text-outline', color: '#4285F4', category: 'utility' },
  'com.google.android.apps.docs.editors.sheets': { name: 'Google Sheets', icon: 'grid-outline', color: '#0F9D58', category: 'utility' },
  'com.google.android.apps.maps': { name: 'Google Maps', icon: 'map-outline', color: '#34A853', category: 'utility' },
  'com.google.android.apps.photos': { name: 'Google Photos', icon: 'images-outline', color: '#4285F4', category: 'utility' },
  'com.miui.gallery': { name: 'Gallery', icon: 'images-outline', color: '#F59E0B', category: 'utility' },
  'com.vivo.gallery': { name: 'Gallery', icon: 'images-outline', color: '#3B82F6', category: 'utility' },
  'com.google.android.apps.nbu.files': { name: 'Files by Google', icon: 'folder-outline', color: '#2563EB', category: 'utility' },
  'com.android.vending': { name: 'Google Play Store', icon: 'logo-google-playstore', color: '#01875F', category: 'utility' },
  'com.openai.chatgpt': { name: 'ChatGPT', icon: 'sparkles-outline', color: '#10A37F', category: 'utility' },
  'com.truecaller': { name: 'Truecaller', icon: 'call-outline', color: '#0087FF', category: 'utility' },
  'com.google.android.dialer': { name: 'Phone (Dialer)', icon: 'call-outline', color: '#16A34A', category: 'utility' },
  'com.android.dialer': { name: 'Phone (Dialer)', icon: 'call-outline', color: '#16A34A', category: 'utility' },
  'com.samsung.android.dialer': { name: 'Phone (Dialer)', icon: 'call-outline', color: '#16A34A', category: 'utility' },
  'com.android.incallui': { name: 'Phone Call Screen', icon: 'call-outline', color: '#15803D', category: 'utility' },
  'com.samsung.android.incallui': { name: 'Phone Call Screen', icon: 'call-outline', color: '#15803D', category: 'utility' },
  'com.android.contacts': { name: 'Contacts', icon: 'people-outline', color: '#2563EB', category: 'utility' },
  'com.android.deskclock': { name: 'Clock & Alarm', icon: 'alarm-outline', color: '#64748B', category: 'utility' },
  'com.google.android.deskclock': { name: 'Clock & Alarm', icon: 'alarm-outline', color: '#2563EB', category: 'utility' },
  'com.coloros.alarmclock': { name: 'Clock & Alarm', icon: 'alarm-outline', color: '#64748B', category: 'utility' },
  'droom.sleepIfUCan': { name: 'Alarmy', icon: 'alarm-outline', color: '#EF4444', category: 'utility' },
  'com.android.camera': { name: 'Camera', icon: 'camera-outline', color: '#475569', category: 'utility' },
  'com.sec.android.app.camera': { name: 'Camera', icon: 'camera-outline', color: '#475569', category: 'utility' },
  'com.indeed.android.jobsearch': { name: 'Indeed Job Search', icon: 'briefcase-outline', color: '#2164F3', category: 'utility' },
};

const IGNORED_SYSTEM_EXACT = new Set([
  'org.iskcon.sadhanatracker',
  'com.android.systemui',
  'com.miui.home',
  'com.mi.android.globallauncher',
  'com.sec.android.app.launcher',
  'com.oppo.launcher',
  'com.vivo.launcher',
  'com.oneplus.launcher',
  'com.huawei.android.launcher',
  'com.google.android.apps.nexuslauncher',
  'com.transsion.hilauncher',
  'com.transsion.xoslauncher',
  'com.google.android.photopicker',
  'com.google.android.permissioncontroller',
  'com.android.permissioncontroller',
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
]);

export const isIgnoredSystemPackage = (pkg: string): boolean => {
  if (!pkg) return true;
  const lower = pkg.toLowerCase();
  if (IGNORED_SYSTEM_EXACT.has(lower)) return true;
  if (lower.includes('launcher') || lower.includes('settings') || lower.includes('permissioncontroller')) {
    return true;
  }
  return false;
};

const formatFallbackPackageName = (pkg: string): string => {
  const parts = pkg.split('.').filter(Boolean);
  let candidate = parts[parts.length - 1] || 'App';
  if (
    ['app', 'android', 'user', 'client', 'mobile', 'main'].includes(candidate.toLowerCase()) &&
    parts.length >= 2
  ) {
    candidate = parts[parts.length - 2];
  }
  return candidate.charAt(0).toUpperCase() + candidate.slice(1);
};

export const resolveAppMetadata = (pkg: string, nativeLabel?: string): AppMeta => {
  if (KNOWN_PACKAGES[pkg]) {
    return KNOWN_PACKAGES[pkg];
  }
  const cleanLabel =
    nativeLabel && nativeLabel.trim() && nativeLabel !== pkg
      ? nativeLabel.trim()
      : formatFallbackPackageName(pkg);

  return {
    name: cleanLabel,
    icon: 'apps-outline',
    color: '#64748B',
    category: 'other',
  };
};

// Internal helper to safely get native module methods
const getNativeModule = () => {
  if (Platform.OS !== 'android') return null;
  try {
    // Dynamic require so tests and other platforms don't crash
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nativeModule = require('rn-app-usage-stats');
    return nativeModule;
  } catch {
    return null;
  }
};

export const formatMinutesToDisplay = (minutes: number): string => {
  if (!minutes || minutes <= 0) return '0m';
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
};

export const formatTimestampTime = (ms: number): string => {
  const d = new Date(ms);
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12; // 0 hour should be 12
  const minutesStr = minutes < 10 ? '0' + minutes : String(minutes);
  return `${hours}:${minutesStr} ${ampm}`;
};

export const getTimeSlotForTimestamp = (ms: number): TimeSlot => {
  const d = new Date(ms);
  const hour = d.getHours();
  // Night: 10:00 PM (22) to 4:00 AM (4)
  if (hour >= 22 || hour < 4) return 'night';
  // Morning: 4:00 AM (4) to 12:00 PM (12)
  if (hour >= 4 && hour < 12) return 'morning';
  // Afternoon: 12:00 PM (12) to 5:00 PM (17)
  if (hour >= 12 && hour < 17) return 'afternoon';
  // Evening: 5:00 PM (17) to 10:00 PM (22)
  return 'evening';
};

/**
 * Compute start/end UTC timestamps (ms) for a YYYY-MM-DD date in IST (UTC+05:30)
 */
export const getISTDayBoundariesMs = (dateStr: string): { startMs: number; endMs: number } => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  const endMs = startMs + 24 * 60 * 60 * 1000 - 1;
  return { startMs, endMs };
};

/**
 * Get YYYY-MM-DD in IST shifted by daysDelta (e.g. -1 for yesterday)
 */
export const getDateStringOffsetIST = (daysDelta: number): string => {
  const istNow = getNowInIST();
  const shifted = new Date(istNow.getTime() + daysDelta * 24 * 60 * 60 * 1000);
  return formatDateToString(shifted);
};

interface RawUsageSession {
  packageName: string;
  startTime: number;
  endTime: number;
}

/**
 * Build a DailyMobileUsageRecord for a single IST calendar date window [windowStart, windowEnd]
 */
const buildDailyRecordForWindow = (params: {
  user: UserProfile;
  dateStr: string;
  windowStartMs: number;
  windowEndMs: number;
  sessionsByPackage: Record<string, RawUsageSession[]>;
  nativeLabels: Map<string, string>;
}): DailyMobileUsageRecord => {
  const { user, dateStr, windowStartMs, windowEndMs, sessionsByPackage, nativeLabels } = params;

  const hourlyUsage = new Array(24).fill(0);
  const appSummaries: AppUsageSummary[] = [];
  const nightSessions: AppSession[] = [];
  let totalScreenMinutes = 0;
  let totalNightMinutes = 0;

  for (const [pkg, rawSessions] of Object.entries(sessionsByPackage)) {
    if (!Array.isArray(rawSessions) || rawSessions.length === 0) continue;
    if (isIgnoredSystemPackage(pkg)) continue;

    const meta = resolveAppMetadata(pkg, nativeLabels.get(pkg));
    const validSessions: AppSession[] = [];
    let appTotalMinutes = 0;

    for (const s of rawSessions) {
      // Clip session to this exact calendar day's [windowStartMs, windowEndMs]
      const clippedStart = Math.max(s.startTime, windowStartMs);
      const clippedEnd = Math.min(s.endTime, windowEndMs);
      const durationMs = clippedEnd - clippedStart;
      if (durationMs < MIN_SESSION_DURATION_MS) continue;

      const durationMin = Math.round((durationMs / (1000 * 60)) * 10) / 10;
      if (durationMin <= 0) continue;

      const slot = getTimeSlotForTimestamp(clippedStart);
      const startHourIST = new Date(clippedStart + IST_OFFSET_MS).getUTCHours();

      hourlyUsage[startHourIST] = Math.round((hourlyUsage[startHourIST] + durationMin) * 10) / 10;

      const sessionObj: AppSession = {
        appName: meta.name,
        packageName: pkg,
        startTime: clippedStart,
        endTime: clippedEnd,
        durationMinutes: durationMin,
        timeSlot: slot,
        startTimeFormatted: formatTimestampTime(clippedStart),
        endTimeFormatted: formatTimestampTime(clippedEnd),
      };

      validSessions.push(sessionObj);
      appTotalMinutes += durationMin;

      if (slot === 'night') {
        nightSessions.push(sessionObj);
        totalNightMinutes += durationMin;
      }
    }

    if (validSessions.length > 0) {
      validSessions.sort((a, b) => a.startTime - b.startTime);

      appSummaries.push({
        appName: meta.name,
        packageName: pkg,
        iconName: meta.icon,
        iconColor: meta.color,
        totalMinutes: Math.round(appTotalMinutes),
        percentage: 0,
        sessionsCount: validSessions.length,
        sessions: validSessions,
        category: meta.category,
      });

      totalScreenMinutes += appTotalMinutes;
    }
  }

  totalScreenMinutes = Math.round(totalScreenMinutes);
  appSummaries.forEach((app) => {
    app.percentage = totalScreenMinutes > 0 ? Math.round((app.totalMinutes / totalScreenMinutes) * 100) : 0;
  });
  appSummaries.sort((a, b) => b.totalMinutes - a.totalMinutes);
  nightSessions.sort((a, b) => a.startTime - b.startTime);

  return {
    id: `${user.uid}_${dateStr}`,
    uid: user.uid,
    counseleeName: user.displayName || 'Devotee',
    counseleeEmail: user.email || '',
    counseleePhone: user.phoneNumber || '',
    date: dateStr,
    totalScreenMinutes,
    nightUsageMinutes: Math.round(totalNightMinutes),
    nightSessions,
    hasLateNightActivity: totalNightMinutes >= 5,
    apps: appSummaries,
    hourlyUsage,
    syncedAt: new Date().toISOString(),
    permissionGranted: true,
  };
};

export const mobileUsageService = {
  /**
   * Check if Android Usage Access permission has been granted by the counselee
   */
  hasUsagePermission: async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return false;
    const mod = getNativeModule();
    if (!mod || typeof mod.hasUsageStatsPermission !== 'function') return false;
    try {
      const granted = await mod.hasUsageStatsPermission();
      await AsyncStorage.setItem('mobile_usage_permission_granted', granted ? 'true' : 'false');
      return Boolean(granted);
    } catch {
      return false;
    }
  },

  /**
   * Request Android Usage Access permission by opening system settings
   */
  requestUsagePermission: async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return false;
    const mod = getNativeModule();
    if (!mod || typeof mod.requestUsageStatsPermission !== 'function') return false;
    try {
      const granted = await mod.requestUsageStatsPermission();
      await AsyncStorage.setItem('mobile_usage_permission_granted', granted ? 'true' : 'false');
      return Boolean(granted);
    } catch {
      return false;
    }
  },

  /**
   * Battery-safe sync method:
   * Called when Counselee opens Home or submits Sadhana.
   * Throttled on the same IST day to at most once every 2 hours (resets immediately at midnight IST).
   * Splits and syncs BOTH Yesterday (full 24h IST) and Today (12 AM to now IST) in one quick native query.
   */
  syncCounseleeUsageIfDue: async (
    user: UserProfile,
    force = false
  ): Promise<DailyMobileUsageRecord | null> => {
    if (!user || user.role === 'counsellor') return null;

    const now = Date.now();
    const todayStr = getTodayDateStringIST();
    const yesterdayStr = getDateStringOffsetIST(-1);

    const [lastSyncStr, lastSyncDate] = await Promise.all([
      AsyncStorage.getItem('mobile_usage_last_sync_time'),
      AsyncStorage.getItem('mobile_usage_last_sync_date'),
    ]);
    const lastSync = lastSyncStr ? parseInt(lastSyncStr, 10) : 0;

    // Throttle only if on the SAME IST calendar day; crossing midnight allows an immediate sync
    if (!force && lastSyncDate === todayStr && now - lastSync < SYNC_THROTTLE_MS) {
      return null;
    }

    const hasPermission = await mobileUsageService.hasUsagePermission();
    if (!hasPermission) {
      return null;
    }

    const mod = getNativeModule();
    if (!mod || typeof mod.queryAppUsageSessions !== 'function') return null;

    try {
      const { startMs: yesterdayStartMs, endMs: yesterdayEndMs } = getISTDayBoundariesMs(yesterdayStr);
      const { startMs: todayStartMs } = getISTDayBoundariesMs(todayStr);

      // Single native call covering Yesterday 00:00 IST through Today now
      const sessionsByPackage: Record<string, RawUsageSession[]> =
        await mod.queryAppUsageSessions(yesterdayStartMs, now);

      if (!sessionsByPackage || typeof sessionsByPackage !== 'object') return null;

      // Resolve real human-readable Android app names directly from device PackageManager
      const nativeLabels = new Map<string, string>();
      if (typeof mod.queryUsageApps === 'function') {
        try {
          const usageApps: { appName: string; packageName: string }[] = await mod.queryUsageApps(
            yesterdayStartMs,
            now
          );
          if (Array.isArray(usageApps)) {
            usageApps.forEach((item) => {
              if (item?.packageName && item?.appName) {
                nativeLabels.set(item.packageName, item.appName);
              }
            });
          }
        } catch {
          // Optional enhancement; KNOWN_PACKAGES fallback handles names cleanly
        }
      }

      const yesterdayRecord = buildDailyRecordForWindow({
        user,
        dateStr: yesterdayStr,
        windowStartMs: yesterdayStartMs,
        windowEndMs: yesterdayEndMs,
        sessionsByPackage,
        nativeLabels,
      });

      const todayRecord = buildDailyRecordForWindow({
        user,
        dateStr: todayStr,
        windowStartMs: todayStartMs,
        windowEndMs: now,
        sessionsByPackage,
        nativeLabels,
      });

      // Upload Yesterday if Android OS returned valid usage sessions for yesterday
      const uploadTasks: Promise<void>[] = [];
      if (yesterdayRecord.apps.length > 0 && yesterdayRecord.totalScreenMinutes > 0) {
        uploadTasks.push(setDoc(doc(db, 'mobile_usage', yesterdayRecord.id), yesterdayRecord, { merge: true }));
      }
      // Always upload Today's record so Counsellor knows today's sync succeeded
      uploadTasks.push(setDoc(doc(db, 'mobile_usage', todayRecord.id), todayRecord, { merge: true }));

      await Promise.all(uploadTasks);

      await AsyncStorage.setItem('mobile_usage_last_sync_time', String(now));
      await AsyncStorage.setItem('mobile_usage_last_sync_date', todayStr);
      await AsyncStorage.setItem(`mobile_usage_cache_${todayStr}`, JSON.stringify(todayRecord));

      return todayRecord;
    } catch {
      return null;
    }
  },

  /**
   * Counsellor: Fetch all counselees' mobile usage records for a specific date
   */
  getDailyUsageForCounsellor: async (dateStr: string): Promise<DailyMobileUsageRecord[]> => {
    try {
      const q = query(collection(db, 'mobile_usage'), where('date', '==', dateStr));
      const snap = await getDocs(q);
      const results: DailyMobileUsageRecord[] = [];
      snap.forEach((d) => {
        results.push(d.data() as DailyMobileUsageRecord);
      });
      return results;
    } catch {
      return [];
    }
  },

  /**
   * Counsellor: Fetch date range usage for weekly or monthly view
   */
  getWeeklyOrMonthlyUsageForCounsellor: async (
    startDateStr: string,
    endDateStr: string
  ): Promise<DailyMobileUsageRecord[]> => {
    try {
      const q = query(
        collection(db, 'mobile_usage'),
        where('date', '>=', startDateStr),
        where('date', '<=', endDateStr)
      );
      const snap = await getDocs(q);
      const results: DailyMobileUsageRecord[] = [];
      snap.forEach((d) => {
        results.push(d.data() as DailyMobileUsageRecord);
      });
      return results;
    } catch {
      return [];
    }
  },
};
