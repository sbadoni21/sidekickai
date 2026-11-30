import React from "react";

interface AnswerCardProps<T> {
  item: T;
  meetingRole: string;
  /** True while this answer is the target of the follow-up composer. */
  isThreadActive?: boolean;
  render: (item: T) => React.ReactNode;
}

/**
 * Per-answer memo boundary. While one answer streams in, the answers array changes
 * ~20 times a second; without this every card (including syntax-highlighted code in
 * older answers) re-renders on each tick. A card re-renders only when its own item
 * object changes (items are updated immutably), the meeting role changes, or it becomes /
 * stops being the active follow-up thread.
 *
 * `render` is intentionally excluded from the comparison: it is recreated every parent
 * render, and its click handlers go through a ref in MeetingMode, so a cached card never
 * calls stale logic.
 */
function AnswerCardInner<T>({ item, render }: AnswerCardProps<T>) {
  return <>{render(item)}</>;
}

export const AnswerCard = React.memo(
  AnswerCardInner,
  (prev, next) =>
    prev.item === next.item &&
    prev.meetingRole === next.meetingRole &&
    prev.isThreadActive === next.isThreadActive
) as <T>(props: AnswerCardProps<T>) => React.ReactElement;
