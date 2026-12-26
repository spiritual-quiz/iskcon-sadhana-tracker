import { SadhanaEntry } from '../types/sadhana';
import { getDaysDifference } from './dateUtils';

export interface NotFilledResult {
  continuousMissedDays: number;
  lastFilledDate: string | null;
  hasNeverFilled: boolean;
}

/**
 * Determines whether an entry counts as an actual devotee Sadhana submission
 * (excluding automated attendance-only placeholders).
 */
export const isGenuineDevoteeSubmission = (entry: SadhanaEntry): boolean => {
  if (!entry || !entry.date) return false;
  if (entry.submittedByDevotee === false) return false;
  if (entry.correctionReason === 'Recorded Online Reading Session attendance') {
    return false;
  }
  return true;
};

/**
 * Computes how many continuous days a devotee has NOT filled Sadhana up to yesterdayStr.
 * Filling even 1 day breaks the streak (resets missed days back to 0 for that day).
 */
export const calculateContinuousNotFilledDays = (params: {
  entries: SadhanaEntry[];
  createdAt?: string;
  todayStr: string;
  yesterdayStr: string;
}): NotFilledResult => {
  const { entries, createdAt, todayStr, yesterdayStr } = params;

  const validDates = (entries || [])
    .filter((e) => isGenuineDevoteeSubmission(e) && e.date <= todayStr)
    .map((e) => e.date)
    .sort();

  if (validDates.length > 0) {
    const lastFilledDate = validDates[validDates.length - 1];
    if (lastFilledDate >= yesterdayStr) {
      return {
        continuousMissedDays: 0,
        lastFilledDate,
        hasNeverFilled: false,
      };
    }

    const missedDays = Math.max(0, getDaysDifference(lastFilledDate, yesterdayStr));
    return {
      continuousMissedDays: missedDays,
      lastFilledDate,
      hasNeverFilled: false,
    };
  }

  // Never filled any entry: count completed days since account creation up to yesterday
  const createdDateStr = createdAt ? createdAt.split('T')[0] : todayStr;
  if (createdDateStr >= todayStr) {
    return {
      continuousMissedDays: 0,
      lastFilledDate: null,
      hasNeverFilled: true,
    };
  }

  const missedSinceJoin = Math.max(0, getDaysDifference(createdDateStr, todayStr));
  return {
    continuousMissedDays: missedSinceJoin,
    lastFilledDate: null,
    hasNeverFilled: true,
  };
};
