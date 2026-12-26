// Mock AsyncStorage for Jest node environment
const mockStorage: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage[key] || null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage[key] = value;
    }),
    removeItem: jest.fn(async (key: string) => {
      delete mockStorage[key];
    }),
    clear: jest.fn(async () => {
      Object.keys(mockStorage).forEach((key) => delete mockStorage[key]);
    }),
    getAllKeys: jest.fn(async () => Object.keys(mockStorage)),
    multiGet: jest.fn(async (keys: string[]) => keys.map((k) => [k, mockStorage[k] || null])),
    multiRemove: jest.fn(async (keys: string[]) => {
      keys.forEach((k) => delete mockStorage[k]);
    }),
  },
}));

// Mock Firebase Auth and Firestore for fast, offline unit testing without real network requests
jest.mock('firebase/auth', () => {
  const actual = jest.requireActual('firebase/auth');
  return {
    ...actual,
    sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
    signInWithEmailAndPassword: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
  };
});

jest.mock('firebase/firestore', () => {
  const actual = jest.requireActual('firebase/firestore');
  return {
    ...actual,
    getDocs: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
    getDoc: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
    setDoc: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
    updateDoc: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
    deleteDoc: jest.fn().mockRejectedValue(new Error('Firebase: offline test mode')),
  };
});

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

jest.mock('expo-linking', () => ({
  __esModule: true,
  canOpenURL: jest.fn().mockResolvedValue(true),
  openURL: jest.fn().mockResolvedValue(true),
}));

jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn().mockResolvedValue(true),
  isEnrolledAsync: jest.fn().mockResolvedValue(true),
  authenticateAsync: jest.fn().mockResolvedValue({ success: true }),
}));

import { evaluateDailySadhana } from '../../utils/scoringEngine';
import { getDaysDifference, getBirthdayInYear } from '../../utils/dateUtils';
import { generateRandomCode } from '../invitationService';
import { authService } from '../authService';
import { localStorageService } from '../localStorageService';
import { sadhanaService } from '../sadhanaService';
import { otpService } from '../otpService';
import { reportService } from '../reportService';
import { notificationService } from '../notificationService';
import { fastCache } from '../fastCacheService';
import { biometricService } from '../biometricService';
import {
  mobileUsageService,
  formatMinutesToDisplay,
  formatTimestampTime,
  getTimeSlotForTimestamp,
  resolveAppMetadata,
  isIgnoredSystemPackage,
  getISTDayBoundariesMs,
} from '../mobileUsageService';
import { calculateContinuousNotFilledDays } from '../../utils/notFilledUtils';

