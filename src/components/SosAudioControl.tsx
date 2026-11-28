import { useEffect, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { AudioStatus, sosAudio } from "../services/sosAudio";

export default function SosAudioControl({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<AudioStatus>(() => sosAudio.getStatus());
  const [muted, setMuted] = useState<boolean>(() => sosAudio.isMuted());

  useEffect(() => {
    const sync = () => {
      setStatus(sosAudio.getStatus());
      setMuted(sosAudio.isMuted());
    };
    sync();
    return sosAudio.subscribe(sync);
  }, []);

  const handleToggle = () => {
    if (status === "blocked_autoplay") {
      sosAudio.unlockFromGesture();
      if (muted) sosAudio.setMuted(false, true);
      else sosAudio.playEmergencyPattern();
      return;
    }
    sosAudio.toggleMute(true);
  };

  const label =
    status === "unavailable"
      ? "Audio Unavailable"
      : muted
      ? "Sound Muted"
      : status === "blocked_autoplay"
      ? "Tap to Enable Siren"
      : status === "playing"
      ? "Siren Active"
      : "Alarm Ready";

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={status === "unavailable"}
      title={
        status === "blocked_autoplay"
          ? "Browser blocked autoplay — tap to start audible SOS alarm"
          : muted
          ? "Unmute SOS emergency alarm"
          : "Mute SOS emergency alarm"
      }
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
        status === "unavailable"
          ? "border-slate-700 bg-slate-800/40 text-slate-500 cursor-not-allowed"
          : muted
          ? "border-slate-600 bg-[#16233a] text-slate-300 hover:bg-[#1d3358]"
          : status === "blocked_autoplay"
          ? "border-amber-500/70 bg-amber-600/25 text-amber-200 hover:bg-amber-600/35"
          : status === "playing"
          ? "border-red-500/70 bg-red-600/25 text-red-200 hover:bg-red-600/35"
          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
      }`}
      aria-label={label}
    >
      {muted || status === "unavailable" ? (
        <VolumeX className="h-3.5 w-3.5" />
      ) : (
        <Volume2 className={`h-3.5 w-3.5 ${status === "playing" ? "animate-pulse" : ""}`} />
      )}
      {!compact && <span>{label}</span>}
    </button>
  );
}
