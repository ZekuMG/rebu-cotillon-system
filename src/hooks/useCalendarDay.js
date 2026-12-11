import { useEffect, useState } from 'react';

const calendarKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// A mounted register can stay open overnight. Recompute daily data at midnight
// and when a backgrounded window becomes active again, without polling.
export default function useCalendarDay() {
  const [day, setDay] = useState(() => calendarKey(new Date()));
  useEffect(() => {
    let timer;
    const refresh = () => {
      const now = new Date();
      setDay(calendarKey(now));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 25);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, Math.max(1, midnight.getTime() - now.getTime()));
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}