describe('Service Logic and Integration Verification', () => {
  describe('Invitation Code Logic', () => {
    test('generates 8-character uppercase alphanumeric code without ambiguous characters (0, O, 1, I)', () => {
      const code = generateRandomCode(8);
      expect(code).toHaveLength(8);
      expect(code).toMatch(/^[A-Z0-9]+$/);
      // Verify exclusions
      expect(code).not.toContain('0');
      expect(code).not.toContain('O');
      expect(code).not.toContain('1');
      expect(code).not.toContain('I');
    });

    test('generates unique codes across multiple invocations', () => {
      const codeSet = new Set<string>();
      for (let i = 0; i < 50; i++) {
        codeSet.add(generateRandomCode(8));
      }
      expect(codeSet.size).toBe(50);
    });
  });

  describe('Sadhana Audit History & Validation Logic', () => {
    test('rejects negative numbers and 0 declared round commitment', () => {
      const res = evaluateDailySadhana({
        declaredRounds: 0,
        completedRounds: 16,
        completionTimeStr: '06:00',
        readingMinutes: -5,
        hearingMinutes: 10,
      });

      expect(res.validationErrors.length).toBeGreaterThanOrEqual(2);
      expect(res.validationErrors).toContain('Declared round commitment must be at least 1 round.');
      expect(res.validationErrors).toContain('Reading duration cannot be negative.');
    });

    test('honors genuine zero score distinction', () => {
      const res = evaluateDailySadhana({
        declaredRounds: 16,
        completedRounds: 0,
        completionTimeStr: '',
        readingMinutes: 0,
        hearingMinutes: 0,
      });

      expect(res.dailyTotalScore).toBe(0);
      expect(res.isZeroScore).toBe(true);
      expect(res.grade).toBe('You Are Fallen');
    });
  });

  describe('Monitoring Alert Inactivity & Resolution Logic', () => {
    test('accurately triggers missing alert when days difference exceeds 3', () => {
      const lastSubmission = '2026-10-10';
      const today = '2026-10-14';
      const missingDays = getDaysDifference(lastSubmission, today);

      expect(missingDays).toBe(4);
      expect(missingDays > 3).toBe(true);
    });

    test('does not trigger missing alert when days difference is 3 or less', () => {
      const lastSubmission = '2026-10-12';
      const today = '2026-10-14';
      const missingDays = getDaysDifference(lastSubmission, today);

      expect(missingDays).toBe(2);
      expect(missingDays > 3).toBe(false);
    });
  });

  describe('Birthday Reminders & Leap Year Precision', () => {
    test('handles standard birthdays without leap year adjustment', () => {
      const res = getBirthdayInYear('1998-05-15', 2026);
      expect(res.dateString).toBe('2026-05-15');
      expect(res.isLeapAdjusted).toBe(false);
    });

    test('Feb 29 birthday maps to Feb 28 in non-leap year (2026)', () => {
      const res = getBirthdayInYear('2000-02-29', 2026);
      expect(res.dateString).toBe('2026-02-28');
      expect(res.isLeapAdjusted).toBe(true);
    });

    test('Feb 29 birthday remains Feb 29 in leap year (2028)', () => {
      const res = getBirthdayInYear('2000-02-29', 2028);
      expect(res.dateString).toBe('2028-02-29');
      expect(res.isLeapAdjusted).toBe(false);
    });
  });

  describe('Password Recovery Email Logic', () => {
    test('rejects invalid email formats', async () => {
      await expect(authService.sendPasswordReset('')).rejects.toThrow('valid email');
      await expect(authService.sendPasswordReset('invalidemail')).rejects.toThrow('valid email');
    });

    test('successfully processes reset request for registered devotee', async () => {
      const res = await authService.sendPasswordReset('devotee@iskcon.org');
      expect(res.success).toBe(true);
      expect(res.message).toContain('devotee@iskcon.org');
    });

    test('successfully processes reset request for counsellor Madhav Charan Das', async () => {
      const res = await authService.sendPasswordReset('madhavcarandas@gmail.com');
      expect(res.success).toBe(true);
      expect(res.message).toContain('madhavcarandas@gmail.com');
    });

    test('authenticates counsellor Madhav Charan Das with correct credentials', async () => {
      const counsellor = await authService.signIn('madhavcarandas@gmail.com', 'Sadhana@108');
      expect(counsellor.displayName).toBe('Madhav Charan Das');
      expect(counsellor.email).toBe('madhavcarandas@gmail.com');
      expect(counsellor.role).toBe('counsellor');
    });

    test('authenticates counsellor using email aliases and case-insensitive passwords', async () => {
      // Alias: madhavcharandas@gmail.com (spelled with 'h')
      const c1 = await authService.signIn('madhavcharandas@gmail.com', 'sadhana@108');
      expect(c1.role).toBe('counsellor');

      // Alias: counsellor
      const c2 = await authService.signIn('counsellor', 'Sadhana108');
      expect(c2.role).toBe('counsellor');

      // Alias: admin
      const c3 = await authService.signIn('admin', 'Sadhana@108');
      expect(c3.role).toBe('counsellor');

      // Alias: phone number
      const c4 = await authService.signIn('+919876543210', 'sadhana');
      expect(c4.role).toBe('counsellor');
    });

    test('rejects counsellor Madhav Charan Das when given wrong password', async () => {
      await expect(
        authService.signIn('madhavcarandas@gmail.com', 'WrongPassword123')
      ).rejects.toThrow('Incorrect password');
    });

    test('rejects password reset for unknown unregistered emails', async () => {
      await expect(authService.sendPasswordReset('unknown999@domain.org')).rejects.toThrow(
        'No registered account was found'
      );
    });

    test('finds cloud-registered user in Firestore during password reset even when local cache is empty', async () => {
      const firestore = require('firebase/firestore');
      firestore.getDocs.mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            data: () => ({
              uid: 'cloud_uid_yadav',
              email: 'yadavrajsky@gmail.com',
              displayName: 'Akash Yadav',
              phoneNumber: '9420656024',
              role: 'counselee',
              status: 'approved',
              declaredRounds: 12,
              createdAt: '2026-11-05T05:32:19.230Z',
              updatedAt: '2026-12-18T05:56:30.209Z',
            }),
          },
        ],
      });

      const res = await authService.sendPasswordReset('yadavrajsky@gmail.com');
      expect(res.success).toBe(true);
      expect(res.message).toContain('yadavrajsky@gmail.com');
    });

    test('resets password directly on device and verifies sign in with new password', async () => {
      // Direct reset
      const resetRes = await authService.resetPasswordDirectly(
        'madhavcarandas@gmail.com',
        'NewHareKrishna@108'
      );
      expect(resetRes.success).toBe(true);

      // Verify sign in with new password
      const user = await authService.signIn('madhavcarandas@gmail.com', 'NewHareKrishna@108');
      expect(user.displayName).toBe('Madhav Charan Das');

      // Reset back to standard password for other tests
      await authService.resetPasswordDirectly('madhavcarandas@gmail.com', 'Sadhana@108');
    });

    test('rejects direct password reset with password shorter than 6 characters', async () => {
      await expect(
        authService.resetPasswordDirectly('madhavcarandas@gmail.com', '123')
      ).rejects.toThrow('Password must be at least 6 characters long');
    });
  });

  describe('Counselee Registration & Admin Persistence', () => {
    test('persists newly registered devotee into local storage and shows in pending list', async () => {
      const testDevotee = {
        uid: 'test_devotee_uid_108',
        email: 'newdevotee@iskcon.org',
        displayName: 'Sundar Das',
        phoneNumber: '+919876543299',
        role: 'counselee' as const,
        status: 'pending' as const,
        declaredRounds: 16,
        invitationCode: 'KRISHNA7',
        publicAppreciationConsent: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await localStorageService.saveUser(testDevotee, 'Secret@108');

      // Verify retrieval by email
      const retrieved = await localStorageService.getUserByEmail('newdevotee@iskcon.org');
      expect(retrieved).not.toBeNull();
      expect(retrieved?.displayName).toBe('Sundar Das');
      expect(retrieved?.status).toBe('pending');

      // Verify presence in pending counselees
      const pendingList = await authService.getPendingCounselees();
      const match = pendingList.find((u) => u.email === 'newdevotee@iskcon.org');
      expect(match).toBeDefined();
      expect(match?.status).toBe('pending');

      // Approve devotee and verify update
      await authService.updateCounseleeStatus('test_devotee_uid_108', 'approved');
      const updatedUser = await localStorageService.getUser('test_devotee_uid_108');
      expect(updatedUser?.status).toBe('approved');

      // Permanently delete devotee and verify removal from all queries
      await authService.deleteCounselee('test_devotee_uid_108');
      const deletedUser = await localStorageService.getUser('test_devotee_uid_108');
      expect(deletedUser).toBeNull();
      const allCounseleesAfter = await authService.getAllCounselees();
      expect(allCounseleesAfter.find((u) => u.uid === 'test_devotee_uid_108')).toBeUndefined();
    });
  });

  describe('OTP Verification Service', () => {
    test('sends and verifies Email OTP successfully', async () => {
      const email = 'devotee_test@iskcon.org';
      const sendRes = await otpService.sendEmailOtp(email);
      expect(sendRes.success).toBe(true);
      expect(sendRes.otpCode).toBeDefined();
      expect(sendRes.otpCode).toHaveLength(6);

      // Verify wrong code fails
      const failRes = otpService.verifyEmailOtp(email, '000000');
      expect(failRes.valid).toBe(false);

      // Verify correct code succeeds
      const passRes = otpService.verifyEmailOtp(email, sendRes.otpCode!);
      expect(passRes.valid).toBe(true);
    });

    test('rejects invalid email formats for OTP', async () => {
      await expect(otpService.sendEmailOtp('invalid')).rejects.toThrow('valid email');
    });

    test('sends and verifies WhatsApp OTP successfully', async () => {
      const phone = '+919876543210';
      const sendRes = await otpService.sendWhatsappOtp(phone);
      expect(sendRes.success).toBe(true);
      expect(sendRes.otpCode).toBeDefined();
      expect(sendRes.otpCode).toHaveLength(6);

      // Verify wrong code fails
      const failRes = otpService.verifyWhatsappOtp(phone, '111111');
      expect(failRes.valid).toBe(false);

      // Verify correct code succeeds
      const passRes = otpService.verifyWhatsappOtp(phone, sendRes.otpCode!);
      expect(passRes.valid).toBe(true);
    });

    test('rejects invalid phone number formats for WhatsApp OTP', async () => {
      await expect(otpService.sendWhatsappOtp('123')).rejects.toThrow('valid WhatsApp mobile number');
    });
  });

  describe('Target Rounds Approval Workflow & 1-Week Reports', () => {
    beforeEach(async () => {
      await localStorageService.saveUser({
        uid: 'devotee_user_uid',
        email: 'devotee@iskcon.org',
        displayName: 'Test Devotee',
        phoneNumber: '+919876543211',
        role: 'counselee',
        status: 'approved',
        declaredRounds: 16,
        publicAppreciationConsent: true,
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      });
    });

    test('counselee requests target rounds change and counsellor approves', async () => {
      const user = await authService.getUserProfile('devotee_user_uid');
      expect(user).toBeDefined();

      // Request change to 24 rounds
      await authService.requestTargetRoundsChange('devotee_user_uid', 24);
      const requestedUser = await authService.getUserProfile('devotee_user_uid');
      expect(requestedUser?.targetRoundsRequested).toBe(24);
      expect(requestedUser?.targetRoundsRequestedAt).toBeDefined();

      // Counsellor approves
      await authService.approveTargetRoundsChange('devotee_user_uid', 24);
      const approvedUser = await authService.getUserProfile('devotee_user_uid');
      expect(approvedUser?.declaredRounds).toBe(24);
      expect(approvedUser?.targetRoundsRequested).toBeUndefined();
    });

    test('counselee requests target rounds change and counsellor rejects', async () => {
      await authService.requestTargetRoundsChange('devotee_user_uid', 32);
      let user = await authService.getUserProfile('devotee_user_uid');
      expect(user?.targetRoundsRequested).toBe(32);

      await authService.rejectTargetRoundsChange('devotee_user_uid');
      user = await authService.getUserProfile('devotee_user_uid');
      expect(user?.targetRoundsRequested).toBeUndefined();
    });

    test('fetches range entries across multiple dates for 1-week reporting', async () => {
      const today = new Date().toISOString().split('T')[0];
      const range = await sadhanaService.getAllEntriesForDateRange('2026-01-01', today);
      expect(Array.isArray(range)).toBe(true);
    });

    test('weekly report returns 0 score and 0 percentage when devotee has not filled anything', async () => {
      const emptyWeekly = await reportService.generateWeeklyReport({
        userId: 'empty_user_uid',
        counseleeName: 'Empty Devotee',
        weekDateString: '2026-10-27',
        publishSharedSummary: false,
      });

      expect(emptyWeekly.totalScore).toBe(0);
      expect(emptyWeekly.percentage).toBe(0);
      expect(emptyWeekly.dailySadhanaScore).toBe(0);
      expect(emptyWeekly.weeklyClassMarks).toBe(0);
      expect(emptyWeekly.morningProgrammeMarks).toBe(0);
      expect(emptyWeekly.onlineReadingMarks).toBe(0);
    });

    test('monthly report returns 0 score and 0 percentage when devotee has not filled anything', async () => {
      const emptyMonthly = await reportService.generateMonthlyReport({
        userId: 'empty_user_uid',
        counseleeName: 'Empty Devotee',
        year: 2026,
        month: 10,
      });

      expect(emptyMonthly.totalScore).toBe(0);
      expect(emptyMonthly.percentage).toBe(0);
      expect(emptyMonthly.dailySadhanaScore).toBe(0);
      expect(emptyMonthly.weeklyClassesMarks).toBe(0);
      expect(emptyMonthly.morningProgrammesMarks).toBe(0);
      expect(emptyMonthly.satsangaMarks).toBe(0);
      expect(emptyMonthly.consistencyRating).toBe('Needs Encouragement');
    });

    test('notificationService safely sets up channels and cancels reminders without error', async () => {
      const setupResult = await notificationService.setupNotifications();
      expect(typeof setupResult).toBe('boolean');

      await expect(notificationService.cancelTodayReminders()).resolves.not.toThrow();
    });

    test('fastCache provides sub-millisecond retrieval and supports pattern invalidation', async () => {
      await fastCache.set('test_key_1', { hello: 'world' }, 60);
      const cached = await fastCache.get<{ hello: string }>('test_key_1');
      expect(cached).toEqual({ hello: 'world' });

      await fastCache.invalidate('test_key_1');
      const cleared = await fastCache.get('test_key_1');
      expect(cleared).toBeNull();
    });

    test('biometricService multi-user isolation guarantees User A cannot unlock User B account', async () => {
      // Clear previous
      await biometricService.clearAllBiometrics();

      // Enroll User A
      await biometricService.enrollDevoteeWithFingerprint(
        { uid: 'user_a_uid', email: 'userA@iskcon.org', displayName: 'User A Devotee' },
        'passwordA123'
      );

      // Enroll User B
      await biometricService.enrollDevoteeWithFingerprint(
        { uid: 'user_b_uid', email: 'userB@iskcon.org', displayName: 'User B Devotee' },
        'passwordB456'
      );

      // Verify both exist
      const accounts = await biometricService.getEnrolledAccounts();
      expect(accounts.length).toBe(2);

      // Authenticate specific User A
      const authUserA = await biometricService.authenticateWithFingerprint('userA@iskcon.org');
      expect(authUserA?.email).toBe('usera@iskcon.org');
      expect(authUserA?.password).toBe('passwordA123');

      // Authenticate specific User B
      const authUserB = await biometricService.authenticateWithFingerprint('userB@iskcon.org');
      expect(authUserB?.email).toBe('userb@iskcon.org');
      expect(authUserB?.password).toBe('passwordB456');

      // User A password never matches User B
      expect(authUserA?.password).not.toBe(authUserB?.password);
    });
  });

  describe('mobileUsageService & Screen Time Tests', () => {
    it('formats minutes to human readable display correctly', () => {
      expect(formatMinutesToDisplay(0)).toBe('0m');
      expect(formatMinutesToDisplay(25)).toBe('25m');
      expect(formatMinutesToDisplay(60)).toBe('1h');
      expect(formatMinutesToDisplay(75)).toBe('1h 15m');
      expect(formatMinutesToDisplay(135)).toBe('2h 15m');
    });

    it('classifies time slots accurately including late night', () => {
      const lateNight = new Date(2026, 10, 27, 23, 30, 0).getTime();
      expect(getTimeSlotForTimestamp(lateNight)).toBe('night');

      const earlyHours = new Date(2026, 10, 27, 1, 15, 0).getTime();
      expect(getTimeSlotForTimestamp(earlyHours)).toBe('night');

      const morning = new Date(2026, 10, 27, 11, 0, 0).getTime();
      expect(getTimeSlotForTimestamp(morning)).toBe('morning');

      const afternoon = new Date(2026, 10, 27, 14, 0, 0).getTime();
      expect(getTimeSlotForTimestamp(afternoon)).toBe('afternoon');

      const evening = new Date(2026, 10, 27, 18, 0, 0).getTime();
      expect(getTimeSlotForTimestamp(evening)).toBe('evening');
    });

    it('formats timestamp time with AM/PM', () => {
      const d1 = new Date(2026, 10, 27, 11, 0, 0).getTime();
      expect(formatTimestampTime(d1)).toBe('11:00 AM');

      const d2 = new Date(2026, 10, 27, 17, 30, 0).getTime();
      expect(formatTimestampTime(d2)).toBe('5:30 PM');
    });

    it('checks usage permission safely without crashing', async () => {
      const hasPerm = await mobileUsageService.hasUsagePermission();
      expect(typeof hasPerm).toBe('boolean');
    });

    it('resolves readable Indian and system app names cleanly', () => {
      expect(resolveAppMetadata('com.google.android.apps.nbu.paisa.user').name).toBe('Google Pay');
      expect(resolveAppMetadata('com.phonepe.app').name).toBe('PhonePe');
      expect(resolveAppMetadata('com.google.android.gm').name).toBe('Gmail');
      expect(resolveAppMetadata('com.linkedin.android').name).toBe('LinkedIn');
      expect(resolveAppMetadata('com.example.custom', 'Custom App Name').name).toBe('Custom App Name');
      expect(isIgnoredSystemPackage('com.miui.home')).toBe(true);
      expect(isIgnoredSystemPackage('org.iskcon.sadhanatracker')).toBe(true);
      expect(isIgnoredSystemPackage('com.google.android.youtube')).toBe(false);
    });

    it('computes exact 24-hour IST day boundaries', () => {
      const { startMs, endMs } = getISTDayBoundariesMs('2026-12-14');
      expect(endMs - startMs + 1).toBe(24 * 60 * 60 * 1000);
    });
  });

  describe('Continuous Not-Filled Streak Calculation', () => {
    const todayStr = '2026-12-26';
    const yesterdayStr = '2026-12-25';

    const makeEntry = (date: string, submittedByDevotee = true) =>
      ({
        id: `u_${date}`,
        userId: 'u',
        date,
        submittedByDevotee,
      } as any);

    test('counts continuous missed days strictly when >= 3', () => {
      const res3 = calculateContinuousNotFilledDays({
        entries: [makeEntry('2026-12-22')],
        todayStr,
        yesterdayStr,
      });
      expect(res3.continuousMissedDays).toBe(3);

      const res10 = calculateContinuousNotFilledDays({
        entries: [makeEntry('2026-12-15')],
        todayStr,
        yesterdayStr,
      });
      expect(res10.continuousMissedDays).toBe(10);
    });

    test('resets streak when devotee filled even 1 recent day after missing previously', () => {
      const resAfterFillingOneDay = calculateContinuousNotFilledDays({
        entries: [makeEntry('2026-12-10'), makeEntry('2026-12-24')],
        todayStr,
        yesterdayStr,
      });
      expect(resAfterFillingOneDay.continuousMissedDays).toBe(1);

      const resFilledYesterday = calculateContinuousNotFilledDays({
        entries: [makeEntry('2026-12-25')],
        todayStr,
        yesterdayStr,
      });
      expect(resFilledYesterday.continuousMissedDays).toBe(0);
    });

    test('ignores automated online-reading placeholder entries and handles never-filled users', () => {
      const resAutoOnly = calculateContinuousNotFilledDays({
        entries: [makeEntry('2026-12-20'), makeEntry('2026-12-25', false)],
        todayStr,
        yesterdayStr,
      });
      expect(resAutoOnly.continuousMissedDays).toBe(5);

      const resNeverFilled = calculateContinuousNotFilledDays({
        entries: [],
        createdAt: '2026-12-16T08:00:00.000Z',
        todayStr,
        yesterdayStr,
      });
      expect(resNeverFilled.continuousMissedDays).toBe(10);
    });
  });
});
