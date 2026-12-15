import React, { useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Keyboard,
  Platform,
  Modal,
  TouchableWithoutFeedback,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../../constants/theme';
import { useTheme } from '../../context/ThemeContext';
import { Header } from '../../components/Header';
import { useAuth } from '../../context/AuthContext';
import { sadhanaService } from '../../services/sadhanaService';
import { attendanceService } from '../../services/attendanceService';
import { notificationService } from '../../services/notificationService';
import { reportService } from '../../services/reportService';
import { mobileUsageService } from '../../services/mobileUsageService';
import { fastCache } from '../../services/fastCacheService';
import { evaluateDailySadhana, calculateGrade } from '../../utils/scoringEngine';
import {
  getTodayDateStringIST,
  calculateSleepDurationMinutes,
  formatMinutesToHours,
  getWeekDetails,
  formatDateToDevoteeFormat,
} from '../../utils/dateUtils';
import { SadhanaEntry, MonthlySatsangStatus } from '../../types/sadhana';
import { TimeSelectorModal } from '../../components/TimeSelectorModal';
import { PastDateSelectorModal } from '../../components/PastDateSelectorModal';
import { showCrossPlatformAlert } from '../../utils/alertUtils';
import { CardSkeleton, RowListSkeleton } from '../../components/SkeletonLoader';

export const DailySadhanaScreen = ({ navigation }: any) => {
  const insets = useSafeAreaInsets();
  const { user, updateDeclaredRounds, requestDeclaredRoundsChange, cancelDeclaredRoundsRequest } = useAuth();
  const { theme } = useTheme();
  const todayStr = getTodayDateStringIST();

  // Date selection states
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [showDatePicker, setShowDatePicker] = useState<boolean>(false);

  // Time picker modal states
  const [timePickerTarget, setTimePickerTarget] = useState<
    'japa' | 'sleep' | 'wake' | null
  >(null);

  // Edit Declared Commitment Modal state
  const [showEditDeclaredModal, setShowEditDeclaredModal] = useState<boolean>(false);
  const [newDeclaredTarget, setNewDeclaredTarget] = useState<string>(
    user?.declaredRounds ? String(user.declaredRounds) : '16'
  );

  // Form states - initialize fresh entries with empty/0 values so all marks start at 0
  const [declaredRounds, setDeclaredRounds] = useState<string>(
    user?.declaredRounds ? String(user.declaredRounds) : '16'
  );
  const [completedRounds, setCompletedRounds] = useState<string>('');
  const [completionTime, setCompletionTime] = useState<string>('');

  const [readingMinutes, setReadingMinutes] = useState<string>('');
  const [hearingMinutes, setHearingMinutes] = useState<string>('');

  const [sleepTime, setSleepTime] = useState<string>('');
  const [wakeUpTime, setWakeUpTime] = useState<string>('');
  const [restMinutes, setRestMinutes] = useState<string>('');

  // E. Online Reading Session (Monday to Friday, 10 Marks)
  const [onlineReadingAttended, setOnlineReadingAttended] = useState<boolean>(false);
  const [weekReadingMap, setWeekReadingMap] = useState<{ [dateStr: string]: boolean }>({});
  const [isUpdatingReading, setIsUpdatingReading] = useState<boolean>(false);

  // Weekly Morning Programme Session (Weekly, 50 Marks)
  const [morningProgrammeAttended, setMorningProgrammeAttended] = useState<boolean>(false);

  // F. Service (Weekly, 10 Marks)
  const [serviceAttended, setServiceAttended] = useState<boolean>(false);

  // G. Monthly Satsang (Dynamic, 50 Marks)
  const [monthlySatsangStatus, setMonthlySatsangStatus] = useState<MonthlySatsangStatus>('not_conducted');
  const [isUpdatingSatsang, setIsUpdatingSatsang] = useState<boolean>(false);

  // H. Monthly Meeting with Counsellor (Monthly, 50 Marks)
  const [monthlyMeetingAttended, setMonthlyMeetingAttended] = useState<boolean>(false);

  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [existingEntry, setExistingEntry] = useState<SadhanaEntry | null>(null);

  // An entry is considered an already submitted card ONLY if it was previously filled and submitted by devotee
  const isAlreadySubmitted = Boolean(
    existingEntry &&
      (existingEntry.submittedByDevotee === true ||
        (existingEntry.submittedByDevotee !== false &&
          existingEntry.createdAt &&
          existingEntry.dailyTotalScore !== undefined &&
          existingEntry.completionTimeStr &&
          existingEntry.completedRounds !== undefined &&
          existingEntry.correctionReason !== 'Recorded Online Reading Session attendance'))
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'offline' | 'saving' | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState<number>(0);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboardHeight(e.endCoordinates.height)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Helper to check if selectedDate is Monday through Friday
  const isWeekday = () => {
    if (!selectedDate) return true;
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dayOfWeek = new Date(y, m - 1, d, 12, 0, 0).getDay();
    return dayOfWeek >= 1 && dayOfWeek <= 5; // 1=Mon, 5=Fri
  };

  // Helper to check if selectedDate is Saturday or Sunday
  const isWeekend = () => {
    if (!selectedDate) return false;
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dayOfWeek = new Date(y, m - 1, d, 12, 0, 0).getDay();
    return dayOfWeek === 0 || dayOfWeek === 6; // 0=Sun, 6=Sat
  };

  // Helper to check if selectedDate is during the last three days of the month
  const isMonthEnd = () => {
    if (!selectedDate) return false;
    const [y, m, d] = selectedDate.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    if (daysInMonth === 31) {
      return d >= 29; // 29, 30, 31 (last 3 days)
    } else if (daysInMonth === 30) {
      return d >= 27; // 27th through 30th (per specification)
    } else {
      // February: calculates last 3 days based on actual days (including leap years)
      return d >= daysInMonth - 2;
    }
  };

  const [hasLoadedInitial, setHasLoadedInitial] = useState<boolean>(false);

  // Guarantee 6pm and 9pm sadhana reminders are scheduled in Android AlarmManager
  useEffect(() => {
    if (user && user.role !== 'counsellor') {
      notificationService.scheduleDailyReminders(user).catch(() => {});
    }
  }, [user]);

  // Background sync any pending offline sadhana entries when user opens sadhana screen
  useEffect(() => {
    if (user?.uid) {
      sadhanaService.syncPendingOfflineEntries(user.uid).catch(() => {});
    }
  }, [user?.uid]);

  // Load entry, week reading attendance, and monthly satsanga for selected date
  useEffect(() => {
    loadDateEntry(selectedDate);
  }, [selectedDate, user?.uid]);

  const loadDateEntry = async (date: string) => {
    if (!user?.uid) return;
    if (!hasLoadedInitial) setIsLoading(true);
    try {
      const entry = await sadhanaService.getDailyEntry(user.uid, date);
      setExistingEntry(entry);
      const isDevoteeSubmittedEntry = Boolean(
        entry &&
          (entry.submittedByDevotee === true ||
            (entry.submittedByDevotee !== false &&
              entry.createdAt &&
              entry.dailyTotalScore !== undefined &&
              entry.completionTimeStr &&
              entry.completedRounds !== undefined &&
              entry.correctionReason !== 'Recorded Online Reading Session attendance'))
      );
      if (isDevoteeSubmittedEntry && entry) {
        if (entry.isCloudSynced === false) {
          setSyncStatus('saving');
          sadhanaService
            .syncUnsyncedEntry(entry)
            .then((synced) => {
              setSyncStatus(synced ? 'synced' : 'offline');
            })
            .catch(() => setSyncStatus('offline'));
        } else {
          setSyncStatus('synced');
        }
        setDeclaredRounds(String(entry.declaredRounds));
        setCompletedRounds(String(entry.completedRounds));
        setCompletionTime(entry.completionTimeStr || '');
        setReadingMinutes(String(entry.readingMinutes));
        setHearingMinutes(String(entry.hearingMinutes));
        setSleepTime(entry.sleepTimeStr || '');
        setWakeUpTime(entry.wakeUpTimeStr || '');
        setRestMinutes(String(entry.restMinutes || 0));
        setOnlineReadingAttended(entry.onlineReadingAttended ?? false);
        setMorningProgrammeAttended(entry.morningProgrammeAttended ?? false);
        setServiceAttended(entry.serviceAttended ?? false);
        setMonthlyMeetingAttended(entry.monthlyMeetingAttended ?? false);
      } else {
        // Fresh unsubmitted entry (all inputs empty/clean until user enters):
        const defaultRounds = user.declaredRounds ? String(user.declaredRounds) : '16';
        setDeclaredRounds(defaultRounds);
        // Pre-fill rounds from Digital Japa Mala if chanted today
        const savedMalaRounds = await AsyncStorage.getItem(`japa_rounds_${date}`);
        if (savedMalaRounds && parseInt(savedMalaRounds, 10) > 0) {
          setCompletedRounds(savedMalaRounds);
        } else {
          setCompletedRounds('');
        }
        setCompletionTime('');
        setReadingMinutes(''); // Empty until devotee enters
        setHearingMinutes(''); // Empty until devotee enters
        setSleepTime(''); // Empty until devotee selects
        setWakeUpTime(''); // Empty until devotee selects
        setRestMinutes(''); // Empty until devotee enters
        setOnlineReadingAttended(entry?.onlineReadingAttended ?? false);
        setMorningProgrammeAttended(entry?.morningProgrammeAttended ?? false);
        setServiceAttended(entry?.serviceAttended ?? false);
        setMonthlyMeetingAttended(entry?.monthlyMeetingAttended ?? false);
        setCorrectionReason('');
        setSyncStatus(null);
      }

      setHasLoadedInitial(true);

      // Load counsellor-evaluated monthly meeting attendance (managed under Counselor)
      try {
        const monthId = date.substring(0, 7);
        const counsellorMeeting = await attendanceService.getMonthlyMeetingForUser(user.uid, monthId);
        if (counsellorMeeting) {
          setMonthlyMeetingAttended(counsellorMeeting.attended || counsellorMeeting.status === 'attended');
        } else if (entry) {
          setMonthlyMeetingAttended(entry.monthlyMeetingAttended ?? false);
        } else {
          setMonthlyMeetingAttended(false);
        }
      } catch {}

      // Load weekly reading attendance for Monday through Friday
      const week = getWeekDetails(date);
      const monToFriDates = week.dates.slice(0, 5);
      const weekEntries = await sadhanaService.getEntriesForDateRange(
        user.uid,
        monToFriDates[0],
        monToFriDates[4]
      );
      const readingMap: { [d: string]: boolean } = {};
      monToFriDates.forEach((d) => {
        const matching = weekEntries.find((e) => e.date === d);
        readingMap[d] = matching?.onlineReadingAttended ?? false;
      });
      if (entry && monToFriDates.includes(date)) {
        readingMap[date] = entry.onlineReadingAttended ?? false;
      }
      setWeekReadingMap(readingMap);

      // Load monthly satsanga record for this month
      const monthId = date.substring(0, 7);
      const satsangaRecord = await attendanceService.getMonthlySatsangaForUser(user.uid, monthId);
      if (satsangaRecord) {
        setMonthlySatsangStatus(
          satsangaRecord.status ||
          (satsangaRecord.attended
            ? 'attended'
            : satsangaRecord.conducted !== false
            ? 'absent'
            : 'not_conducted')
        );
      } else {
        setMonthlySatsangStatus('not_conducted');
      }
    } catch (e) {
      console.warn('Error loading daily entry:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSetWeekdayAttendance = async (dateStr: string, attended: boolean) => {
    if (!user?.uid) return;

    const todayStr = getTodayDateStringIST();
    if (dateStr > todayStr) {
      Alert.alert(
        'Future Attendance Not Allowed',
        'You can only mark attendance for today or past reading sessions. Attendance cannot be recorded for future dates.'
      );
      return;
    }

    // Immediately update local UI state for instant responsiveness
    setWeekReadingMap((prev) => ({ ...prev, [dateStr]: attended }));
    if (dateStr === selectedDate) {
      setOnlineReadingAttended(attended);
    }

    try {
      setIsUpdatingReading(true);
      await sadhanaService.updateOnlineReadingAttendance({
        userId: user.uid,
        counseleeName: user.displayName,
        date: dateStr,
        attended,
        modifiedBy: user.uid,
      });
    } catch (err) {
      console.warn('Failed to update weekday reading attendance:', err);
    } finally {
      setIsUpdatingReading(false);
    }
  };

  // Helper date generators for quick pills
  const getYesterdayStr = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  };

  const getDayBeforeYesterdayStr = () => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    return d.toISOString().split('T')[0];
  };

  const handleSaveDeclaredTarget = async () => {
    const val = parseInt(newDeclaredTarget, 10);
    if (isNaN(val) || val <= 0) {
      Alert.alert('Invalid Target', 'Please enter a valid round commitment (e.g. 16).');
      return;
    }
    try {
      await requestDeclaredRoundsChange(val);
      setShowEditDeclaredModal(false);
      Alert.alert(
        'Request Sent to Counsellor',
        `Your request to update daily chanting target to ${val} rounds has been submitted. It will take effect once your counsellor approves.`
      );
    } catch (e: any) {
      Alert.alert('Request Failed', e.message || 'Could not submit target change request.');
    }
  };

  const handleCancelDeclaredTargetRequest = async () => {
    try {
      await cancelDeclaredRoundsRequest();
      setShowEditDeclaredModal(false);
      Alert.alert('Request Cancelled', 'Your pending target change request has been cancelled.');
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not cancel request.');
    }
  };

  // Live score calculation (out of 50 marks: Japa 10, Read 10, Hear 10, Sleep 10, Online Reading 10)
  const numDeclared = parseInt(declaredRounds, 10) || (user?.declaredRounds || 16);
  const numCompleted = parseInt(completedRounds, 10) || 0;
  const numReading = parseInt(readingMinutes, 10) || 0;
  const numHearing = parseInt(hearingMinutes, 10) || 0;
  const numRest = parseInt(restMinutes, 10) || 0;

  // Has the devotee entered any sadhana data for this date?
  // Marks should only be calculated after the devotee actually enters their details.
  const hasUserEnteredData = Boolean(
    isAlreadySubmitted ||
    completedRounds.trim() !== '' ||
    completionTime.trim() !== '' ||
    readingMinutes.trim() !== '' ||
    hearingMinutes.trim() !== '' ||
    sleepTime.trim() !== '' ||
    wakeUpTime.trim() !== '' ||
    (restMinutes.trim() !== '' && restMinutes.trim() !== '0') ||
    onlineReadingAttended ||
    morningProgrammeAttended ||
    serviceAttended ||
    monthlyMeetingAttended
  );

  const liveEvaluation = hasUserEnteredData
    ? evaluateDailySadhana({
        declaredRounds: numDeclared,
        completedRounds: numCompleted,
        completionTimeStr: completionTime.trim(),
        readingMinutes: numReading,
        hearingMinutes: numHearing,
        sleepTimeStr: sleepTime.trim(),
        wakeUpTimeStr: wakeUpTime.trim(),
        restMinutes: numRest,
        onlineReadingAttended: isWeekday() ? onlineReadingAttended : false,
        morningProgrammeAttended: isWeekend() ? morningProgrammeAttended : false,
        serviceAttended: isWeekend() ? serviceAttended : false,
        monthlyMeetingAttended: isMonthEnd() ? monthlyMeetingAttended : false,
      })
    : {
        japaMarks: 0,
        readingMarks: 0,
        hearingMarks: 0,
        sleepMarks: 0,
        onlineReadingMarks: 0,
        dailyTotalScore: 0,
        percentage: 0,
        grade: 'Daily Sadhana Pending',
        breakdown: {
          japa: { marks: 0, maxMarks: 10, details: 'Not entered' },
          reading: { marks: 0, maxMarks: 10, details: 'Not entered' },
          hearing: { marks: 0, maxMarks: 10, details: 'Not entered' },
          sleep: { marks: 0, maxMarks: 10, details: 'Not entered' },
          onlineReading: { marks: 0, maxMarks: 10, details: 'Not entered' },
        },
      };

  const dailyScore50 = hasUserEnteredData
    ? Number(
        (
          liveEvaluation.japaMarks +
          liveEvaluation.readingMarks +
          liveEvaluation.hearingMarks +
          liveEvaluation.sleepMarks +
          liveEvaluation.onlineReadingMarks
        ).toFixed(2)
      )
    : 0;
  const dailyPercentage50 = hasUserEnteredData ? Number(((dailyScore50 / 50) * 100).toFixed(1)) : 0;
  const dailyGrade50 = hasUserEnteredData ? calculateGrade(dailyPercentage50) : 'Daily Sadhana Pending';

  const sleepDurationMins = calculateSleepDurationMinutes(sleepTime.trim(), wakeUpTime.trim());
  const totalRestDurationMins = sleepDurationMins + numRest;

  // Format 24-hr time to friendly 12-hr for display
  const formatFriendlyTime = (t24: string) => {
    if (!t24 || !t24.includes(':')) return t24 || 'Not Set';
    const [hStr, mStr] = t24.split(':');
    let h = parseInt(hStr, 10);
    const m = (mStr || '00').padStart(2, '0');
    const period = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return `${h12}:${m} ${period}`;
  };

  const handleSelectMonthlySatsang = async (status: MonthlySatsangStatus) => {
    if (!user?.uid) return;
    setIsUpdatingSatsang(true);
    setMonthlySatsangStatus(status);
    const monthId = selectedDate.substring(0, 7);
    try {
      await attendanceService.recordMonthlySatsanga({
        userId: user.uid,
        monthId,
        scheduledDate: selectedDate,
        status,
        updatedBy: user.uid,
      });
      const note =
        status === 'attended'
          ? 'Monthly Satsang recorded as Attended (+50 Marks).'
          : status === 'absent'
          ? 'Monthly Satsang recorded as Not Attended (0 Marks).'
          : 'Monthly Satsang marked as Not Conducted this month (Dynamic / No marks deducted).';
      Alert.alert('Monthly Satsang Updated', note);
    } catch (err: any) {
      Alert.alert('Update Failed', err.message || 'Could not update monthly satsang attendance.');
    } finally {
      setIsUpdatingSatsang(false);
    }
  };

  const handleSave = async () => {
    if (!user?.uid) return;

    // Strict restriction: Counselees can only submit for Today or Yesterday
    const yesterdayStr = getYesterdayStr();
    if (selectedDate < yesterdayStr) {
      Alert.alert(
        'Submission Closed',
        'You can only fill sadhana for today or yesterday. Sadhana for earlier dates cannot be submitted and is marked as not filled.'
      );
      return;
    }

    // Mandatory validation: Counselees must fill all columns before submitting
    const missedFields: string[] = [];
    if (!completedRounds || completedRounds.trim() === '') {
      missedFields.push('Completed Rounds (Japa)');
    }
    if (!completionTime || completionTime.trim() === '') {
      missedFields.push('Japa Completion Time');
    }
    if (readingMinutes === undefined || readingMinutes === null || readingMinutes.trim() === '') {
      missedFields.push('Reading Duration (enter minutes or 0)');
    }
    if (hearingMinutes === undefined || hearingMinutes === null || hearingMinutes.trim() === '') {
      missedFields.push('Hearing Duration (enter minutes or 0)');
    }
    if (!wakeUpTime || wakeUpTime.trim() === '') {
      missedFields.push('Wake Up Time');
    }
    if (!sleepTime || sleepTime.trim() === '') {
      missedFields.push('Bedtime / Sleep Time');
    }
    if (restMinutes === undefined || restMinutes === null || restMinutes.trim() === '') {
      missedFields.push('Daytime Rest (enter minutes or 0)');
    }
    const isCloudConfirmed = existingEntry && existingEntry.isCloudSynced !== false;
    if (isAlreadySubmitted && isCloudConfirmed && !correctionReason.trim()) {
      missedFields.push('Correction / Update Reason (required when updating an already submitted card)');
    }

    if (missedFields.length > 0) {
      showCrossPlatformAlert(
        'Incomplete Sadhana Card',
        'Please fill all columns before submitting your sadhana card. The following field(s) were missed:\n\n' +
          missedFields.map((f) => `• ${f}`).join('\n')
      );
      return;
    }

    if (numDeclared <= 0) {
      Alert.alert('Invalid Rounds', 'Declared commitment must be at least 1 round.');
      return;
    }

    if (numCompleted < 0 || numReading < 0 || numHearing < 0) {
      Alert.alert('Invalid Input', 'Values cannot be negative.');
      return;
    }

    setIsSaving(true);
    setSyncStatus('saving');
    try {
      const saved = await sadhanaService.saveDailySadhana({
        userId: user.uid,
        counseleeName: user.displayName,
        date: selectedDate,
        input: {
          declaredRounds: numDeclared,
          completedRounds: numCompleted,
          completionTimeStr: completionTime.trim(),
          readingMinutes: numReading,
          hearingMinutes: numHearing,
          sleepTimeStr: sleepTime.trim(),
          wakeUpTimeStr: wakeUpTime.trim(),
          restMinutes: numRest,
          onlineReadingAttended: isWeekday() ? onlineReadingAttended : false,
          morningProgrammeAttended: isWeekend() ? morningProgrammeAttended : false,
          serviceAttended: isWeekend() ? serviceAttended : false,
          monthlyMeetingAttended: isMonthEnd() ? monthlyMeetingAttended : false,
        },
        modifiedBy: user.uid,
        correctionReason: correctionReason.trim() || undefined,
        submittedByDevotee: true,
      });

      setExistingEntry({ ...saved, submittedByDevotee: true });
      const todayStr = getTodayDateStringIST();
      if (selectedDate === todayStr) {
        await notificationService.cancelTodayReminders();
      }
      if (Platform.OS === 'android' && user.role !== 'counsellor') {
        mobileUsageService.syncCounseleeUsageIfDue(user, true).catch(() => {});
      }

      // Invalidate caches and immediately publish/update the shared weekly summary so Sanga is up-to-date!
      fastCache.invalidate(`weekly_report_${user.uid}`);
      fastCache.invalidate(`user_range_${user.uid}`);
      fastCache.invalidate('community_summaries');
      reportService.generateWeeklyReport({
        userId: user.uid,
        counseleeName: user.displayName || 'Devotee',
        weekDateString: selectedDate,
        publishSharedSummary: true,
        publicConsent: user.publicAppreciationConsent ?? true,
        forceRefresh: true,
      }).catch((e) => console.warn('Could not update weekly summary:', e));

      if (isWeekday()) {
        setWeekReadingMap((prev) => ({
          ...prev,
          [selectedDate]: saved.onlineReadingAttended ?? false,
        }));
      }
      const onlinePart = isWeekday()
        ? `\n• Online Reading Session: ${saved.onlineReadingMarks || 0}/10`
        : '';
      setSyncStatus(saved.isCloudSynced === false ? 'offline' : 'synced');
      Alert.alert(
        'Sadhana Submitted!',
        `Your sadhana card for ${selectedDate} has been saved.\n\nScore: ${saved.dailyTotalScore}/50 (${saved.percentage}%, ${saved.grade})\n• Japa: ${saved.japaMarks}/10\n• Reading: ${
          saved.readingMarks
        }/10\n• Hearing: ${saved.hearingMarks}/10\n• Sleep & Rest: ${saved.sleepMarks}/10${onlinePart}`,
        [
          {
            text: 'Go to Dashboard',
            onPress: () => {
              navigation.navigate('Home');
            },
          },
        ],
        { cancelable: false }
      );
    } catch (err: any) {
      setSyncStatus('offline');
      Alert.alert('Error', err.message || 'Failed to save daily sadhana.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleManualSync = async () => {
    if (!existingEntry || !user?.uid) return;
    setSyncStatus('saving');
    const success = await sadhanaService.syncUnsyncedEntry(existingEntry);
    if (success) {
      setSyncStatus('synced');
      Alert.alert('Synced!', 'Your sadhana card has been successfully synced with your counsellor.');
    } else {
      setSyncStatus('offline');
      Alert.alert('Offline', 'Could not sync with cloud. Please check your internet connection and try again.');
    }
  };

  // Presets for Time Selectors
  const japaPresets = [
    { label: '5:30 AM', time: '05:30' },
    { label: '6:00 AM', time: '06:00' },
    { label: '6:30 AM', time: '06:30' },
    { label: '7:00 AM', time: '07:00' },
    { label: '7:30 AM', time: '07:30' },
    { label: '8:00 AM', time: '08:00' },
    { label: '9:30 AM', time: '09:30' },
    { label: '11:00 AM', time: '11:00' },
    { label: '1:00 PM', time: '13:00' },
  ];

  const sleepPresets = [
    { label: '9:00 PM', time: '21:00' },
    { label: '9:30 PM', time: '21:30' },
    { label: '10:00 PM', time: '22:00' },
    { label: '10:30 PM', time: '22:30' },
    { label: '11:00 PM', time: '23:00' },
  ];

  const wakePresets = [
    { label: '3:30 AM', time: '03:30' },
    { label: '4:00 AM', time: '04:00' },
    { label: '4:30 AM', time: '04:30' },
    { label: '5:00 AM', time: '05:00' },
    { label: '5:30 AM', time: '05:30' },
    { label: '6:00 AM', time: '06:00' },
  ];

  const currentWeek = getWeekDetails(selectedDate);
  const weekdayInfoList = [
    { label: 'Monday', short: 'Mon', date: currentWeek.dates[0] },
    { label: 'Tuesday', short: 'Tue', date: currentWeek.dates[1] },
    { label: 'Wednesday', short: 'Wed', date: currentWeek.dates[2] },
    { label: 'Thursday', short: 'Thu', date: currentWeek.dates[3] },
    { label: 'Friday', short: 'Fri', date: currentWeek.dates[4] },
  ];
  const attendedCount = weekdayInfoList.filter((w) => weekReadingMap[w.date]).length;
  const totalWeekReadingMarks = attendedCount * 10;

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Header
        title="Bhakti Unnati"
        subtitle={`Daily Sadhana: ${selectedDate}`}
        rightAction={{
          iconName: 'calendar',
          onPress: () => setShowDatePicker(true),
        }}
      />

      {/* Date Selection Bar */}
      <View style={styles.dateBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dateBarScroll}>
          <TouchableOpacity
            style={[styles.datePill, selectedDate === todayStr && styles.datePillActive]}
            onPress={() => setSelectedDate(todayStr)}
          >
            <Ionicons
              name="today"
              size={13}
              color={selectedDate === todayStr ? '#FFFFFF' : THEME.colors.primary}
            />
            <Text style={[styles.datePillText, selectedDate === todayStr && styles.datePillTextActive]}>
              Today
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.datePill, selectedDate === getYesterdayStr() && styles.datePillActive]}
            onPress={() => setSelectedDate(getYesterdayStr())}
          >
            <Text
              style={[
                styles.datePillText,
                selectedDate === getYesterdayStr() && styles.datePillTextActive,
              ]}
            >
              Yesterday
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.datePill,
              styles.calendarPill,
              selectedDate !== todayStr &&
                selectedDate !== getYesterdayStr() &&
                styles.datePillActive,
            ]}
            onPress={() => setShowDatePicker(true)}
          >
            <Ionicons
              name="calendar-outline"
              size={13}
              color={
                selectedDate !== todayStr &&
                selectedDate !== getYesterdayStr()
                  ? '#FFFFFF'
                  : THEME.colors.goldDark
              }
            />
            <Text
              style={[
                styles.datePillText,
                selectedDate !== todayStr &&
                  selectedDate !== getYesterdayStr() &&
                  styles.datePillTextActive,
              ]}
            >
              {selectedDate !== todayStr && selectedDate !== getYesterdayStr()
                ? selectedDate
                : 'Select Day...'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Editing Past Date Indicator */}
      {selectedDate === getYesterdayStr() && (
        <View style={styles.pastDateBanner}>
          <Ionicons name="information-circle-outline" size={16} color={THEME.colors.primary} />
          <Text style={styles.pastDateBannerText}>
            Submitting for yesterday: <Text style={{ fontWeight: 'bold' }}>{selectedDate}</Text>
          </Text>
        </View>
      )}

      {/* Older Date Blocked Notice */}
      {selectedDate < getYesterdayStr() && (
        <View style={[styles.pastDateBanner, { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' }]}>
          <Ionicons name="alert-circle-outline" size={18} color="#DC2626" />
          <Text style={[styles.pastDateBannerText, { color: '#991B1B', fontWeight: 'bold', flex: 1 }]}>
            Submission Closed ({selectedDate}): Only yesterday's sadhana can be backfilled. This date cannot be filled and is marked as not filled.
          </Text>
        </View>
      )}

      {isLoading ? (
        <View style={{ paddingTop: 16 }}>
          <CardSkeleton />
          <RowListSkeleton rows={3} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 16 : Math.max(insets.bottom, 12) + 12 },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        >
          {/* Live Score Preview Header Card */}
          <View style={styles.summaryCard}>
            {/* Live Cloud Sync Indicator */}
            {syncStatus && (
              <View style={styles.syncStatusContainer}>
                {syncStatus === 'synced' ? (
                  <View style={styles.syncedPill}>
                    <Ionicons name="cloud-done" size={13} color="#059669" />
                    <Text style={styles.syncedText}>🟢 Synced with Counsellor</Text>
                  </View>
                ) : syncStatus === 'offline' ? (
                  <TouchableOpacity
                    style={styles.offlinePill}
                    onPress={handleManualSync}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="cloud-offline" size={13} color="#D97706" />
                    <Text style={styles.offlineText}>🟠 Saved offline – tap to sync</Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.savingPill}>
                    <ActivityIndicator size="small" color="#2563EB" style={{ transform: [{ scale: 0.65 }] }} />
                    <Text style={styles.savingText}>🔵 Syncing to cloud...</Text>
                  </View>
                )}
              </View>
            )}

            <View style={styles.scoreRow}>
              <View>
                <Text style={styles.scoreLabel}>Daily Score Preview</Text>
                <Text style={styles.scoreValue}>
                  {dailyScore50}
                  <Text style={styles.scoreDenom}> / 50</Text>
                </Text>
              </View>
              <View
                style={[
                  styles.gradeBadge,
                  {
                    backgroundColor: hasUserEnteredData ? THEME.colors.primary : '#64748B',
                  },
                ]}
              >
                <Text style={styles.gradeText}>{dailyGrade50}</Text>
                <Text style={styles.percentText}>{hasUserEnteredData ? `${dailyPercentage50}%` : 'Pending'}</Text>
              </View>
            </View>

            {/* Quick Breakdown Pills */}
            <View style={styles.breakdownRow}>
              <View style={[styles.breakdownChip, styles.chipJapa]}>
                <Text style={styles.breakdownChipLabel}>Japa</Text>
                <Text style={[styles.breakdownChipValue, { color: '#EA580C' }]}>{liveEvaluation.japaMarks}/10</Text>
              </View>
              <View style={[styles.breakdownChip, styles.chipReading]}>
                <Text style={styles.breakdownChipLabel}>Read</Text>
                <Text style={[styles.breakdownChipValue, { color: '#15803D' }]}>{liveEvaluation.readingMarks}/10</Text>
              </View>
              <View style={[styles.breakdownChip, styles.chipHearing]}>
                <Text style={styles.breakdownChipLabel}>Hear</Text>
                <Text style={[styles.breakdownChipValue, { color: '#0284C7' }]}>{liveEvaluation.hearingMarks}/10</Text>
              </View>
              <View style={[styles.breakdownChip, styles.chipSleep]}>
                <Text style={styles.breakdownChipLabel}>Sleep</Text>
                <Text style={[styles.breakdownChipValue, { color: '#7C3AED' }]}>{liveEvaluation.sleepMarks}/10</Text>
              </View>
              <View style={[styles.breakdownChip, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
                <Text style={styles.breakdownChipLabel}>Online</Text>
                <Text style={[styles.breakdownChipValue, { color: '#2563EB' }]}>
                  {liveEvaluation.onlineReadingMarks}/10
                </Text>
              </View>
            </View>
          </View>

          {/* Section A: Japa Chanting */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionIcon}>
                <Ionicons name="disc-outline" size={18} color={theme.thickColor} />
              </View>
              <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>A. Japa</Text>
              <View style={[styles.marksBadge, { backgroundColor: '#FFEDD5', borderColor: '#FDBA74' }]}>
                <Text style={[styles.marksBadgeText, { color: '#EA580C' }]}>{liveEvaluation.japaMarks}/10 M</Text>
              </View>
            </View>

            {/* Target Commitment Banner with Edit Option */}
            <View style={styles.commitmentBanner}>
              <View style={styles.commitmentLeft}>
                <Ionicons name="ribbon" size={16} color={THEME.colors.primary} />
                <Text style={styles.commitmentLabel}>
                  Chanting Target: <Text style={styles.commitmentValue}>{numDeclared} Rounds</Text>
                </Text>
              </View>
              <TouchableOpacity
                style={styles.editCommitmentBtn}
                onPress={() => {
                  setNewDeclaredTarget(user?.targetRoundsRequested ? String(user.targetRoundsRequested) : String(numDeclared));
                  setShowEditDeclaredModal(true);
                }}
              >
                <Ionicons name="pencil" size={12} color={THEME.colors.goldDark} />
                <Text style={styles.editCommitmentBtnText}>Edit</Text>
              </TouchableOpacity>
            </View>

            {user?.targetRoundsRequested && (
              <View style={styles.pendingTargetBanner}>
                <Ionicons name="time-outline" size={15} color="#B45309" />
                <Text style={styles.pendingTargetBannerText}>
                  Requested change to <Text style={{ fontWeight: 'bold' }}>{user.targetRoundsRequested} Rounds</Text> (Awaiting Counsellor Approval)
                </Text>
              </View>
            )}

            {/* ONLY Completed Rounds */}
            <View style={styles.completedSection}>
              <Text style={styles.inputLabel}>Completed Rounds</Text>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => {
                    const cur = parseInt(completedRounds, 10) || 0;
                    if (cur > 0) setCompletedRounds(String(cur - 1));
                  }}
                >
                  <Ionicons name="remove" size={18} color={THEME.colors.primary} />
                </TouchableOpacity>

                <TextInput
                  style={styles.stepperInput}
                  keyboardType="numeric"
                  value={completedRounds}
                  onChangeText={setCompletedRounds}
                  placeholder="0"
                  placeholderTextColor={THEME.colors.textMuted}
                  selectTextOnFocus
                />

                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => {
                    const cur = parseInt(completedRounds, 10) || 0;
                    setCompletedRounds(String(cur + 1));
                  }}
                >
                  <Ionicons name="add" size={18} color={THEME.colors.primary} />
                </TouchableOpacity>
              </View>

              {/* Quick Rounds Preset Chips */}
              <View style={styles.roundChipsRow}>
                {[16, 18, 20, 24, 32].map((r) => {
                  const isSelected = parseInt(completedRounds, 10) === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={[styles.roundChip, isSelected && styles.roundChipActive]}
                      onPress={() => setCompletedRounds(String(r))}
                    >
                      <Text
                        style={[
                          styles.roundChipText,
                          isSelected && styles.roundChipTextActive,
                        ]}
                      >
                        {r} {r === numDeclared ? '★' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Completion Time Button, Direct Entry & Quick Presets */}
            <Text style={styles.inputLabel}>Completion Time (Select or Enter Custom Time)</Text>
            <View style={styles.customTimeRow}>
              <TouchableOpacity
                style={styles.timePickerButtonFlex}
                onPress={() => setTimePickerTarget('japa')}
                activeOpacity={0.7}
              >
                <Ionicons name="time" size={18} color={THEME.colors.primary} />
                <Text style={styles.timePickerButtonText}>
                  {completionTime
                    ? `${formatFriendlyTime(completionTime)} (${completionTime})`
                    : 'Select Completion Time'}
                </Text>
                <View style={styles.changeTimeBadge}>
                  <Text style={styles.changeTimeBadgeText}>Select</Text>
                </View>
              </TouchableOpacity>

              <View style={styles.directTimeInputWrapper}>
                <TextInput
                  style={styles.directTimeInput}
                  placeholder="HH:MM"
                  placeholderTextColor="#9CA3AF"
                  value={completionTime}
                  onChangeText={(val) => setCompletionTime(val)}
                  maxLength={5}
                />
              </View>
            </View>

            {/* Quick Japa Presets */}
            <View style={styles.quickPresetsScrollContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickPresetsList}
              >
                {[
                  { label: '5:30 AM (10M)', time: '05:30' },
                  { label: '6:30 AM (10M)', time: '06:30' },
                  { label: '7:00 AM (10M)', time: '07:00' },
                  { label: '7:30 AM (10M)', time: '07:30' },
                  { label: '8:30 AM (5M)', time: '08:30' },
                  { label: '9:30 AM (5M)', time: '09:30' },
                  { label: '10:00 AM (5M)', time: '10:00' },
                  { label: '12:00 PM (3M)', time: '12:00' },
                  { label: '1:00 PM (1M)', time: '13:00' },
                ].map((qp) => {
                  const isSelected = completionTime === qp.time;
                  return (
                    <TouchableOpacity
                      key={qp.time}
                      style={[styles.quickPresetChip, isSelected && styles.quickPresetChipActive]}
                      onPress={() => setCompletionTime(qp.time)}
                    >
                      <Text
                        style={[
                          styles.quickPresetChipText,
                          isSelected && styles.quickPresetChipTextActive,
                        ]}
                      >
                        {qp.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.highlightBadge}>
              <Ionicons name="time-outline" size={15} color="#B45309" />
              <Text style={styles.highlightBadgeText}>
                ≤ 7:30 AM: 10 marks • 7:31 AM to 10:00 AM: 5 marks • 10:01 AM to 1:00 PM: 3 marks • 1:01 PM to 7:00 PM: 1 mark • After 7:00 PM: 0 marks
              </Text>
            </View>
          </View>

          {/* Section B: Reading */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionIcon}>
                <Ionicons name="book-outline" size={18} color="#15803D" />
              </View>
              <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>B. Reading Śrīla Prabhupāda's Books</Text>
              <View style={[styles.marksBadge, { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}>
                <Text style={[styles.marksBadgeText, { color: '#15803D' }]}>{liveEvaluation.readingMarks}/10 M</Text>
              </View>
            </View>

            <Text style={styles.inputLabel}>Reading Duration (Minutes)</Text>
            <View style={styles.minuteInputRow}>
              <TextInput
                style={[styles.textInput, { flex: 1 }]}
                keyboardType="numeric"
                value={readingMinutes}
                onChangeText={setReadingMinutes}
                placeholder="0"
                placeholderTextColor={THEME.colors.textMuted}
              />
              {/* Quick duration chips */}
              <View style={styles.quickDurationRow}>
                {['0', '15', '30', '45', '60'].map((mins) => (
                  <TouchableOpacity
                    key={mins}
                    style={[styles.durChip, readingMinutes === mins && styles.durChipActive]}
                    onPress={() => setReadingMinutes(mins)}
                  >
                    <Text
                      style={[styles.durChipText, readingMinutes === mins && styles.durChipTextActive]}
                    >
                      {mins}m
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={[styles.highlightBadge, { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }]}>
              <Ionicons name="book-outline" size={15} color="#15803D" />
              <Text style={[styles.highlightBadgeText, { color: '#166534' }]}>
                Target: 30 minutes for full 10 marks (proportional scoring: e.g. 15 mins = 5 marks)
              </Text>
            </View>
          </View>

          {/* Section C: Hearing */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionIcon}>
                <Ionicons name="headset-outline" size={18} color="#0284C7" />
              </View>
              <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>C. Spiritual Hearing / Lectures</Text>
              <View style={[styles.marksBadge, { backgroundColor: '#E0F2FE', borderColor: '#7DD3FC' }]}>
                <Text style={[styles.marksBadgeText, { color: '#0284C7' }]}>{liveEvaluation.hearingMarks}/10 M</Text>
              </View>
            </View>

            <Text style={styles.inputLabel}>Hearing Duration (Minutes)</Text>
            <View style={styles.minuteInputRow}>
              <TextInput
                style={[styles.textInput, { flex: 1 }]}
                keyboardType="numeric"
                value={hearingMinutes}
                onChangeText={setHearingMinutes}
                placeholder="0"
                placeholderTextColor={THEME.colors.textMuted}
              />
              <View style={styles.quickDurationRow}>
                {['0', '15', '30', '45', '60'].map((mins) => (
                  <TouchableOpacity
                    key={mins}
                    style={[styles.durChip, hearingMinutes === mins && styles.durChipActive]}
                    onPress={() => setHearingMinutes(mins)}
                  >
                    <Text
                      style={[styles.durChipText, hearingMinutes === mins && styles.durChipTextActive]}
                    >
                      {mins}m
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={[styles.highlightBadge, { backgroundColor: '#F0F9FF', borderColor: '#BAE6FD' }]}>
              <Ionicons name="headset-outline" size={15} color="#0284C7" />
              <Text style={[styles.highlightBadgeText, { color: '#075985' }]}>
                Target: 30 minutes for full 10 marks (proportional scoring: e.g. 15 mins = 5 marks)
              </Text>
            </View>
          </View>

          {/* Section D: Sleep & Rest */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionIcon}>
                <Ionicons name="moon-outline" size={18} color="#7C3AED" />
              </View>
              <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>D. Sleep & Rest</Text>
              <View style={[styles.marksBadge, { backgroundColor: '#F5F3FF', borderColor: '#DDD6FE' }]}>
                <Text style={[styles.marksBadgeText, { color: '#7C3AED' }]}>{liveEvaluation.sleepMarks}/10 M</Text>
              </View>
            </View>

            <View style={styles.inputRow}>
              {/* Wake Up Time Button */}
              <View style={styles.halfInput}>
                <Text style={styles.inputLabel}>Wake Up</Text>
                <TouchableOpacity
                  style={styles.timePickerButtonCompact}
                  onPress={() => setTimePickerTarget('wake')}
                >
                  <Ionicons name="sunny" size={14} color={THEME.colors.goldDark} />
                  <Text style={styles.timePickerButtonTextCompact}>
                    {wakeUpTime ? formatFriendlyTime(wakeUpTime) : 'Select Wake Time'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Bedtime Button */}
              <View style={styles.halfInput}>
                <Text style={styles.inputLabel}>Bedtime</Text>
                <TouchableOpacity
                  style={styles.timePickerButtonCompact}
                  onPress={() => setTimePickerTarget('sleep')}
                >
                  <Ionicons name="moon" size={14} color={THEME.colors.primary} />
                  <Text style={styles.timePickerButtonTextCompact}>
                    {sleepTime ? formatFriendlyTime(sleepTime) : 'Select Bedtime'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Daytime Rest */}
            <Text style={styles.inputLabel}>Daytime Rest (Minutes)</Text>
            <View style={styles.minuteInputRow}>
              <TextInput
                style={[styles.textInput, { flex: 1 }]}
                keyboardType="numeric"
                value={restMinutes}
                onChangeText={setRestMinutes}
                placeholder="0"
              />
              <View style={styles.quickDurationRow}>
                {['0', '15', '30', '45', '60'].map((mins) => (
                  <TouchableOpacity
                    key={mins}
                    style={[styles.durChip, restMinutes === mins && styles.durChipActive]}
                    onPress={() => setRestMinutes(mins)}
                  >
                    <Text
                      style={[styles.durChipText, restMinutes === mins && styles.durChipTextActive]}
                    >
                      {mins}m
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Rest Summary Banner */}
            <View style={styles.restSummaryBox}>
              <View style={styles.restSummaryHeader}>
                <Ionicons name="bed-outline" size={16} color={THEME.colors.primary} />
                <Text style={styles.restSummaryText}>
                  Total Rest: <Text style={{ fontWeight: 'bold' }}>{formatMinutesToHours(totalRestDurationMins)}</Text>
                  {'  '}(Night: {formatMinutesToHours(sleepDurationMins)} + Day: {numRest}m)
                </Text>
              </View>
              <Text style={styles.restMarksNote}>
                Marks Awarded: <Text style={{ fontWeight: 'bold', color: THEME.colors.primary }}>{liveEvaluation.sleepMarks}/10</Text>
                {'  '}(≤7h: 10M • 8h: 8M • &gt;8 to &lt;10h: 5M • ≥10h: 0M)
              </Text>
            </View>
          </View>

          {/* Section E: Online Reading Session (Monday to Friday only; hidden on weekends) */}
          {isWeekday() && (
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={[styles.sectionIcon, { backgroundColor: '#EFF6FF' }]}>
                  <Ionicons name="laptop-outline" size={18} color="#2563EB" />
                </View>
                <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>E. Online Reading Session</Text>
                <View
                  style={[
                    styles.marksBadge,
                    totalWeekReadingMarks > 0
                      ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                      : { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
                  ]}
                >
                  <Text
                    style={[
                      styles.marksBadgeText,
                      totalWeekReadingMarks > 0 ? { color: '#15803D' } : { color: '#6B7280' },
                    ]}
                  >
                    {`${totalWeekReadingMarks}/50 M (${attendedCount}/5 Days)`}
                  </Text>
                </View>
              </View>

              <View style={[styles.highlightBadge, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
                <Ionicons name="laptop-outline" size={15} color="#2563EB" />
                <Text style={[styles.highlightBadgeText, { color: '#1E40AF' }]}>
                  Daily 30-min reading with Counsellor • Monday to Friday: 10 marks each day (Total 50 marks in Weekly Report)
                </Text>
              </View>

              {/* Selected Date Session Controls (When viewing a weekday) */}
              <View style={styles.selectedDayReadingBox}>
                <View style={styles.selectedDayReadingHeader}>
                  <Text style={styles.selectedDayReadingTitle}>
                    Session on {formatDateToDevoteeFormat(selectedDate)}:
                  </Text>
                  <View
                    style={[
                      styles.statusPillSmall,
                      onlineReadingAttended
                        ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                        : { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillSmallText,
                        onlineReadingAttended ? { color: '#15803D' } : { color: '#DC2626' },
                      ]}
                    >
                      {onlineReadingAttended ? 'Present • 10 Marks' : 'Absent • 0 Marks'}
                    </Text>
                  </View>
                </View>

                {/* Big Present & Absent buttons for the selected date */}
                <View style={styles.paButtonGroup}>
                  <TouchableOpacity
                    style={[
                      styles.paButton,
                      onlineReadingAttended ? styles.paButtonPresentActive : styles.paButtonDim,
                    ]}
                    onPress={() => handleSetWeekdayAttendance(selectedDate, true)}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name={onlineReadingAttended ? 'checkmark-circle' : 'checkmark-circle-outline'}
                      size={20}
                      color={onlineReadingAttended ? '#FFFFFF' : '#15803D'}
                    />
                    <Text
                      style={[
                        styles.paButtonText,
                        onlineReadingAttended ? styles.paButtonTextActive : { color: '#15803D' },
                      ]}
                    >
                      Present (+10 M)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.paButton,
                      !onlineReadingAttended ? styles.paButtonAbsentActive : styles.paButtonDim,
                    ]}
                    onPress={() => handleSetWeekdayAttendance(selectedDate, false)}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name={!onlineReadingAttended ? 'close-circle' : 'close-circle-outline'}
                      size={20}
                      color={!onlineReadingAttended ? '#FFFFFF' : '#DC2626'}
                    />
                    <Text
                      style={[
                        styles.paButtonText,
                        !onlineReadingAttended ? styles.paButtonTextActive : { color: '#DC2626' },
                      ]}
                    >
                      Absent (0 M)
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Monday to Friday Quick Table with Present/Absent Buttons for Each Day */}
              <View style={styles.weekdayTableContainer}>
                <View style={styles.weekdayTableHeaderRow}>
                  <Text style={styles.weekdayTableHeaderText}>
                    Monday to Friday Sessions ({formatDateToDevoteeFormat(currentWeek.startDate)} to {formatDateToDevoteeFormat(currentWeek.dates[4])}):
                  </Text>
                </View>

                {weekdayInfoList.map((day) => {
                  const isAttended = weekReadingMap[day.date] ?? false;
                  const isSelected = day.date === selectedDate;
                  const dateParts = formatDateToDevoteeFormat(day.date).split('-');
                  const displayDate = `${dateParts[0]} ${dateParts[1]}`;

                  return (
                    <View
                      key={day.date}
                      style={[
                        styles.weekdayRow,
                        isSelected && styles.weekdayRowSelected,
                      ]}
                    >
                      <TouchableOpacity
                        style={styles.weekdayInfo}
                        onPress={() => setSelectedDate(day.date)}
                        activeOpacity={0.7}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <Text style={[styles.weekdayDayName, isSelected && styles.weekdayDayNameSelected]}>
                            {day.label}
                          </Text>
                          <Text style={styles.weekdayDayDate}> ({displayDate})</Text>
                        </View>
                        {isSelected && (
                          <View style={styles.selectedDayBadge}>
                            <Text style={styles.selectedDayBadgeText}>Selected</Text>
                          </View>
                        )}
                      </TouchableOpacity>

                      <View style={styles.weekdayButtonGroup}>
                        {/* Present Button */}
                        <TouchableOpacity
                          style={[
                            styles.tablePaButton,
                            isAttended ? styles.tablePaButtonPresent : styles.tablePaButtonDim,
                          ]}
                          onPress={() => handleSetWeekdayAttendance(day.date, true)}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name="checkmark-circle"
                            size={15}
                            color={isAttended ? '#FFFFFF' : '#15803D'}
                          />
                          <Text
                            style={[
                              styles.tablePaButtonText,
                              isAttended ? styles.tablePaButtonTextActive : { color: '#15803D' },
                            ]}
                          >
                            Present
                          </Text>
                        </TouchableOpacity>

                        {/* Absent Button */}
                        <TouchableOpacity
                          style={[
                            styles.tablePaButton,
                            !isAttended ? styles.tablePaButtonAbsent : styles.tablePaButtonDim,
                          ]}
                          onPress={() => handleSetWeekdayAttendance(day.date, false)}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name="close-circle"
                            size={15}
                            color={!isAttended ? '#FFFFFF' : '#DC2626'}
                          />
                          <Text
                            style={[
                              styles.tablePaButtonText,
                              !isAttended ? styles.tablePaButtonTextActive : { color: '#DC2626' },
                            ]}
                          >
                            Absent
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {/* Section F: Weekly Morning Programme (Saturdays & Sundays only) */}
          {isWeekend() && (
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={[styles.sectionIcon, { backgroundColor: '#FEF3C7' }]}>
                  <Ionicons name="sunny-outline" size={18} color="#D97706" />
                </View>
                <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>
                  F. Weekly Morning Programme (50 Marks)
                </Text>
                <View
                  style={[
                    styles.marksBadge,
                    morningProgrammeAttended
                      ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                      : { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                  ]}
                >
                  <Text
                    style={[
                      styles.marksBadgeText,
                      morningProgrammeAttended ? { color: '#15803D' } : { color: '#B91C1C' },
                    ]}
                  >
                    {morningProgrammeAttended ? '50/50 W' : '0/50 W'}
                  </Text>
                </View>
              </View>

              <View style={[styles.highlightBadge, { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}>
                <Ionicons name="sunny-outline" size={15} color="#D97706" />
                <Text style={[styles.highlightBadgeText, { color: '#92400E' }]}>
                  Weekly morning programme & Maṅgala-ārati • Attended: 50 marks • Absent: 0 marks (counted towards Weekly Report)
                </Text>
              </View>

              <View style={styles.satsangPillsRow}>
                <TouchableOpacity
                  style={[
                    styles.satsangPill,
                    morningProgrammeAttended && styles.satsangPillAttended,
                  ]}
                  onPress={() => setMorningProgrammeAttended(true)}
                >
                  <Ionicons
                    name={morningProgrammeAttended ? 'checkmark-circle' : 'ellipse-outline'}
                    size={16}
                    color={morningProgrammeAttended ? '#FFFFFF' : '#15803D'}
                  />
                  <Text
                    style={[
                      styles.satsangPillText,
                      morningProgrammeAttended && styles.satsangPillTextActive,
                    ]}
                  >
                    Attended (50M)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.satsangPill,
                    !morningProgrammeAttended && styles.satsangPillAbsent,
                  ]}
                  onPress={() => setMorningProgrammeAttended(false)}
                >
                  <Ionicons
                    name={!morningProgrammeAttended ? 'close-circle' : 'ellipse-outline'}
                    size={16}
                    color={!morningProgrammeAttended ? '#FFFFFF' : '#DC2626'}
                  />
                  <Text
                    style={[
                      styles.satsangPillText,
                      !morningProgrammeAttended && styles.satsangPillTextActive,
                    ]}
                  >
                    Absent (0M)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Section G: Service (Saturdays & Sundays only) */}
          {isWeekend() && (
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={[styles.sectionIcon, { backgroundColor: '#FFF7ED' }]}>
                  <Ionicons name="hand-left-outline" size={18} color="#EA580C" />
                </View>
                <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>G. Service (Weekly, 10 Marks)</Text>
                <View
                  style={[
                    styles.marksBadge,
                    serviceAttended
                      ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                      : { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                  ]}
                >
                  <Text
                    style={[
                      styles.marksBadgeText,
                      serviceAttended ? { color: '#15803D' } : { color: '#B91C1C' },
                    ]}
                  >
                    {serviceAttended ? '10/10 W' : '0/10 W'}
                  </Text>
                </View>
              </View>

              <View style={[styles.highlightBadge, { backgroundColor: '#FFF7ED', borderColor: '#FED7AA' }]}>
                <Ionicons name="hand-left-outline" size={15} color="#EA580C" />
                <Text style={[styles.highlightBadgeText, { color: '#9A3412' }]}>
                  Weekly service activity • Attended: 10 marks • Absent: 0 marks (counted towards Weekly Report)
                </Text>
              </View>

              <View style={styles.satsangPillsRow}>
                <TouchableOpacity
                  style={[
                    styles.satsangPill,
                    serviceAttended && styles.satsangPillAttended,
                  ]}
                  onPress={() => setServiceAttended(true)}
                >
                  <Ionicons
                    name={serviceAttended ? 'checkmark-circle' : 'ellipse-outline'}
                    size={16}
                    color={serviceAttended ? '#FFFFFF' : '#15803D'}
                  />
                  <Text
                    style={[
                      styles.satsangPillText,
                      serviceAttended && styles.satsangPillTextActive,
                    ]}
                  >
                    Attended (10M)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.satsangPill,
                    !serviceAttended && styles.satsangPillAbsent,
                  ]}
                  onPress={() => setServiceAttended(false)}
                >
                  <Ionicons
                    name={!serviceAttended ? 'close-circle' : 'ellipse-outline'}
                    size={16}
                    color={!serviceAttended ? '#FFFFFF' : '#DC2626'}
                  />
                  <Text
                    style={[
                      styles.satsangPillText,
                      !serviceAttended && styles.satsangPillTextActive,
                    ]}
                  >
                    Absent (0M)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Month-End Activities: Displayed only during the last 3 days of the month */}
          {isMonthEnd() && (
            <>
              {/* Monthly Satsang */}
              <View style={styles.card}>
                <View style={styles.sectionHeader}>
                  <View style={[styles.sectionIcon, { backgroundColor: '#FAF5FF' }]}>
                    <Ionicons name="people-outline" size={18} color="#9333EA" />
                  </View>
                  <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>Monthly Satsang (Monthly Programme)</Text>
                  <View
                    style={[
                      styles.marksBadge,
                      monthlySatsangStatus === 'attended'
                        ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                        : monthlySatsangStatus === 'not_conducted'
                        ? { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }
                        : { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.marksBadgeText,
                        monthlySatsangStatus === 'attended'
                          ? { color: '#15803D' }
                          : monthlySatsangStatus === 'not_conducted'
                          ? { color: '#B45309' }
                          : { color: '#B91C1C' },
                      ]}
                    >
                      {monthlySatsangStatus === 'attended'
                        ? '50/50 M'
                        : monthlySatsangStatus === 'not_conducted'
                        ? 'No Class Held'
                        : '0/50 M'}
                    </Text>
                  </View>
                </View>

                <View style={[styles.highlightBadge, { backgroundColor: '#FAF5FF', borderColor: '#E9D5FF' }]}>
                  <Ionicons name="people-outline" size={15} color="#9333EA" />
                  <Text style={[styles.highlightBadgeText, { color: '#6B21A8' }]}>
                    Special monthly Satsang class • Attended: 50 marks • Absent: 0 marks • Dynamic: no marks deducted if not held this month
                  </Text>
                </View>

                <View style={styles.satsangPillsRow}>
                  <TouchableOpacity
                    style={[
                      styles.satsangPill,
                      monthlySatsangStatus === 'attended' && styles.satsangPillAttended,
                    ]}
                    onPress={() => handleSelectMonthlySatsang('attended')}
                    disabled={isUpdatingSatsang}
                  >
                    <Ionicons
                      name={monthlySatsangStatus === 'attended' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={16}
                      color={monthlySatsangStatus === 'attended' ? '#FFFFFF' : '#15803D'}
                    />
                    <Text
                      style={[
                        styles.satsangPillText,
                        monthlySatsangStatus === 'attended' && styles.satsangPillTextActive,
                      ]}
                    >
                      Attended (50M)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.satsangPill,
                      monthlySatsangStatus === 'absent' && styles.satsangPillAbsent,
                    ]}
                    onPress={() => handleSelectMonthlySatsang('absent')}
                    disabled={isUpdatingSatsang}
                  >
                    <Ionicons
                      name={monthlySatsangStatus === 'absent' ? 'close-circle' : 'ellipse-outline'}
                      size={16}
                      color={monthlySatsangStatus === 'absent' ? '#FFFFFF' : '#DC2626'}
                    />
                    <Text
                      style={[
                        styles.satsangPillText,
                        monthlySatsangStatus === 'absent' && styles.satsangPillTextActive,
                      ]}
                    >
                      Absent (0M)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.satsangPill,
                      monthlySatsangStatus === 'not_conducted' && styles.satsangPillNotHeld,
                    ]}
                    onPress={() => handleSelectMonthlySatsang('not_conducted')}
                    disabled={isUpdatingSatsang}
                  >
                    <Ionicons
                      name={monthlySatsangStatus === 'not_conducted' ? 'pause-circle' : 'ellipse-outline'}
                      size={16}
                      color={monthlySatsangStatus === 'not_conducted' ? '#FFFFFF' : '#D97706'}
                    />
                    <Text
                      style={[
                        styles.satsangPillText,
                        monthlySatsangStatus === 'not_conducted' && styles.satsangPillTextActive,
                      ]}
                    >
                      No Satsang This Month
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Monthly Counsellor Meeting (Recorded Exclusively under Counselor) */}
              <View style={styles.card}>
                <View style={styles.sectionHeader}>
                  <View style={[styles.sectionIcon, { backgroundColor: '#F0FDF4' }]}>
                    <Ionicons name="chatbubbles-outline" size={18} color="#16A34A" />
                  </View>
                  <Text style={[styles.sectionTitle, { color: theme.thickColor }]}>Monthly Counsellor Meeting (50 Marks)</Text>
                  <View
                    style={[
                      styles.marksBadge,
                      monthlyMeetingAttended
                        ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                        : { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.marksBadgeText,
                        monthlyMeetingAttended ? { color: '#15803D' } : { color: '#6B7280' },
                      ]}
                    >
                      {monthlyMeetingAttended ? '50/50 M' : '0/50 M'}
                    </Text>
                  </View>
                </View>

                <View style={[styles.highlightBadge, { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }]}>
                  <Ionicons name="shield-checkmark-outline" size={15} color="#16A34A" />
                  <Text style={[styles.highlightBadgeText, { color: '#14532D' }]}>
                    Recorded by Counsellor • Monthly one-on-one meeting details are managed and marked exclusively by your Counsellor.
                  </Text>
                </View>

                <View style={[{ backgroundColor: monthlyMeetingAttended ? '#DCFCE7' : '#F8FAFC', borderColor: monthlyMeetingAttended ? '#86EFAC' : '#E2E8F0', borderWidth: 1, padding: 12, borderRadius: 10, marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                  <Ionicons
                    name={monthlyMeetingAttended ? 'checkmark-circle' : 'time-outline'}
                    size={22}
                    color={monthlyMeetingAttended ? '#15803D' : '#64748B'}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 13, color: monthlyMeetingAttended ? '#15803D' : '#334155' }}>
                      {monthlyMeetingAttended ? 'Counsellor Status: Attended (50 Marks)' : 'Counsellor Status: Pending / Not Conducted'}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                      {monthlyMeetingAttended
                        ? 'Your counsellor has marked your monthly meeting as attended for this month.'
                        : 'Attendance will be evaluated by your counsellor in the monthly review.'}
                    </Text>
                  </View>
                </View>
              </View>
            </>
          )}

          {/* Audit Reason if Editing Existing */}
          {isAlreadySubmitted && (
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <Ionicons name="pencil-outline" size={18} color={THEME.colors.warning} />
                <Text style={styles.sectionTitle}>Correction / Update Reason</Text>
              </View>
              <TextInput
                style={[styles.textInput, { height: 60 }]}
                multiline
                value={correctionReason}
                onChangeText={setCorrectionReason}
                placeholder="Briefly state reason for updating this record..."
              />
            </View>
          )}

          {/* Submit Button or Submission Closed Banner */}
          {selectedDate < getYesterdayStr() ? (
            <View style={[styles.submitButton, { backgroundColor: '#9CA3AF' }]}>
              <Ionicons name="lock-closed" size={18} color="#FFFFFF" />
              <Text style={styles.submitButtonText}>Submission Closed (Not Filled)</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.submitButton, { backgroundColor: theme.thickColor }, isSaving && styles.submitButtonDisabled]}
              onPress={handleSave}
              disabled={isSaving}
            >
              {isSaving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <Ionicons name="checkmark-done" size={20} color="#FFFFFF" />
                  <Text style={styles.submitButtonText}>
                    {isAlreadySubmitted ? 'Update Sadhana Card' : 'Submit Daily Sadhana'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </ScrollView>
      )}

      {/* Date Picker Modal */}
      <PastDateSelectorModal
        visible={showDatePicker}
        selectedDate={selectedDate}
        onSelectDate={(newDate) => setSelectedDate(newDate)}
        onClose={() => setShowDatePicker(false)}
      />

      {/* Time Picker Modal */}
      <TimeSelectorModal
        visible={timePickerTarget !== null}
        title={
          timePickerTarget === 'japa'
            ? 'Select Japa Completion Time'
            : timePickerTarget === 'sleep'
            ? 'Select Bedtime (Night Sleep)'
            : 'Select Wake-up Time (Morning)'
        }
        initialTime={
          timePickerTarget === 'japa'
            ? completionTime
            : timePickerTarget === 'sleep'
            ? sleepTime
            : wakeUpTime
        }
        presets={
          timePickerTarget === 'japa'
            ? japaPresets
            : timePickerTarget === 'sleep'
            ? sleepPresets
            : wakePresets
        }
        onSelectTime={(newTime24) => {
          if (timePickerTarget === 'japa') setCompletionTime(newTime24);
          else if (timePickerTarget === 'sleep') setSleepTime(newTime24);
          else if (timePickerTarget === 'wake') setWakeUpTime(newTime24);
        }}
        onClose={() => setTimePickerTarget(null)}
      />

      {/* Edit Declared Commitment Target Modal */}
      <Modal
        visible={showEditDeclaredModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowEditDeclaredModal(false)}
      >
        <TouchableWithoutFeedback onPress={() => setShowEditDeclaredModal(false)}>
          <View style={styles.modalBackdrop}>
            <TouchableWithoutFeedback>
              <View style={styles.modalCard}>
                <View style={styles.modalHeader}>
                  <View style={styles.modalTitleRow}>
                    <Ionicons name="ribbon" size={20} color={THEME.colors.gold} />
                    <Text style={styles.modalTitle}>Daily Chanting Target</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setShowEditDeclaredModal(false)}
                    style={styles.modalCloseBtn}
                  >
                    <Ionicons name="close" size={22} color={THEME.colors.textMuted} />
                  </TouchableOpacity>
                </View>

                <Text style={styles.modalDescription}>
                  Target rounds can be modified after your counsellor approves your request. Select or enter your desired daily chanting target below:
                </Text>

                {user?.targetRoundsRequested && (
                  <View style={styles.modalPendingNotice}>
                    <Ionicons name="hourglass" size={15} color="#B45309" />
                    <Text style={styles.modalPendingNoticeText}>
                      Pending Request: {user.targetRoundsRequested} Rounds (Awaiting Counsellor Approval)
                    </Text>
                  </View>
                )}

                {/* Quick Target Chips */}
                <View style={styles.targetChipsGrid}>
                  {[16, 18, 20, 24, 32, 64].map((r) => {
                    const isSelected = parseInt(newDeclaredTarget, 10) === r;
                    return (
                      <TouchableOpacity
                        key={r}
                        style={[
                          styles.targetChip,
                          isSelected && styles.targetChipActive,
                        ]}
                        onPress={() => setNewDeclaredTarget(String(r))}
                      >
                        <Text
                          style={[
                            styles.targetChipText,
                            isSelected && styles.targetChipTextActive,
                          ]}
                        >
                          {r} Rounds
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Custom Number Stepper */}
                <View style={styles.customTargetRow}>
                  <Text style={styles.customTargetLabel}>Target Commitment:</Text>
                  <View style={styles.modalStepperRow}>
                    <TouchableOpacity
                      style={styles.stepperBtn}
                      onPress={() => {
                        const cur = parseInt(newDeclaredTarget, 10) || 16;
                        if (cur > 1) setNewDeclaredTarget(String(cur - 1));
                      }}
                    >
                      <Ionicons name="remove" size={18} color={THEME.colors.primary} />
                    </TouchableOpacity>

                    <TextInput
                      style={styles.modalStepperInput}
                      keyboardType="numeric"
                      value={newDeclaredTarget}
                      onChangeText={setNewDeclaredTarget}
                      placeholder="16"
                      selectTextOnFocus
                    />

                    <TouchableOpacity
                      style={styles.stepperBtn}
                      onPress={() => {
                        const cur = parseInt(newDeclaredTarget, 10) || 16;
                        setNewDeclaredTarget(String(cur + 1));
                      }}
                    >
                      <Ionicons name="add" size={18} color={THEME.colors.primary} />
                    </TouchableOpacity>
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.modalSaveButton}
                  onPress={handleSaveDeclaredTarget}
                >
                  <Ionicons name="paper-plane" size={18} color="#FFFFFF" />
                  <Text style={styles.modalSaveButtonText}>
                    {user?.targetRoundsRequested ? 'Update Target Request' : 'Submit for Counsellor Approval'}
                  </Text>
                </TouchableOpacity>

                {user?.targetRoundsRequested && (
                  <TouchableOpacity
                    style={styles.modalCancelRequestBtn}
                    onPress={handleCancelDeclaredTargetRequest}
                  >
                    <Ionicons name="close-circle-outline" size={16} color="#DC2626" />
                    <Text style={styles.modalCancelRequestBtnText}>Cancel Pending Request</Text>
                  </TouchableOpacity>
                )}
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  dateBar: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EBEBEB',
    paddingVertical: 6,
  },
  dateBarScroll: {
    paddingHorizontal: 10,
    gap: 8,
    flexDirection: 'row',
  },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 4,
  },
  datePillActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryDark,
  },
  datePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  datePillTextActive: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  calendarPill: {
    borderColor: THEME.colors.goldLight,
  },
  pastDateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.goldLight,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 6,
  },
  pastDateBannerText: {
    fontSize: 12,
    color: THEME.colors.primaryDark,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: THEME.colors.textMuted,
  },
  scrollContent: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.soft,
  },
  scoreRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  scoreLabel: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  scoreValue: {
    fontSize: 24,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  scoreDenom: {
    fontSize: 14,
    color: THEME.colors.textMuted,
    fontWeight: 'normal',
  },
  gradeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    alignItems: 'center',
    maxWidth: '65%',
  },
  gradeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  percentText: {
    color: THEME.colors.goldLight,
    fontSize: 11,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  breakdownChip: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingVertical: 5,
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  chipJapa: {
    backgroundColor: '#FFEDD5',
    borderColor: '#FDBA74',
  },
  chipReading: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  chipHearing: {
    backgroundColor: '#E0F2FE',
    borderColor: '#7DD3FC',
  },
  chipSleep: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  breakdownChipLabel: {
    fontSize: 10,
    color: THEME.colors.textMuted,
  },
  breakdownChipValue: {
    fontSize: 11,
    fontWeight: 'bold',
    color: THEME.colors.primary,
    marginTop: 1,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.soft,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionIcon: {
    marginRight: 6,
  },
  sectionTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  marksBadge: {
    backgroundColor: THEME.colors.primaryUltraLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(194, 65, 12, 0.2)',
  },
  marksBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  halfInput: {
    flex: 1,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
    marginBottom: 4,
  },
  textInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
    color: THEME.colors.text,
  },
  timePickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 4,
  },
  customTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  timePickerButtonFlex: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  directTimeInputWrapper: {
    width: 75,
  },
  directTimeInput: {
    height: 38,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: THEME.colors.primary,
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: 'bold',
    color: THEME.colors.text,
  },
  quickPresetsScrollContainer: {
    marginBottom: 6,
  },
  quickPresetsList: {
    gap: 6,
    paddingVertical: 2,
  },
  quickPresetChip: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  quickPresetChipActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryDark,
  },
  quickPresetChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
  },
  quickPresetChipTextActive: {
    color: '#FFFFFF',
  },
  timePickerButtonText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: THEME.colors.text,
    marginLeft: 8,
  },
  timePickerButtonCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 9,
    gap: 4,
  },
  timePickerButtonTextCompact: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  changeTimeBadge: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  changeTimeBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  minuteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  quickDurationRow: {
    flexDirection: 'row',
    gap: 4,
  },
  durChip: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  durChipActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryDark,
  },
  durChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  durChipTextActive: {
    color: '#FFFFFF',
  },
  hintText: {
    fontSize: 10.5,
    color: THEME.colors.textMuted,
    marginTop: 2,
  },
  highlightBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 8,
    marginBottom: 4,
    gap: 7,
  },
  highlightBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#92400E',
    flex: 1,
    lineHeight: 16,
  },
  restSummaryBox: {
    backgroundColor: THEME.colors.primaryUltraLight,
    borderRadius: 8,
    padding: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: 'rgba(194, 65, 12, 0.2)',
  },
  restSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  restSummaryText: {
    fontSize: 11.5,
    color: THEME.colors.primary,
  },
  restMarksNote: {
    fontSize: 10.5,
    color: THEME.colors.textMuted,
    marginTop: 2,
  },
  submitButton: {
    backgroundColor: THEME.colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 10,
    gap: 8,
    marginTop: 6,
    elevation: 3,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  commitmentBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  commitmentLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  commitmentLabel: {
    fontSize: 12,
    color: THEME.colors.text,
  },
  commitmentValue: {
    fontWeight: 'bold',
    color: THEME.colors.primaryDark,
  },
  editCommitmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  editCommitmentBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: THEME.colors.goldDark,
  },
  completedSection: {
    marginBottom: 10,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  stepperBtn: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperInput: {
    flex: 1,
    height: 42,
    backgroundColor: '#F9FAFB',
    borderWidth: 1.5,
    borderColor: THEME.colors.primary,
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  roundChipsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  roundChip: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  roundChipActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryDark,
  },
  roundChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  roundChipTextActive: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    width: '100%',
    maxWidth: 360,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalDescription: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    lineHeight: 17,
    marginBottom: 12,
  },
  targetChipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  targetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  targetChipActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryDark,
  },
  targetChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  targetChipTextActive: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  customTargetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    backgroundColor: '#F9FAFB',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  customTargetLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  modalStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modalStepperInput: {
    width: 50,
    height: 36,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 6,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: 'bold',
    color: THEME.colors.primary,
  },
  modalSaveButton: {
    backgroundColor: THEME.colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 8,
    gap: 6,
  },
  modalSaveButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  pendingTargetBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  pendingTargetBannerText: {
    fontSize: 11,
    color: '#92400E',
    flex: 1,
    lineHeight: 15,
  },
  modalPendingNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderLeftWidth: 3,
    borderLeftColor: '#D97706',
    padding: 9,
    borderRadius: 6,
    marginBottom: 12,
  },
  modalPendingNoticeText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
    flex: 1,
  },
  modalCancelRequestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 8,
    paddingVertical: 8,
  },
  modalCancelRequestBtnText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: 'bold',
  },
  onlineReadingDescription: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    lineHeight: 16,
    marginBottom: 10,
  },
  selectedDayReadingBox: {
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 12,
    marginBottom: 12,
  },
  selectedDayReadingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  selectedDayReadingTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.text,
  },
  statusPillSmall: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusPillSmallText: {
    fontSize: 10,
    fontWeight: '700',
  },
  paButtonGroup: {
    flexDirection: 'row',
    gap: 8,
  },
  paButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    gap: 6,
    borderWidth: 1.5,
  },
  paButtonPresentActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  paButtonAbsentActive: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  paButtonDim: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D1D5DB',
  },
  paButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  paButtonTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  weekendNoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  weekendNoteTitle: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#92400E',
    marginBottom: 2,
  },
  weekendNoteText: {
    fontSize: 11,
    color: '#92400E',
    lineHeight: 16,
  },
  weekdayTableContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  weekdayTableHeaderRow: {
    backgroundColor: '#F3F4F6',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  weekdayTableHeaderText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.text,
  },
  weekdayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  weekdayRowSelected: {
    backgroundColor: '#FEF9C3',
  },
  weekdayInfo: {
    flex: 1,
    flexDirection: 'column',
    justifyContent: 'center',
  },
  weekdayDayName: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  weekdayDayNameSelected: {
    color: '#854D0E',
    fontWeight: 'bold',
  },
  weekdayDayDate: {
    fontSize: 11,
    color: THEME.colors.textMuted,
  },
  selectedDayBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF08A',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    marginTop: 2,
  },
  selectedDayBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#713F12',
  },
  weekdayButtonGroup: {
    flexDirection: 'row',
    gap: 6,
  },
  tablePaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    gap: 4,
  },
  tablePaButtonPresent: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  tablePaButtonAbsent: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  tablePaButtonDim: {
    backgroundColor: '#F9FAFB',
    borderColor: '#E5E7EB',
  },
  tablePaButtonText: {
    fontSize: 11,
    fontWeight: '600',
  },
  tablePaButtonTextActive: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  satsangDescription: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    lineHeight: 16,
    marginBottom: 10,
  },
  satsangPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  satsangPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    gap: 5,
  },
  satsangPillAttended: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  satsangPillAbsent: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  satsangPillNotHeld: {
    backgroundColor: '#D97706',
    borderColor: '#D97706',
  },
  satsangPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.text,
  },
  satsangPillTextActive: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  syncStatusContainer: {
    marginBottom: 8,
    alignItems: 'flex-start',
  },
  syncedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
    borderWidth: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  syncedText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#065F46',
  },
  offlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
    borderWidth: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  offlineText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#92400E',
  },
  savingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
    borderWidth: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  savingText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#1E40AF',
  },
});
