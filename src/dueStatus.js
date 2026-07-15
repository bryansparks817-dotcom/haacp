/* Due / overdue computation shared between the React app and the service
   worker (sw.js). Keep this module free of DOM and React imports. */

export const PERIODIC_SYNC_TAG = "haccp-check";

export const DEFAULT_SETTINGS = {
  fermentationCheckHours: 4,
  curingCheckHours: 24,
  dryingCheckHours: 24,
  calibrationFrequencyDays: 7,
  dryingRoomCheckHours: 24,
};

export const STAGE_LABELS = {
  receiving: "Receiving",
  fermenting: "Fermentation (CCP-1F)",
  curing: "Whole-Muscle Curing (CCP-3)",
  drying: "Drying / Aging (CCP-2)",
  review: "Pre-Shipment Review",
  released: "Released",
};

export function hoursSince(iso) {
  if (!iso) return Infinity;
  return (Date.now() - new Date(iso).getTime()) / 36e5;
}

export function daysSince(iso) {
  return hoursSince(iso) / 24;
}

export function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* Fill in any missing pieces so state written by older versions of the app
   (or read from a service worker before first save) is safe to compute on. */
export function normalizeState(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    ...s,
    batches: Array.isArray(s.batches) ? s.batches : [],
    facilityLogs: {
      calibration: s.facilityLogs?.calibration || [],
      dryingRoomChecks: s.facilityLogs?.dryingRoomChecks || [],
    },
    settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
  };
}

export function batchDueInfo(batch, settings) {
  if (batch.stage === "released") return { state: "ok", label: "Released", next: null };

  if (batch.stage === "receiving") {
    return { state: "warn", label: "Receiving log not yet completed", next: null };
  }

  if (batch.stage === "fermenting") {
    const last = batch.fermentationEntries[batch.fermentationEntries.length - 1];
    const lastAt = last ? last.at : batch.startedFermentingAt;
    const h = hoursSince(lastAt);
    if (h > settings.fermentationCheckHours) return { state: "bad", label: `Fermentation check overdue (${Math.floor(h)}h since last reading)`, next: null };
    if (h > settings.fermentationCheckHours * 0.75) return { state: "warn", label: "Fermentation check due soon", next: null };
    return { state: "ok", label: "On track — fermenting", next: null };
  }

  if (batch.stage === "curing") {
    const last = batch.curingEntries[batch.curingEntries.length - 1];
    const lastAt = last ? last.at : batch.startedCuringAt;
    const h = hoursSince(lastAt);
    if (h > settings.curingCheckHours) return { state: "bad", label: `Curing check overdue (${Math.floor(h / 24)}d since last check)`, next: null };
    if (h > settings.curingCheckHours * 0.75) return { state: "warn", label: "Curing check due soon", next: null };
    return { state: "ok", label: "On track — curing", next: null };
  }

  if (batch.stage === "drying") {
    const last = batch.dryingEntries[batch.dryingEntries.length - 1];
    const lastAt = last ? last.at : batch.startedDryingAt;
    const h = hoursSince(lastAt);
    if (h > settings.dryingCheckHours) return { state: "bad", label: `Drying check overdue (${Math.floor(h / 24)}d since last weigh-in)`, next: null };
    if (h > settings.dryingCheckHours * 0.75) return { state: "warn", label: "Drying check due soon", next: null };
    return { state: "ok", label: "On track — drying", next: null };
  }

  if (batch.stage === "review") {
    return { state: "warn", label: "Ready for pre-shipment review", next: null };
  }

  return { state: "ok", label: "—", next: null };
}

export function calibrationDueInfo(facilityLogs, settings) {
  const last = facilityLogs.calibration[facilityLogs.calibration.length - 1];
  const d = last ? daysSince(last.at) : Infinity;
  if (d > settings.calibrationFrequencyDays) return { state: "bad", label: last ? `Overdue — last calibration ${Math.floor(d)}d ago` : "No calibration on record yet" };
  if (d > settings.calibrationFrequencyDays * 0.75) return { state: "warn", label: "Due soon" };
  return { state: "ok", label: `Last calibrated ${fmtDate(last.at)}` };
}

export function dryingRoomDueInfo(facilityLogs, settings) {
  const last = facilityLogs.dryingRoomChecks[facilityLogs.dryingRoomChecks.length - 1];
  const h = last ? hoursSince(last.at) : Infinity;
  if (h > settings.dryingRoomCheckHours) return { state: "bad", label: last ? `Overdue — last check ${Math.floor(h)}h ago` : "No room check on record yet" };
  if (h > settings.dryingRoomCheckHours * 0.75) return { state: "warn", label: "Due soon" };
  return { state: "ok", label: `Last checked ${fmtDateTime(last.at)}` };
}

/* Everything currently overdue, shaped for showNotification().
   `tag` keeps repeat notifications for the same item collapsing into one. */
export function collectOverdueNotifications(raw) {
  const state = normalizeState(raw);
  const items = [];

  state.batches.forEach((b) => {
    if (b.stage === "released") return;
    const info = batchDueInfo(b, state.settings);
    if (info.state === "bad") {
      items.push({
        tag: `haccp-batch-${b.id}`,
        title: `${b.name} — check overdue`,
        body: `${STAGE_LABELS[b.stage] || b.stage}: ${info.label}`,
      });
    }
  });

  // Facility reminders only matter while something is actually curing; skip
  // them (and the "no record yet" case) when there are no active batches.
  const hasActive = state.batches.some((b) => b.stage !== "released");
  if (hasActive) {
    const cal = calibrationDueInfo(state.facilityLogs, state.settings);
    if (cal.state === "bad") {
      items.push({ tag: "haccp-facility-cal", title: "Instrument calibration overdue", body: cal.label });
    }
    const room = dryingRoomDueInfo(state.facilityLogs, state.settings);
    if (room.state === "bad") {
      items.push({ tag: "haccp-facility-room", title: "Drying room check overdue", body: room.label });
    }
  }

  return items;
}
