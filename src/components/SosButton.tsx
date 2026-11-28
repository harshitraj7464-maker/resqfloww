import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Radio, ShieldCheck, X } from "lucide-react";
import { SosButtonState } from "../types/sos";
import { triggerHaptic } from "../services/notifications";
import { sosAudio } from "../services/sosAudio";

interface SosButtonProps {
  state: SosButtonState;
  onTriggerSos: () => Promise<void> | void;
  onRetry?: () => void;
  errorMessage?: string;
  disabled?: boolean;
}

const HOLD_DURATION_MS = 2000;
const COUNTDOWN_SECONDS = 3;

export default function SosButton({
  state,
  onTriggerSos,
  onRetry,
  errorMessage,
  disabled = false,
}: SosButtonProps) {
  const [phase, setPhase] = useState<"idle" | "holding" | "countdown" | "sending">("idle");
  const [holdProgress, setHoldProgress] = useState(0);
  const [countdown, setCountdown] = useState(COUNTDOWN_SECONDS);

  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);
  const countdownTimerRef = useRef<number | null>(null);

  const clearHold = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHoldProgress(0);
  };

  const clearCountdown = () => {
    if (countdownTimerRef.current != null) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHold();
      clearCountdown();
    };
  }, []);

  const effectiveState: SosButtonState =
    phase === "holding"
      ? "PRESS_AND_HOLD"
      : phase === "countdown"
      ? "COUNTDOWN"
      : phase === "sending"
      ? "SOS_ACTIVATED"
      : state;

  const startCountdown = () => {
    triggerHaptic([80, 40, 80]);
    setPhase("countdown");
    setCountdown(COUNTDOWN_SECONDS);

    let remaining = COUNTDOWN_SECONDS;
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        setPhase("sending");
        triggerHaptic([150, 50, 150]);
        Promise.resolve(onTriggerSos()).finally(() => {
          setPhase("idle");
        });
      } else {
        triggerHaptic(50);
        setCountdown(remaining);
      }
    }, 1000);
  };

  const beginHold = () => {
    if (disabled || phase !== "idle" || (state !== "READY" && state !== "FAILED_RETRY" && state !== "CANCELLED" && state !== "RESOLVED")) {
      return;
    }
    triggerHaptic(35);
    sosAudio.unlockFromGesture(); // unlock AudioContext during user gesture
    setPhase("holding");
    holdStartRef.current = performance.now();

    const tick = (now: number) => {
      const elapsed = now - holdStartRef.current;
      const pct = Math.min(1, elapsed / HOLD_DURATION_MS);
      setHoldProgress(pct);
      if (pct >= 1) {
        clearHold();
        startCountdown();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const cancelHold = () => {
    if (phase !== "holding") return;
    clearHold();
    setPhase("idle");
  };

  const cancelCountdown = () => {
    clearCountdown();
    setPhase("idle");
    triggerHaptic(30);
  };

  const radius = 92;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference * (1 - (phase === "holding" ? holdProgress : 0));

  const ringColor =
    effectiveState === "VOLUNTEER_ACCEPTED" ||
    effectiveState === "VOLUNTEER_EN_ROUTE" ||
    effectiveState === "HELP_ARRIVED" ||
    effectiveState === "RESOLVED"
      ? "border-emerald-500/70 bg-emerald-600/20 text-emerald-100"
      : effectiveState === "COUNTDOWN" || effectiveState === "SOS_ACTIVATED"
      ? "border-red-400 bg-red-600 text-white"
      : effectiveState === "PRESS_AND_HOLD"
      ? "border-red-400 bg-red-700 text-white scale-95"
      : effectiveState === "SEARCHING_FOR_VOLUNTEER" || effectiveState === "VOLUNTEER_FOUND"
      ? "border-amber-400/80 bg-amber-600/25 text-amber-100"
      : effectiveState === "FAILED_RETRY"
      ? "border-red-500 bg-red-900/50 text-red-100"
      : "border-red-500/80 bg-gradient-to-b from-red-600 to-red-700 text-white shadow-[0_0_45px_rgba(220,38,38,0.45)] hover:from-red-500 hover:to-red-600";

  return (
    <div className="flex flex-col items-center gap-4 select-none">
      <div className="relative grid place-items-center">
        {/* Progress ring during 2-second hold */}
        <svg className="pointer-events-none h-56 w-56 -rotate-90 sm:h-60 sm:w-60" viewBox="0 0 210 210" aria-hidden="true">
          <circle
            cx="105"
            cy="105"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="8"
          />
          {phase === "holding" && (
            <circle
              cx="105"
              cy="105"
              r={radius}
              fill="none"
              stroke="#fca5a5"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeOffset}
            />
          )}
        </svg>

        <button
          type="button"
          disabled={disabled}
          onPointerDown={beginHold}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onKeyDown={(e) => {
            if ((e.key === " " || e.key === "Enter") && !e.repeat && phase === "idle") {
              e.preventDefault();
              beginHold();
            }
          }}
          onKeyUp={(e) => {
            if (e.key === " " || e.key === "Enter") {
              cancelHold();
            }
          }}
          aria-label="Emergency SOS Button. Press and hold for 2 seconds to activate."
          className={`absolute grid h-44 w-44 place-items-center rounded-full border-4 p-4 text-center transition-all duration-150 focus:outline-none focus:ring-4 focus:ring-red-400/60 touch-none sm:h-48 sm:w-48 ${ringColor}`}
        >
          <div className="flex flex-col items-center gap-1.5">
            {effectiveState === "READY" || effectiveState === "CANCELLED" ? (
              <>
                <span className="text-4xl font-black tracking-wider">SOS</span>
                <span className="text-xs font-semibold uppercase tracking-wide text-red-100/90">
                  Hold 2 sec
                </span>
              </>
            ) : effectiveState === "PRESS_AND_HOLD" ? (
              <>
                <span className="text-2xl font-black tracking-wide">KEEP HOLDING</span>
                <span className="text-xs font-semibold text-red-100">
                  {Math.max(0.1, ((1 - holdProgress) * 2)).toFixed(1)}s…
                </span>
              </>
            ) : effectiveState === "COUNTDOWN" ? (
              <>
                <span className="text-5xl font-black tabular-nums">{countdown}</span>
                <span className="text-xs font-bold uppercase tracking-wider">Sending SOS…</span>
              </>
            ) : effectiveState === "SOS_ACTIVATED" ? (
              <>
                <Loader2 className="h-9 w-9 animate-spin" />
                <span className="text-sm font-bold">ACTIVATING SOS</span>
              </>
            ) : effectiveState === "SEARCHING_FOR_VOLUNTEER" ? (
              <>
                <Radio className="h-9 w-9 animate-pulse text-amber-300" />
                <span className="text-sm font-bold">SEARCHING</span>
              </>
            ) : effectiveState === "VOLUNTEER_FOUND" ? (
              <>
                <Radio className="h-9 w-9 text-amber-300" />
                <span className="text-sm font-bold">RESPONDER ALERTED</span>
              </>
            ) : effectiveState === "VOLUNTEER_ACCEPTED" || effectiveState === "VOLUNTEER_EN_ROUTE" ? (
              <>
                <ShieldCheck className="h-9 w-9 text-emerald-300" />
                <span className="text-sm font-bold">
                  {effectiveState === "VOLUNTEER_EN_ROUTE" ? "EN ROUTE" : "ASSIGNED"}
                </span>
              </>
            ) : effectiveState === "HELP_ARRIVED" || effectiveState === "RESOLVED" ? (
              <>
                <CheckCircle2 className="h-9 w-9 text-emerald-300" />
                <span className="text-sm font-bold">
                  {effectiveState === "RESOLVED" ? "RESOLVED" : "HELP ARRIVED"}
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-9 w-9 text-red-300" />
                <span className="text-sm font-bold">FAILED · RETRY</span>
              </>
            )}
          </div>
        </button>
      </div>

      {/* Countdown Cancel Action */}
      {phase === "countdown" && (
        <button
          type="button"
          onClick={cancelCountdown}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-500 bg-[#16233a] px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-[#1d3358]"
        >
          <X className="h-4 w-4" />
          CANCEL ACTIVATION ({countdown}s)
        </button>
      )}

      {effectiveState === "FAILED_RETRY" && (
        <div className="w-full max-w-sm rounded-xl border border-red-500/50 bg-red-950/50 p-3 text-center text-xs text-red-200">
          <p>{errorMessage || "Unable to send SOS. Check connection or call 112."}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 rounded-lg bg-red-600 px-4 py-1.5 font-semibold text-white hover:bg-red-500"
            >
              Retry SOS
            </button>
          )}
        </div>
      )}

      <p className="text-center text-xs text-slate-400">
        {phase === "idle" && (state === "READY" || state === "CANCELLED" || state === "RESOLVED")
          ? "Press and hold for 2 seconds to prevent accidental activation."
          : phase === "holding"
          ? "Release to cancel before countdown starts."
          : phase === "countdown"
          ? "Tap Cancel Activation if pressed by mistake."
          : ""}
      </p>
    </div>
  );
}
