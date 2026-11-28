import { useCallback, useEffect, useRef, useState } from "react";
import { GpsSnapshot, LocationStatus } from "../types/sos";

const STALE_THRESHOLD_MS = 60_000;
const APPROX_ACCURACY_METERS = 100;

function computeStatus(
  coords: { latitude: number | null; longitude: number | null; accuracy: number | null },
  timestamp: number | null,
  isManual: boolean
): LocationStatus {
  if (isManual && coords.latitude == null) return "manual";
  if (coords.latitude == null || coords.longitude == null) return "unavailable";
  if (timestamp && Date.now() - timestamp > STALE_THRESHOLD_MS) return "gps_stale";
  if (coords.accuracy != null && coords.accuracy > APPROX_ACCURACY_METERS) return "gps_approximate";
  return "gps_live";
}

export function useLiveGps(activeTracking: boolean) {
  const [gps, setGps] = useState<GpsSnapshot>({
    latitude: null,
    longitude: null,
    accuracy: null,
    altitude: null,
    timestamp: null,
    status: "unavailable",
  });
  const [busy, setBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const manualRef = useRef(false);
  const watchIdRef = useRef<number | null>(null);

  const applyPosition = useCallback((pos: GeolocationPosition) => {
    manualRef.current = false;
    setPermissionDenied(false);
    const snap: GpsSnapshot = {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? null,
      altitude: pos.coords.altitude ?? null,
      timestamp: pos.timestamp || Date.now(),
      status: computeStatus(
        {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
        },
        pos.timestamp || Date.now(),
        false
      ),
    };
    setGps(snap);
    return snap;
  }, []);

  const handleError = useCallback((err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) {
      setPermissionDenied(true);
    }
    setGps((prev) => ({
      ...prev,
      status: prev.latitude != null ? "gps_stale" : manualRef.current ? "manual" : "unavailable",
      error:
        err.code === err.PERMISSION_DENIED
          ? "Location permission denied. Enter location manually or allow GPS in browser settings."
          : err.code === err.TIMEOUT
          ? "GPS signal timed out. Retrying or use manual location."
          : "GPS unavailable on this device. Manual location fallback active.",
    }));
  }, []);

  const captureOnce = useCallback((): Promise<GpsSnapshot> => {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        const fallback: GpsSnapshot = {
          latitude: null,
          longitude: null,
          accuracy: null,
          altitude: null,
          timestamp: null,
          status: manualRef.current ? "manual" : "unavailable",
          error: "Geolocation is not supported in this browser.",
        };
        setGps(fallback);
        resolve(fallback);
        return;
      }

      setBusy(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setBusy(false);
          resolve(applyPosition(pos));
        },
        (err) => {
          setBusy(false);
          handleError(err);
          resolve({
            latitude: gps.latitude,
            longitude: gps.longitude,
            accuracy: gps.accuracy,
            altitude: gps.altitude,
            timestamp: gps.timestamp,
            status: gps.latitude != null ? "gps_stale" : manualRef.current ? "manual" : "unavailable",
            error: err.message,
          });
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
        }
      );
    });
  }, [applyPosition, gps.accuracy, gps.altitude, gps.latitude, gps.longitude, gps.timestamp, handleError]);

  const markManual = useCallback(() => {
    manualRef.current = true;
    setGps((prev) => ({
      ...prev,
      status: prev.latitude != null ? prev.status : "manual",
    }));
  }, []);

  useEffect(() => {
    if (!activeTracking || typeof navigator === "undefined" || !navigator.geolocation) {
      if (watchIdRef.current != null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      applyPosition,
      handleError,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 5000,
      }
    );

    return () => {
      if (watchIdRef.current != null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [activeTracking, applyPosition, handleError]);

  // Periodically flag stale GPS if no updates arrive for > 60s
  useEffect(() => {
    const id = setInterval(() => {
      setGps((prev) => {
        if (prev.latitude == null || !prev.timestamp) return prev;
        const nextStatus = computeStatus(prev, prev.timestamp, manualRef.current);
        return nextStatus === prev.status ? prev : { ...prev, status: nextStatus };
      });
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  return {
    gps,
    gpsBusy: busy,
    permissionDenied,
    captureOnce,
    markManual,
  };
}
