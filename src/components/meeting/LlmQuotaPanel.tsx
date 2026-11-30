import React, { useEffect, useState } from "react";
import type { LlmRateLimitSnapshot } from "../../types/electron";

const formatCompactCount = (value: number): string =>
  value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k` : String(Math.max(0, Math.round(value)));

const formatCountdown = (ms: number): string => {
  const totalSeconds = Math.ceil(ms / 1000);
  if (totalSeconds < 60) return `in ${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `in ${minutes}m ${totalSeconds % 60}s`;
  return `in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

const THROTTLE_BADGE_MS = 15_000;

/** Groq's headers are a snapshot from the last call; once a reset time passes, that window is full again. */
const describeRateLimit = (limit: LlmRateLimitSnapshot, now: number) => {
  const tokensReset = limit.tokensResetAt !== null && now >= limit.tokensResetAt;
  const requestsReset = limit.requestsResetAt !== null && now >= limit.requestsResetAt;
  const tokensLeft = tokensReset ? limit.tokensLimit : limit.tokensRemaining;
  const requestsLeft = requestsReset ? limit.requestsLimit : limit.requestsRemaining;
  const tokenFraction =
    tokensLeft !== null && limit.tokensLimit ? Math.min(1, Math.max(0, tokensLeft / limit.tokensLimit)) : 1;
  const isThrottled = limit.rateLimitedAt !== null && now - limit.rateLimitedAt < THROTTLE_BADGE_MS;

  return {
    tokenFraction,
    isThrottled,
    tokensText:
      tokensLeft === null
        ? "?"
        : `${formatCompactCount(tokensLeft)}${limit.tokensLimit ? ` / ${formatCompactCount(limit.tokensLimit)}` : ""}`,
    tokensResetText:
      !tokensReset && limit.tokensResetAt !== null && tokenFraction < 1 ? formatCountdown(limit.tokensResetAt - now) : "",
    requestsText:
      requestsLeft === null
        ? "?"
        : `${requestsLeft.toLocaleString()}${limit.requestsLimit ? ` / ${limit.requestsLimit.toLocaleString()}` : ""}`,
    barClass: isThrottled || tokenFraction < 0.2 ? "bg-rose-400" : tokenFraction < 0.5 ? "bg-amber-300" : "bg-emerald-400"
  };
};

/** True while any visible value will still change on its own (a token countdown or the throttle badge). */
const needsTicking = (limits: LlmRateLimitSnapshot[], now: number): boolean =>
  limits.some(
    (limit) =>
      (limit.tokensResetAt !== null && limit.tokensResetAt > now) ||
      (limit.rateLimitedAt !== null && now - limit.rateLimitedAt < THROTTLE_BADGE_MS)
  );

/**
 * Live Groq quota. Kept as its own component so its 1s countdown re-renders only this
 * small panel, and the ticker stops entirely once every window has refilled.
 */
const LlmQuotaPanel: React.FC = () => {
  const [limits, setLimits] = useState<LlmRateLimitSnapshot[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const apply = (snapshots: LlmRateLimitSnapshot[]) => {
      if (cancelled || !Array.isArray(snapshots)) return;
      setLimits(snapshots);
      setNow(Date.now());
    };
    window.electronAPI.getLlmRateLimits?.().then(apply).catch(() => undefined);
    const unsubscribe = window.electronAPI.onLlmRateLimits?.(apply);
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const ticking = needsTicking(limits, now);
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);

  if (limits.length === 0) return null;

  return (
    <div className="mb-3 rounded-xl border border-white/35 bg-slate-900/45 p-2.5 text-xs text-slate-100">
      <div className="flex flex-col gap-1.5">
        {limits.map((limit) => {
          const view = describeRateLimit(limit, now);
          return (
            <div key={limit.model} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold">{limit.model.split("/").pop()}</span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-1.5 w-16 overflow-hidden rounded-full bg-white/15">
                  <span
                    className={`block h-full rounded-full ${view.barClass}`}
                    style={{ width: `${Math.round(view.tokenFraction * 100)}%` }}
                  />
                </span>
                <span>
                  {view.tokensText} tokens/min left
                  {view.tokensResetText && <span className="text-slate-300"> · refills {view.tokensResetText}</span>}
                </span>
              </span>
              <span>{view.requestsText} requests/day left</span>
              {view.isThrottled && <span className="font-semibold text-rose-300">Rate limited, retrying</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default LlmQuotaPanel;
