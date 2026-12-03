"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import { useRouter } from "next/navigation";

import {
  addMapperItem,
  applyMapperText,
  clearMapperZoneItems,
  deleteMapperZone,
  fetchZoneInventory,
  refreshMapperZones,
  removeMapperItem,
  renameMapperZone,
  saveMapperZone,
  captureMapperZoneLocation,
} from "./actions";
import {
  ImagesCard,
  type ImagesExtractProgress,
} from "@/components/mapper/images-card";
import { PlaceNav } from "@/components/place-nav";
import { MapperStatus } from "@/components/mapper-status";
import { readMapperToken } from "@/lib/survey/mapper-token-client";
import { holdScreenAwake } from "@/lib/survey/screen-awake";
import { compressImageForUpload } from "@/lib/vision/compress-image-client";
import { MAX_PROCESS_PHOTOS } from "@/lib/vision/constants";
import {
  findSimilarZones,
  mergeZoneContent,
} from "@/lib/zones/similar-zones";
import {
  applySummaryEntries,
  splitSummaryEntries,
  type SummaryMode,
} from "@/lib/zones/summary-lines";
import type { ZoneItemRow, ZoneListRow } from "@/lib/supabase/store";

type ProcessPhotosApiResult =
  | {
      ok: true;
      draftText: string;
      item_count: number;
      failures: Array<{ image_index: number; error: string }>;
    }
  | { ok: false; error: string };

function mergeDraftTexts(drafts: string[]): string {
  const cleaned = drafts.map((d) => d.trim()).filter(Boolean);
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return cleaned[0];

  const zonePrefix = cleaned[0].split(".")[0]?.trim() || cleaned[0];
  const items = new Set<string>();
  for (const draft of cleaned) {
    const dot = draft.indexOf(".");
    const rest = dot >= 0 ? draft.slice(dot + 1) : draft;
    for (const part of rest.split(",")) {
      const name = part.trim();
      if (name) items.add(name);
    }
  }
  if (items.size === 0) return zonePrefix;
  return `${zonePrefix}. ${Array.from(items).join(", ")}`;
}

/** Rough prior for first photo before we have timings (~OpenAI vision + RTT). */
const DEFAULT_SECONDS_PER_PHOTO = 18;
const COMPRESS_SECONDS_PER_PHOTO = 0.4;

