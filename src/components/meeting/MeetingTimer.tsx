import React, { useEffect, useState } from "react";

const format = (totalSeconds: number) => {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [hrs, mins, secs].map((n) => n.toString().padStart(2, "0")).join(":");
};

/**
 * Elapsed-time label for a running meeting. It owns its own 1 s tick so that only this
 * <span> re-renders each second — previously a `duration` state in MeetingMode re-rendered
 * the entire ~4,000-line component tree every second for the whole meeting.
 * Time is derived from `startedAt`, so it never drifts if a tick is delayed.
 */
export const MeetingTimer: React.FC<{ startedAt: number | null; className?: string }> = ({
  startedAt,
  className
}) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const seconds = startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
  return <span className={className}>{format(seconds)}</span>;
};
