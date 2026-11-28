import useSWR, { mutate } from 'swr';
import { getTimetableEnabled } from '../api/course';

const KEY = 'timetable-enabled';

export const applyTimetableStatus = (enabled: boolean) => {
  void mutate(KEY, enabled, { revalidate: false });
};

export const refreshTimetableStatus = () => {
  void mutate(KEY);
};

export type TimetableStatus = 'loading' | 'enabled' | 'disabled' | 'error';

export const useTimetableEnabled = () => {
  const { data, error, isLoading, mutate: revalidate } = useSWR(KEY, getTimetableEnabled);
  const status: TimetableStatus = error
    ? 'error'
    : isLoading || data === undefined
      ? 'loading'
      : data
        ? 'enabled'
        : 'disabled';
  return {
    enabled: status === 'enabled',
    isLoading: status === 'loading',
    status,
    retry: () => { void revalidate(); },
  };
};