type ExtractProgress = ImagesExtractProgress;

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `~${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 10) return rem === 0 ? `~${m} min` : `~${m}m ${rem}s`;
  return `~${m} min`;
}

function estimateEtaSeconds(input: {
  phase: "compressing" | "extracting";
  total: number;
  elapsedMs: number;
  completedExtracts: number;
  /** Photos still queued including the one in flight */
  remainingExtracts: number;
}): number {
  const avgExtractSec =
    input.completedExtracts > 0
      ? input.elapsedMs / 1000 / input.completedExtracts
      : DEFAULT_SECONDS_PER_PHOTO;

  if (input.phase === "compressing") {
    return (
      input.remainingExtracts * COMPRESS_SECONDS_PER_PHOTO +
      input.total * avgExtractSec
    );
  }

  // In-flight photo: credit elapsed time since last completion against avg
  if (input.remainingExtracts <= 0) return 0;
  const sinceLastCompleteMs =
    input.completedExtracts > 0
      ? input.elapsedMs - input.completedExtracts * avgExtractSec * 1000
      : input.elapsedMs;
  const currentRemaining = Math.max(
    3,
    avgExtractSec - Math.max(0, sinceLastCompleteMs) / 1000
  );
  const afterCurrent = Math.max(0, input.remainingExtracts - 1) * avgExtractSec;
  return currentRemaining + afterCurrent;
}

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start: () => void;
};

type Props = {
  placeId: string;
  placeName: string;
  initialZones: ZoneListRow[];
  layoutVersionId: string | null;
  places: Array<{ id: string; name: string }>;
  visitRoutes: Array<{ keyword: string; targetName: string }>;
  visitRoutesEnabled: boolean;
  visitRoutesNote: string | null;
  sessionUploads: boolean;
};

export function MapperClient(props: Props) {
  const router = useRouter();
  const [zones, setZones] = useState(props.initialZones);
  const [text, setText] = useState("");
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
  const [similarZones, setSimilarZones] = useState<ZoneListRow[] | null>(null);
  const [zoneType, setZoneType] = useState("aisle");
  const [zoneLabel, setZoneLabel] = useState("");
  const [zoneSummary, setZoneSummary] = useState("");
  const [zoneNote, setZoneNote] = useState("");
  const [zonePlacement, setZonePlacement] = useState("");
  const [zoneCategory, setZoneCategory] = useState("");
  const [launchKeyword, setLaunchKeyword] = useState("");
  const [zoneLocation, setZoneLocation] = useState<{
    latitude: number;
    longitude: number;
    accuracy_m: number | null;
  } | null>(null);
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    accuracy: number | null;
  } | null>(null);
  const [poseError, setPoseError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [inspectItems, setInspectItems] = useState<ZoneItemRow[]>([]);
  const [addItemName, setAddItemName] = useState("");
  const [summaryInput, setSummaryInput] = useState("");
  const [summaryMode, setSummaryMode] = useState<SummaryMode>("append");
  const [signBusy, setSignBusy] = useState(false);
  const signInputRef = useRef<HTMLInputElement>(null);
  const zoneLabelRef = useRef<HTMLInputElement>(null);
  const [saveMode, setSaveMode] = useState<"append" | "replace">("append");
  const [extractProgress, setExtractProgress] = useState<ExtractProgress | null>(
    null
  );
  const [listening, setListening] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<
    | "save-zone"
    | "publish"
    | "rename"
    | "delete"
    | "location"
    | "refresh"
    | "add-item"
    | "remove-item"
    | "clear-items"
    | "photos"
    | null
  >(null);

  function runBusy(
    action: NonNullable<typeof busy>,
    working: string,
    work: () => Promise<void>
  ) {
    setBusy(action);
    setError(null);
    setStatus(working);
    startTransition(async () => {
      try {
        await work();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
        setStatus(null);
      } finally {
        setBusy(null);
      }
    });
  }
  const [leaving, setLeaving] = useState<{ title: string; detail: string } | null>(
    null
  );
  const extractStartedAtRef = useRef(0);
  const etaTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function clearEtaTick() {
    if (etaTickRef.current != null) {
      clearInterval(etaTickRef.current);
      etaTickRef.current = null;
    }
  }

  useEffect(() => () => clearEtaTick(), []);

  // Persist ?access_token= for survey APIs (sessionStorage)
  useEffect(() => {
    readMapperToken();
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) {
      setPoseError("Geolocation unavailable");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
        });
        setPoseError(null);
      },
      (err) => setPoseError(err.message),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const zoneReady = Boolean(zoneLabel.trim());
  const activeZone =
    (activeZoneId && zones.find((z) => z.id === activeZoneId)) || null;

  function selectZone(z: ZoneListRow) {
    setActiveZoneId(z.id);
    setZoneType(z.zone_type);
    setZoneLabel(z.zone_label);
    setZoneSummary(z.zone_description || "");
    setZoneNote(z.near_landmark || "");
    setZonePlacement(z.placement_note || "");
    setZoneCategory(z.category || "");
    setLaunchKeyword(z.launch_keyword || "");
    setZoneLocation(
      z.latitude != null && z.longitude != null
        ? {
            latitude: z.latitude,
            longitude: z.longitude,
            accuracy_m: z.location_accuracy_m,
          }
        : null
    );
    setInspectId(z.id);
    setStatus(`Active zone · ${z.zone_type} ${z.zone_label}`);
    setError(null);
  }

  function startNewZone() {
    const hasDraft = Boolean(
      activeZoneId ||
        zoneLabel.trim() ||
        zoneSummary.trim() ||
        zoneNote.trim() ||
        zonePlacement.trim() ||
        zoneCategory.trim() ||
        launchKeyword.trim() ||
        zoneLocation ||
        summaryInput.trim()
    );
    if (hasDraft && !window.confirm("Start a new zone? This form will be cleared.")) {
      return;
    }
    setActiveZoneId(null);
    setZoneType("aisle");
    setZoneLabel("");
    setZoneSummary("");
    setZoneNote("");
    setZonePlacement("");
    setZoneCategory("");
    setLaunchKeyword("");
    setZoneLocation(null);
    setInspectId(null);
    setInspectItems([]);
    setSummaryInput("");
    setError(null);
    setStatus("New zone. Choose a type and a label, then Create zone.");
    zoneLabelRef.current?.focus();
  }

  const submitText = useCallback(() => {
    const value = text.trim();
    if (!value) {
      setError("Type or speak something first");
      return;
    }
    if (!zoneLabel.trim()) {
      setError("Set or load an active zone first");
      return;
    }
    runBusy(
      "publish",
      saveMode === "replace" ? "Replacing and publishing…" : "Adding and publishing…",
      async () => {
      const res = await applyMapperText({
        place_id: props.placeId,
        text: value,
        sticky_zone_type: zoneType,
        sticky_zone_label: zoneLabel.trim(),
        mode: saveMode,
        publish: true,
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setActiveZoneId(res.zone.id);
      setZoneType(res.zone.zone_type);
      setZoneLabel(res.zone.zone_label);
      setText("");
      setStatus(
        `${saveMode === "replace" ? "Replaced" : "Saved"} ${res.zone.zone_type} ${res.zone.zone_label}` +
          (res.items_added ? ` · ${res.items_added} item(s)` : "") +
          (res.published ? " · published" : "")
      );
      setInspectId(res.zone.id);
    });
  }, [text, zoneType, zoneLabel, saveMode, props.placeId]);

  function onCaptureLocation() {
    if (!coords) {
      setError(poseError || "Waiting for a GPS fix");
      return;
    }
    const fix = {
      latitude: coords.lat,
      longitude: coords.lng,
      accuracy_m: coords.accuracy,
    };
    setZoneLocation(fix);
    setError(null);
    if (!activeZoneId) {
      setStatus("Location captured. Save zone to keep it on this aisle.");
      return;
    }
    runBusy("location", "Saving location…", async () => {
      const res = await captureMapperZoneLocation({
        place_id: props.placeId,
        zone_id: activeZoneId,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracy_m: fix.accuracy_m,
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setStatus("Location saved on this zone. Later publishing will not move it.");
    });
  }

  function commitZone(target?: ZoneListRow) {
    const merging = Boolean(target);
    const merged = target
      ? mergeZoneContent(target, { description: zoneSummary, note: zoneNote })
      : null;
    const type = target?.zone_type || zoneType;
    const label = target?.zone_label || zoneLabel.trim();
    const description = merged?.description ?? zoneSummary;
    const note = merged?.note ?? zoneNote;
    const keepExistingPin =
      Boolean(target) && target?.latitude != null && target?.longitude != null;
    setSimilarZones(null);
    runBusy(
      "save-zone",
      merging ? `Merging into ${type} ${label}…` : activeZoneId ? "Saving zone…" : "Creating zone…",
      async () => {
        const res = await saveMapperZone({
          place_id: props.placeId,
          zone_type: type,
          zone_label: label,
          zone_description: description,
          near_landmark: note,
          placement_note: zonePlacement,
          category: zoneCategory,
          launch_keyword: launchKeyword,
          ...(!keepExistingPin && zoneLocation ? { location: zoneLocation } : {}),
        });
        if (!res.ok) {
          setError(res.error);
          setStatus(null);
          return;
        }
        setZones(res.zones);
        setActiveZoneId(res.zone.id);
        setInspectId(res.zone.id);
        setZoneType(res.zone.zone_type);
        setZoneLabel(res.zone.zone_label);
        if (merged) {
          setZoneSummary(description);
          setZoneNote(note);
        }
        setStatus(
          merging
            ? `Merged into ${res.zone.zone_type} ${res.zone.zone_label}`
            : `Zone saved · ${res.zone.zone_type} ${res.zone.zone_label}`
        );
      }
    );
  }

  function onSaveZone() {
    if (!zoneLabel.trim()) {
      setError("Enter a zone type and label");
      return;
    }
    const matches = findSimilarZones(zones, zoneType, zoneLabel, activeZoneId);
    if (matches.length) {
      setSimilarZones(matches);
      setError(null);
      return;
    }
    commitZone();
  }

  function onRenameZone() {
    if (!activeZoneId || !zoneLabel.trim()) {
      setError("Load a zone, edit the label, then tap Rename");
      return;
    }
    runBusy("rename", "Renaming zone…", async () => {
      const res = await renameMapperZone({
        place_id: props.placeId,
        zone_id: activeZoneId,
        zone_type: zoneType,
        zone_label: zoneLabel.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setZoneType(res.zone.zone_type);
      setZoneLabel(res.zone.zone_label);
      setStatus(`Renamed to ${res.zone.zone_type} ${res.zone.zone_label}`);
    });
  }

  function onDeleteZone() {
    if (!activeZoneId || !activeZone) {
      setError("Load a zone first");
      return;
    }
    if (
      !window.confirm(
        `Delete zone ${activeZone.zone_type} ${activeZone.zone_label}? It will leave the list (soft delete).`
      )
    ) {
      return;
    }
    runBusy("delete", "Deleting zone…", async () => {
      const res = await deleteMapperZone({
        place_id: props.placeId,
        zone_id: activeZoneId,
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setActiveZoneId(null);
      setInspectId(null);
      setInspectItems([]);
      setZoneLabel("");
      setStatus("Zone deleted");
    });
  }

  useEffect(() => {
    if (!inspectId) {
      setInspectItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await fetchZoneInventory(inspectId);
      if (cancelled) return;
      if (res.ok) setInspectItems(res.items);
    })();
    return () => {
      cancelled = true;
    };
  }, [inspectId, zones]);

  function startSpeech() {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setError("Speech recognition not supported in this browser");
      return;
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setError("Speech failed");
    };
    rec.onresult = (ev) => {
      const said = ev.results[0]?.[0]?.transcript?.trim();
      if (said) setText((prev) => (prev ? `${prev} ${said}` : said));
    };
    rec.start();
  }

  function processPhotos(files: File[]): Promise<boolean> {
    return new Promise((resolve) => {
    if (!files.length) {
      setError("Take or add at least one photo");
      resolve(false);
      return;
    }
    if (!zoneReady) {
      setError("Set or load an active zone before processing photos");
      resolve(false);
      return;
    }
    setBusy("photos");
    setError(null);
    setStatus("Preparing photos…");
    const batch = files.slice(0, MAX_PROCESS_PHOTOS);
    const total = batch.length;
    const initialEta = formatDuration(
      total * COMPRESS_SECONDS_PER_PHOTO + total * DEFAULT_SECONDS_PER_PHOTO
    );
    extractStartedAtRef.current = Date.now();
    setExtractProgress({
      phase: "compressing",
      current: 0,
      total,
      percent: 2,
      label: `Preparing ${total} photo${total === 1 ? "" : "s"}…`,
      etaLabel: `About ${initialEta} remaining`,
    });

    startTransition(async () => {
      try {
        const compressed: File[] = [];
        for (let i = 0; i < batch.length; i++) {
          const elapsedMs = Date.now() - extractStartedAtRef.current;
          const etaSec = estimateEtaSeconds({
            phase: "compressing",
            total,
            elapsedMs,
            completedExtracts: 0,
            remainingExtracts: total - i,
          });
          setExtractProgress({
            phase: "compressing",
            current: i + 1,
            total,
            percent: Math.round(((i + 0.5) / total) * 8),
            label: `Compressing photo ${i + 1} of ${total}…`,
            etaLabel: `About ${formatDuration(etaSec)} remaining`,
          });
          compressed.push(await compressImageForUpload(batch[i]));
        }

        // One image per request — multi-file Server Actions crash on Vercel
        // body limits; batched vision also times out serverless defaults.
        const drafts: string[] = [];
        let itemCount = 0;
        let completedExtracts = 0;
        const failures: Array<{ image_index: number; error: string }> = [];
        const extractDurationsMs: number[] = [];

        for (let i = 0; i < compressed.length; i++) {
          const photoStart = Date.now();
          const remainingExtracts = total - i;
          const percent = Math.min(99, Math.round(8 + (i / total) * 92));

          const pushExtractProgress = (label: string) => {
            const elapsedMs = Date.now() - extractStartedAtRef.current;
            const etaSec = estimateEtaSeconds({
              phase: "extracting",
              total,
              elapsedMs,
              completedExtracts,
              remainingExtracts,
            });
            const etaLabel = `About ${formatDuration(etaSec)} remaining`;
            setExtractProgress({
              phase: "extracting",
              current: i + 1,
              total,
              percent,
              label,
              etaLabel,
            });
            setStatus(
              `Extracting photo ${i + 1} of ${total} · about ${formatDuration(etaSec)} left`
            );
          };

          pushExtractProgress(`Extracting photo ${i + 1} of ${total}…`);
          clearEtaTick();
          etaTickRef.current = setInterval(() => {
            pushExtractProgress(`Extracting photo ${i + 1} of ${total}…`);
          }, 1000);

          const formData = new FormData();
          formData.set("place_id", props.placeId);
          formData.set("sticky_zone_type", zoneType);
          formData.set("sticky_zone_label", zoneLabel.trim());
          formData.append("photos", compressed[i]);

          let response: Response;
          try {
            response = await fetch("/api/map/process-photos", {
              method: "POST",
              body: formData,
            });
          } finally {
            clearEtaTick();
          }

          let res: ProcessPhotosApiResult;
          try {
            res = (await response.json()) as ProcessPhotosApiResult;
          } catch {
            setExtractProgress(null);
            setError(
              `Photo ${i + 1} failed (${response.status}). Try again with fewer shots.`
            );
            resolve(false);
            return;
          }

          extractDurationsMs.push(Date.now() - photoStart);
          completedExtracts += 1;

          if (!res.ok) {
            failures.push({ image_index: i + 1, error: res.error });
          } else {
            drafts.push(res.draftText);
            itemCount += res.item_count;
            for (const f of res.failures) {
              failures.push({
                image_index: i + 1,
                error: f.error,
              });
            }
          }

          const afterElapsed = Date.now() - extractStartedAtRef.current;
          const afterEta = estimateEtaSeconds({
            phase: "extracting",
            total,
            elapsedMs: afterElapsed,
            completedExtracts,
            remainingExtracts: total - completedExtracts,
          });
          setExtractProgress({
            phase: "extracting",
            current: i + 1,
            total,
            percent: Math.round(8 + ((i + 1) / total) * 92),
            label:
              i + 1 < total
                ? `Finished photo ${i + 1} of ${total}`
                : `Finishing draft…`,
            etaLabel:
              i + 1 < total
                ? `About ${formatDuration(afterEta)} remaining`
                : "Almost done",
          });
        }

        if (drafts.length === 0) {
          setExtractProgress(null);
          setError(
            failures[0]?.error ||
              "Vision extract failed for all photos. Try one photo at a time."
          );
          resolve(false);
          return;
        }

        const draftText = mergeDraftTexts(drafts);
        setText(draftText);
        const failNote =
          failures.length > 0
            ? ` · ${failures.length} image warning(s)`
            : "";
        const avgSec =
          extractDurationsMs.length > 0
            ? extractDurationsMs.reduce((a, b) => a + b, 0) /
              extractDurationsMs.length /
              1000
            : DEFAULT_SECONDS_PER_PHOTO;
        const elapsedSec = (Date.now() - extractStartedAtRef.current) / 1000;
        setStatus(
          `Draft ready · ~${itemCount} item hit(s) from ${drafts.length}/${batch.length} photo(s)${failNote}. Took ${formatDuration(elapsedSec)} (~${Math.round(avgSec)}s/photo). Edit Text/speak, then Add or Replace.`
        );
        setExtractProgress(null);
        resolve(true);
      } catch (e) {
        clearEtaTick();
        setExtractProgress(null);
        setError(
          e instanceof Error
            ? e.message
            : "Process photos failed — try one image, or reload and retry."
        );
        resolve(false);
      } finally {
        setBusy(null);
      }
    });
    });
  }

  function onApplySummaryInput() {
    const incoming = splitSummaryEntries(summaryInput);
    if (incoming.length === 0) {
      setError("Enter one or more items for What's here");
      return;
    }
    setZoneSummary((current) => applySummaryEntries(current, incoming, summaryMode));
    setSummaryInput("");
    setError(null);
    setStatus(
      summaryMode === "replace"
        ? "What's here replaced. Save zone to publish."
        : "Added to What's here. Save zone to publish."
    );
  }

  async function onAisleSignPhoto(file: File) {
    setError(null);
    setSignBusy(true);
    const wake = holdScreenAwake();
    setStatus("Reading the aisle sign…");
    try {
      const compressed = await compressImageForUpload(file);
      const formData = new FormData();
      formData.set("place_id", props.placeId);
      formData.append("photos", compressed);
      const response = await fetch("/api/map/read-aisle-sign", {
        method: "POST",
        body: formData,
      });
      let res: {
        ok: boolean;
        error?: string;
        aisle_label?: string | null;
        entries?: string[];
      };
      try {
        res = (await response.json()) as typeof res;
      } catch {
        setError(`Sign read failed (${response.status}). Try the photo again.`);
        return;
      }
      if (!res.ok) {
        setError(res.error || "Could not read that aisle sign.");
        setStatus(null);
        return;
      }
      const entries = Array.isArray(res.entries) ? res.entries : [];
      if (res.aisle_label) setZoneLabel(res.aisle_label);
      if (entries.length > 0) {
        setZoneSummary((current) =>
          applySummaryEntries(current, entries, summaryMode)
        );
      }
      const aisleBit = res.aisle_label ? `Aisle ${res.aisle_label}` : "No aisle number";
      const listBit =
        entries.length === 1 ? "1 entry" : `${entries.length} entries`;
      const modeBit = summaryMode === "replace" ? "replaced" : "added";
      setStatus(
        `Sign read · ${aisleBit} · ${listBit} ${modeBit}. Review What's here, then Save zone.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that aisle sign.");
      setStatus(null);
    } finally {
      wake.release();
      setSignBusy(false);
      if (signInputRef.current) signInputRef.current.value = "";
    }
  }

  function onAddItem() {
    if (!inspectId || !addItemName.trim()) return;
    runBusy("add-item", "Adding item…", async () => {
      const res = await addMapperItem({
        place_id: props.placeId,
        zone_id: inspectId,
        item_name: addItemName,
        publish: true,
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setAddItemName("");
      setStatus(`Added item · zone now ${res.item_count} row(s)`);
      const inv = await fetchZoneInventory(inspectId);
      if (inv.ok) setInspectItems(inv.items);
    });
  }

  function onRemoveItem(itemId: string, name: string) {
    if (!inspectId) return;
    if (!window.confirm(`Remove “${name}” from this zone?`)) return;
    setRemovingId(itemId);
    runBusy("remove-item", `Removing “${name}”…`, async () => {
      try {
        const res = await removeMapperItem({
          place_id: props.placeId,
          zone_id: inspectId,
          item_id: itemId,
          publish: true,
        });
        if (!res.ok) {
          setError(res.error);
          setStatus(null);
          return;
        }
        setZones(res.zones);
        setInspectItems(res.items);
        setStatus(`Removed “${name}” · ${res.item_count} left`);
      } finally {
        setRemovingId(null);
      }
    });
  }

  function onClearZone() {
    if (!inspectId || !inspectZone) return;
    if (
      !window.confirm(
        `Remove ALL items from ${inspectZone.zone_type} ${inspectZone.zone_label}? This publishes an empty zone.`
      )
    ) {
      return;
    }
    runBusy("clear-items", "Removing items…", async () => {
      const res = await clearMapperZoneItems({
        place_id: props.placeId,
        zone_id: inspectId,
        publish: true,
      });
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setInspectItems([]);
      setStatus(
        `Removed all items from ${inspectZone.zone_type} ${inspectZone.zone_label}`
      );
    });
  }

  async function reloadZones() {
    setBusy("refresh");
    setError(null);
    setStatus("Refreshing zones…");
    try {
      const res = await refreshMapperZones(props.placeId);
      if (!res.ok) {
        setError(res.error);
        setStatus(null);
        return;
      }
      setZones(res.zones);
      setStatus("Zones refreshed");
    } finally {
      setBusy(null);
    }
  }

  const inspectZone = zones.find((z) => z.id === inspectId) || null;
  const locked = Boolean(busy) || pending;
  const showWorking = Boolean(signBusy || busy || extractProgress);
  const workingTitle =
    extractProgress?.label ||
    status ||
    (signBusy ? "Reading the sign…" : "Working…");

  if (leaving) {
    return <MapperStatus title={leaving.title} detail={leaving.detail} />;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header>
        <p style={eyebrow}>Place mapper</p>
        <h1 style={{ margin: "0 0 4px", fontSize: "1.75rem" }}>{props.placeName}</h1>
        <PlaceNav placeId={props.placeId} current="map" />
        {props.places.length > 0 ? (
          <label style={{ display: "block", marginTop: 12, fontSize: 14 }}>
            Place
            <select
              value={props.placeId}
              aria-label="Place"
              onChange={(e) => {
                const id = e.target.value;
                if (!id || id === props.placeId) return;
                const place = props.places.find((row) => row.id === id);
                setLeaving({
                  title: place?.name || "Place",
                  detail: "Opening place…",
                });
                router.push(`/map?place_id=${encodeURIComponent(id)}`);
              }}
              style={{ ...input, marginTop: 6, width: "100%" }}
            >
              {props.places.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p style={{ margin: "10px 0 0", fontSize: 14 }}>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setLeaving({ title: "Your places", detail: "Loading your places…" });
              router.push("/");
            }}
          >
            All places
          </a>
          {" · "}
          <a href="/api/auth/logout">Sign out</a>
        </p>
      </header>

      <section style={card}>
        <div style={{ fontSize: 15, lineHeight: 1.5, color: "#555" }}>
          Phone now:{" "}
          {coords
            ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` +
              (coords.accuracy != null ? ` ±${Math.round(coords.accuracy)}m` : "")
            : poseError || "Waiting for GPS…"}
        </div>
        <div style={{ color: "#888", fontSize: 14, marginTop: 4 }}>
          Capture the zone location while you are standing there. Publishing later does not move it.
        </div>
      </section>

      <section style={card}>
        <label style={label}>Active zone</label>
        <p style={{ ...hint, marginTop: 0 }}>
          New zone, read the sign, then create it.
        </p>

        <div style={stepBlock}>
          <div style={stepHead}>
            <span style={stepNum}>1</span>
            <span>New zone</span>
          </div>
          {activeZoneId ? (
            <p style={{ margin: "0 0 8px", fontSize: "1.2rem", fontWeight: 700 }}>
              Editing {zoneType} {zoneLabel}
            </p>
          ) : (
            <p style={{ ...hint, marginTop: 0 }}>
              {zoneReady
                ? `${zoneType} ${zoneLabel.trim()} is ready to create.`
                : "Start here. The sign photo can fill the name."}
            </p>
          )}
          <button type="button" onClick={startNewZone} disabled={locked} style={stepBtn}>
            New zone
          </button>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <select
              value={zoneType}
              onChange={(e) => setZoneType(e.target.value)}
              aria-label="Zone type"
              style={input}
            >
              <option value="aisle">aisle</option>
              <option value="section">section</option>
              <option value="shelf">shelf</option>
              <option value="shop">shop</option>
              <option value="facility">facility</option>
            </select>
            <input
              ref={zoneLabelRef}
              value={zoneLabel}
              onChange={(e) => setZoneLabel(e.target.value)}
              placeholder="9, Frozen foods, or Adidas"
              aria-label="Zone label"
              style={{ ...input, flex: 1 }}
            />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <select
              value={activeZoneId || ""}
              onChange={(e) => {
                const id = e.target.value;
                if (!id) {
                  startNewZone();
                  return;
                }
                const z = zones.find((row) => row.id === id);
                if (z) selectZone(z);
              }}
              style={{ ...input, flex: 1, minWidth: 160 }}
              aria-label="Open a saved zone"
            >
              <option value="">
                {zones.length ? "Or open a saved zone…" : "No zones yet"}
              </option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.zone_type} {z.zone_label} ({z.item_count})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void reloadZones()}
              disabled={locked}
              style={secondaryBtn}
            >
              {busy === "refresh" ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        <div style={stepBlock}>
          <div style={stepHead}>
            <span style={stepNum}>2</span>
            <span>Read the sign</span>
          </div>
          <input
            ref={signInputRef}
            type="file"
            accept="image/*"
            aria-label="Aisle or section sign photo"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onAisleSignPhoto(file);
            }}
          />
          <button
            type="button"
            onClick={() => signInputRef.current?.click()}
            disabled={locked || signBusy}
            aria-busy={signBusy}
            style={stepBtn}
          >
            {signBusy ? "Reading sign…" : "Read aisle or section sign"}
          </button>
          <p style={hint}>
            Photograph the aisle or section sign. It fills the name and What’s here.
          </p>
        </div>

        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 15, color: "#333" }}>
            Zone location:{" "}
            {zoneLocation
              ? `${zoneLocation.latitude.toFixed(5)}, ${zoneLocation.longitude.toFixed(5)}` +
                (zoneLocation.accuracy_m != null
                  ? ` ±${Math.round(zoneLocation.accuracy_m)}m`
                  : "")
              : "Not captured"}
          </div>
          <button
            type="button"
            onClick={onCaptureLocation}
            disabled={locked || !coords}
            style={{ ...secondaryBtn, marginTop: 8 }}
          >
            {busy === "location" ? "Saving location…" : "Capture location"}
          </button>
        </div>
        <label style={{ ...label, marginTop: 10 }}>
          What's here
          <textarea
            value={zoneSummary}
            onChange={(e) => setZoneSummary(e.target.value)}
            placeholder={"flour\nsugar\ncoffee\ntea"}
            aria-label="What is in this area"
            rows={4}
            style={{ ...input, width: "100%", marginTop: 6, resize: "vertical" }}
          />
        </label>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            marginTop: 8,
            fontSize: 15,
            alignItems: "center",
          }}
        >
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="radio"
              name="summaryMode"
              checked={summaryMode === "append"}
              onChange={() => setSummaryMode("append")}
            />
            Add to what's here
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="radio"
              name="summaryMode"
              checked={summaryMode === "replace"}
              onChange={() => setSummaryMode("replace")}
            />
            Replace what's here
          </label>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input
            value={summaryInput}
            onChange={(e) => setSummaryInput(e.target.value)}
            placeholder="flour, sugar, coffee, tea"
            aria-label="Add what's here items"
            style={{ ...input, flex: 1 }}
          />
          <button
            type="button"
            onClick={onApplySummaryInput}
            disabled={locked || signBusy}
            style={primaryBtn}
          >
            {summaryMode === "replace" ? "Replace" : "Add"}
          </button>
        </div>
        <p style={hint}>
          Add or Replace updates this list before you create the zone.
        </p>
        <label style={{ ...label, marginTop: 10 }}>
          How to find it
          <textarea
            value={zoneNote}
            onChange={(e) => setZoneNote(e.target.value)}
            placeholder="Near dairy, beside the produce at the far end of the store"
            aria-label="How to find this area"
            rows={2}
            style={{ ...input, width: "100%", marginTop: 6, resize: "vertical" }}
          />
        </label>
        <label style={{ ...label, marginTop: 10 }}>
          Category
          <input
            value={zoneCategory}
            onChange={(e) => setZoneCategory(e.target.value)}
            placeholder="Clothing, Food, Household"
            aria-label="Zone category"
            style={{ ...input, width: "100%", marginTop: 6 }}
          />
        </label>
        <label style={{ ...label, marginTop: 10 }}>
          Where in the place
          <input
            value={zonePlacement}
            onChange={(e) => setZonePlacement(e.target.value)}
            placeholder="second floor"
            aria-label="Where in the place"
            style={{ ...input, width: "100%", marginTop: 6 }}
          />
        </label>
        <label style={{ ...label, marginTop: 10 }}>
          Visit route
          <select
            value={launchKeyword}
            onChange={(e) => setLaunchKeyword(e.target.value)}
            aria-label="Visit route"
            style={{ ...input, width: "100%", marginTop: 6 }}
          >
            <option value="">None</option>
            {props.visitRoutes.map((route) => (
              <option key={route.keyword} value={route.keyword}>
                {route.keyword} — {route.targetName}
              </option>
            ))}
            {launchKeyword &&
            !props.visitRoutes.some((route) => route.keyword === launchKeyword) ? (
              <option value={launchKeyword}>{launchKeyword} — not on this bot</option>
            ) : null}
          </select>
        </label>
        <p style={hint}>
          {props.visitRoutesNote
            ? props.visitRoutesNote
            : props.visitRoutes.length === 0
              ? "This bot has no visit routes yet. Add a keyword and target bot under Visit routes in ChatIQ."
              : props.visitRoutesEnabled
                ? "Pick a route from this place's bot. The assistant offers that visit. Shoppers do not see the command."
                : "Pick a route from this place's bot. Turn Visit routes on in ChatIQ or the command is ignored."}
        </p>
        <div style={stepBlock}>
          <div style={stepHead}>
            <span style={stepNum}>3</span>
            <span>{activeZoneId ? "Save zone" : "Create zone"}</span>
          </div>
          <button
            type="button"
            onClick={onSaveZone}
            disabled={locked || !zoneReady}
            aria-busy={busy === "save-zone"}
            style={stepBtn}
          >
            {busy === "save-zone"
              ? activeZoneId
                ? "Saving zone…"
                : "Creating…"
              : activeZoneId
                ? "Save zone"
                : "Create zone"}
          </button>
          <p style={hint}>
            This publishes what’s here and how to find it. A shopper can ask for either.
          </p>
          {activeZoneId ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              <button
                type="button"
                onClick={onRenameZone}
                disabled={locked || !zoneReady}
                style={secondaryBtn}
              >
                {busy === "rename" ? "Renaming…" : "Rename"}
              </button>
              <button
                type="button"
                onClick={onDeleteZone}
                disabled={locked}
                style={{ ...secondaryBtn, color: "#b71c1c", borderColor: "#ef9a9a" }}
              >
                {busy === "delete" ? "Deleting…" : "Delete zone"}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section style={card}>
        <label style={label}>Text / speak</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="aisle 9. cereal, peanut butter, jelly"
          style={{ ...input, resize: "vertical", width: "100%" }}
        />
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            marginTop: 8,
            fontSize: 15,
            alignItems: "center",
          }}
        >
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="radio"
              name="saveMode"
              checked={saveMode === "append"}
              onChange={() => setSaveMode("append")}
            />
            Add to zone
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="radio"
              name="saveMode"
              checked={saveMode === "replace"}
              onChange={() => setSaveMode("replace")}
            />
            Replace all items in zone
          </label>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          <button type="button" onClick={submitText} disabled={locked} aria-busy={busy === "publish"} style={primaryBtn}>
            {busy === "publish"
              ? saveMode === "replace"
                ? "Replacing…"
                : "Publishing…"
              : saveMode === "replace"
                ? "Replace & publish"
                : "Add & publish"}
          </button>
          <button type="button" onClick={startSpeech} disabled={locked || listening} style={secondaryBtn}>
            {listening ? "Listening…" : "Speak"}
          </button>
        </div>
        {busy === "publish" ? (
          <p role="status" aria-live="polite" style={{ ...hint, color: "#111", fontWeight: 600 }}>
            {status}
          </p>
        ) : null}
      </section>

      <ImagesCard
        placeId={props.placeId}
        zoneReady={zoneReady}
        zoneType={zoneType}
        zoneLabel={zoneLabel}
        extractProgress={extractProgress}
        pending={pending}
        sessionUploads={props.sessionUploads}
        onProcess={processPhotos}
        onDraft={(draft) => {
          setText((prev) => (prev.trim() ? prev : draft.text));
          if (draft.zoneType) setZoneType(draft.zoneType);
          if (draft.zoneLabel) setZoneLabel(draft.zoneLabel);
        }}
        onStatus={setStatus}
        onError={setError}
      />

      {error ? (
        <p style={{ color: "#b71c1c", margin: 0, fontSize: 15 }}>{error}</p>
      ) : null}
      {status ? (
        <p style={{ color: "#1b5e20", margin: 0, fontSize: 15 }}>{status}</p>
      ) : null}

      {inspectZone ? (
        <section style={card}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              marginBottom: 8,
            }}
          >
            <h2 style={{ margin: 0, fontSize: "1.25rem" }}>
              Inspect · {inspectZone.zone_type} {inspectZone.zone_label}
            </h2>
            <button
              type="button"
              onClick={onClearZone}
              disabled={locked || inspectItems.length === 0}
              style={{ ...secondaryBtn, color: "#b71c1c", borderColor: "#ef9a9a" }}
            >
              {busy === "clear-items" ? "Removing…" : "Remove all"}
            </button>
          </div>
          <ul style={{ listStyle: "none", margin: "0 0 12px", padding: 0, fontSize: 16 }}>
            {inspectItems.length === 0 ? (
              <li style={{ color: "#666", padding: "6px 0" }}>No items yet</li>
            ) : (
              inspectItems.slice(0, 80).map((it) => {
                const name = it.canonical_name || it.raw_label || "item";
                return (
                  <li
                    key={it.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 0",
                      borderBottom: "1px solid #eee",
                    }}
                  >
                    <span>{name}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(it.id, name)}
                      disabled={locked}
                      style={linkBtn}
                    >
                      {busy === "remove-item" && removingId === it.id ? "Removing…" : "Remove"}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
          {inspectItems.length > 80 ? (
            <p style={hint}>Showing first 80…</p>
          ) : null}
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={addItemName}
              onChange={(e) => setAddItemName(e.target.value)}
              placeholder="Add one item"
              style={{ ...input, flex: 1 }}
            />
            <button type="button" onClick={onAddItem} disabled={locked} style={primaryBtn}>
              {busy === "add-item" ? "Adding…" : "Add"}
            </button>
          </div>
        </section>
      ) : null}

      {similarZones ? (
        <div role="dialog" aria-modal="true" aria-labelledby="similar-zone-title" style={workingOverlay}>
          <div style={{ ...workingCard, textAlign: "left" }}>
            <p id="similar-zone-title" style={{ margin: 0, fontSize: 22, fontWeight: 700, lineHeight: 1.25 }}>
              A similar zone already exists
            </p>
            <p style={{ margin: "8px 0 0", color: "#444", fontSize: 16, lineHeight: 1.4 }}>
              {zoneType} {zoneLabel.trim()} is close to{" "}
              {similarZones.length === 1 ? "this zone" : "these zones"}. Merge adds what’s here onto the existing name.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
              {similarZones.map((zone) => (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => commitZone(zone)}
                  style={stepBtn}
                >
                  Merge into {zone.zone_type} {zone.zone_label}
                </button>
              ))}
              {similarZones.some(
                (zone) =>
                  zone.zone_type !== zoneType || zone.zone_label !== zoneLabel.trim()
              ) ? (
                <button type="button" onClick={() => commitZone()} style={{ ...secondaryBtn, width: "100%" }}>
                  {activeZoneId ? "Save as a separate zone" : "Create a separate zone"}
                </button>
              ) : null}
              <button type="button" onClick={() => setSimilarZones(null)} style={{ ...secondaryBtn, width: "100%" }}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showWorking ? (
        <div role="status" aria-live="assertive" style={workingOverlay}>
          <div style={workingCard}>
            <div className="mapper-spin" aria-hidden="true" />
            <p style={{ margin: "16px 0 0", fontSize: 22, fontWeight: 700, lineHeight: 1.25 }}>
              {workingTitle}
            </p>
            {extractProgress ? (
              <p style={{ margin: "8px 0 0", color: "#444", fontSize: 16 }}>
                {extractProgress.current}/{extractProgress.total}
                {extractProgress.etaLabel ? ` · ${extractProgress.etaLabel}` : ""}
              </p>
            ) : (
              <p style={{ margin: "8px 0 0", color: "#444", fontSize: 16 }}>Please wait</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const eyebrow: CSSProperties = {
  margin: 0,
  fontSize: 13,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "#888",
};

const card: CSSProperties = {
  background: "#fff",
  border: "1px solid #e5e5e5",
  borderRadius: 12,
  padding: 14,
};

const label: CSSProperties = {
  display: "block",
  fontSize: 15,
  fontWeight: 600,
  marginBottom: 6,
};

const hint: CSSProperties = {
  margin: "6px 0 0",
  fontSize: 14,
  color: "#777",
};

const input: CSSProperties = {
  fontSize: 17,
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid #ccc",
  background: "#fff",
};

const stepBlock: CSSProperties = {
  marginTop: 16,
  paddingTop: 14,
  borderTop: "1px solid #eee",
};

const stepHead: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  marginBottom: 8,
  fontSize: 17,
  fontWeight: 700,
};

const stepNum: CSSProperties = {
  width: 28,
  height: 28,
  borderRadius: 999,
  background: "#111",
  color: "#fff",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 15,
  flex: "0 0 auto",
};

const stepBtn: CSSProperties = {
  width: "100%",
  fontSize: 18,
  padding: "14px 16px",
  borderRadius: 10,
  border: "none",
  background: "#111",
  color: "#fff",
  fontWeight: 700,
};

const workingOverlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 40,
  background: "rgba(0,0,0,0.55)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
};

const workingCard: CSSProperties = {
  width: "min(100%, 360px)",
  background: "#fff",
  borderRadius: 16,
  padding: "28px 22px",
  textAlign: "center",
};

const primaryBtn: CSSProperties = {
  fontSize: 16,
  padding: "10px 14px",
  borderRadius: 8,
  border: "none",
  background: "#111",
  color: "#fff",
  fontWeight: 600,
};

const secondaryBtn: CSSProperties = {
  fontSize: 16,
  padding: "10px 14px",
  borderRadius: 8,
  border: "1px solid #ccc",
  background: "#fff",
  color: "#111",
};

const linkBtn: CSSProperties = {
  border: "none",
  background: "none",
  color: "#0b5fff",
  fontSize: 15,
  padding: 0,
};

