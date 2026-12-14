"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowLeft, Check, ChevronsLeft, ChevronsRight, Clock3, Cloud, Download, Dumbbell, FileVideo, Loader2, Pause, Pencil, Play, RotateCcw, Settings2, SlidersHorizontal, Trash2, Upload, UserRound, X } from "lucide-react";

import { CloudVideoLibrary } from "@/components/cloud-video-library";
import { TrainingEditDialog } from "@/components/training-edit-dialog";
import { MomentEditDialog } from "@/components/moment-edit-dialog";
import { Badge, Button, Label, Panel, Select } from "@/components/ui";
import { useSoundPreference, VideoAudioToggle } from "@/components/video-audio-toggle";
import { VideoFullscreenButton } from "@/components/video-controls";
import type { AccountPayload, LiveSessionRecord, TrainingDetail, MomentRecord, MomentTypeRecord, PlayerActionRecord, SettingsPayload } from "@/lib/domain";
import { isExportPickerCancellation, pickExportDirectory, writeBlobToDirectory } from "@/lib/export-directory";
import { isFilePickerCancellation, saveFullVideo } from "@/lib/full-video-download";
import { apiFetch } from "@/lib/http";
import { getRememberedTrainingVideo, getRememberedTrainingVideoParts, rememberTrainingVideo } from "@/lib/local-video-store";
import { attachCloudVideo, getCloudVideoLibrary, getRemoteVideoUrl, uploadTrainingVideo, type CloudVideoAsset } from "@/lib/remote-video-store";
import { SmartVideoExportSession } from "@/lib/smart-video-export";
import { formatBytes, formatTime, roundTime } from "@/lib/time";
import { downloadBlob, exportQualityOptions, type ExportQuality } from "@/lib/video-export";

type ActiveMoment = { id: string; momentTypeId: string; startTimeSeconds: number };

export function AnalysisWorkspace({ trainingId }: { trainingId: string }) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const sourceFileRef = useRef<File | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [training, setTraining] = useState<TrainingDetail | null>(null);
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [teamName, setTeamName] = useState("Team");
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [restoringVideo, setRestoringVideo] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [seekTime, setSeekTime] = useState("");
  const [activeMoments, setActiveMoments] = useState<ActiveMoment[]>([]);
  const [selectedMomentId, setSelectedMomentId] = useState<string | null>(null);
  const [editingMoment, setEditingMoment] = useState<MomentRecord | null>(null);
  const [editingTraining, setEditingTraining] = useState(false);
  const [previewEnd, setPreviewEnd] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingMomentId, setExportingMomentId] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState("");
  const [showExportOptions, setShowExportOptions] = useState(false);
  const [exportQuality, setExportQuality] = useState<ExportQuality>("high");
  const [exportLayout, setExportLayout] = useState<"grouped" | "individual">("grouped");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const [showCloudLibrary, setShowCloudLibrary] = useState(false);
  const [cloudAssets, setCloudAssets] = useState<CloudVideoAsset[]>([]);
  const [loadingCloudLibrary, setLoadingCloudLibrary] = useState(false);
  const [cloudLibraryError, setCloudLibraryError] = useState<string | null>(null);
  const [attachingAssetId, setAttachingAssetId] = useState<string | null>(null);
  const [selectedPlannedExerciseId, setSelectedPlannedExerciseId] = useState("");
  const { soundEnabled, setSoundEnabled } = useSoundPreference();

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = !soundEnabled;
  }, [soundEnabled, sourceUrl]);

  useEffect(() => {
    let active = true;
    Promise.all([apiFetch<TrainingDetail>(`/api/trainings/${trainingId}`), apiFetch<SettingsPayload>("/api/settings"), apiFetch<AccountPayload>("/api/account").catch(() => null)])
      .then(async ([trainingData, settingsData, account]) => {
        if (!active) return;
        setTraining(trainingData);
        const firstAvailable = trainingData.plannedExercises.find((plan) => !trainingData.exercises.some((exercise) => exercise.plannedExerciseId === plan.id || (!exercise.plannedExerciseId && exercise.number === plan.number)));
        setSelectedPlannedExerciseId(firstAvailable?.id || "");
        setSettings(settingsData);
        setTeamName(account?.teamName || "Team");
        setSelectedMomentId(trainingData.moments[0]?.id || null);
        const file = await getRememberedTrainingVideo(trainingId).catch(() => null);
        if (active && file) {
          sourceFileRef.current = file;
          setSourceUrl(URL.createObjectURL(file));
          return;
        }
        if (trainingData.video?.storageStatus === "READY") {
          const remote = await getRemoteVideoUrl(trainingId).catch(() => null);
          if (active && remote) {
            setSourceUrl(remote.url);
            setDuration(trainingData.video.durationSeconds);
            return;
          }
        }
        const cloudSession = await apiFetch<LiveSessionRecord | null>(`/api/trainings/${trainingId}/live`).catch(() => null);
        if (active && cloudSession?.segments.some((segment) => segment.status === "READY" && segment.playbackUrl)) router.replace(`/live/${trainingId}`);
      })
      .catch((error: Error) => setNotice(error.message))
      .finally(() => {
        if (active) {
          setLoading(false);
          setRestoringVideo(false);
        }
      });
    return () => { active = false; };
  }, [router, trainingId]);

  useEffect(() => () => { if (sourceUrl) URL.revokeObjectURL(sourceUrl); }, [sourceUrl]);

  async function loadVideo(file?: File) {
    if (!file) return;
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    sourceFileRef.current = file;
    const url = URL.createObjectURL(file);
    setSourceUrl(url);
    await rememberTrainingVideo(trainingId, file).catch(() => undefined);
    setUploading(true);
    setUploadProgress(0);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      const result = await uploadTrainingVideo(trainingId, file, ({ progress, detail }) => {
        setUploadProgress(progress);
        setNotice(`${detail} ${Math.round(progress * 100)}%`);
      }, controller.signal);
      setDuration(result.durationSeconds);
      const savedTraining = await apiFetch<TrainingDetail>(`/api/trainings/${trainingId}`);
      setTraining(savedTraining);
      setNotice(result.resumed ? "Video upload resumed and completed successfully. The local copy remains active." : "Video stored securely in Cloudflare R2. The local copy remains active.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The video could not be uploaded.");
    } finally {
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      setUploading(false);
    }
  }

  function cancelUpload() {
    uploadAbortRef.current?.abort();
  }

  async function downloadFullVideo() {
    if (!training?.video || downloadingVideo) return;
    setDownloadingVideo(true);
    try {
      const localFile = sourceFileRef.current;
      await saveFullVideo({
        file: localFile,
        resolveRemoteUrl: !localFile && training.video.storageStatus === "READY" ? async () => (await getRemoteVideoUrl(trainingId)).url : undefined,
        fileName: localFile?.name || training.video.fileName,
        mimeType: localFile?.type || training.video.mimeType,
        onProgress: (progress) => setNotice(progress === null ? "Downloading the complete training video…" : `Downloading the complete training video… ${Math.round(progress * 100)}%`),
      });
      setNotice("Complete training video saved successfully.");
    } catch (error) {
      if (!isFilePickerCancellation(error)) setNotice(error instanceof Error ? error.message : "The complete training video could not be downloaded.");
    } finally {
      setDownloadingVideo(false);
    }
  }

  async function openCloudLibrary() {
    setShowCloudLibrary(true);
    setLoadingCloudLibrary(true);
    setCloudLibraryError(null);
    try {
      const result = await getCloudVideoLibrary();
      setCloudAssets(result.assets);
    } catch (error) {
      setCloudLibraryError(error instanceof Error ? error.message : "Could not load the cloud library.");
    } finally {
      setLoadingCloudLibrary(false);
    }
  }

  async function attachSelectedCloudVideo(asset: CloudVideoAsset) {
    setAttachingAssetId(asset.id);
    setCloudLibraryError(null);
    try {
      await attachCloudVideo(trainingId, asset.id);
      const [remote, savedTraining] = await Promise.all([
        getRemoteVideoUrl(trainingId),
        apiFetch<TrainingDetail>(`/api/trainings/${trainingId}`),
      ]);
      sourceFileRef.current = null;
      setSourceUrl(remote.url);
      setDuration(asset.durationSeconds);
      setTraining(savedTraining);
      setShowCloudLibrary(false);
      setNotice(`Using ${asset.fileName} from the shared cloud library.`);
    } catch (error) {
      setCloudLibraryError(error instanceof Error ? error.message : "Could not attach the selected cloud video.");
    } finally {
      setAttachingAssetId(null);
    }
  }

  const createMoment = useCallback(async (type: MomentTypeRecord, startTimeSeconds: number, endTimeSeconds: number) => {
    if (!training || endTimeSeconds <= startTimeSeconds) {
      setNotice("The end of a moment must be after its start.");
      return;
    }
    setSaving(true);
    try {
      const saved = await apiFetch<MomentRecord>(`/api/trainings/${training.id}/moments`, {
        method: "POST",
        body: JSON.stringify({ momentTypeId: type.id, startTimeSeconds, endTimeSeconds })
      });
      setTraining((current) => current ? { ...current, momentCount: current.momentCount + 1, moments: [...current.moments, saved].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds) } : current);
      setSelectedMomentId(saved.id);
      setNotice(`${type.name} saved: ${formatTime(startTimeSeconds)} – ${formatTime(endTimeSeconds)}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the moment.");
      setActiveMoments((current) => [...current, { id: `${type.id}-${startTimeSeconds}`, momentTypeId: type.id, startTimeSeconds }]);
    } finally { setSaving(false); }
  }, [training]);

  const toggleMoment = useCallback((type: MomentTypeRecord) => {
    if (!sourceUrl) {
      setNotice("Select the local training video first.");
      fileInputRef.current?.click();
      return;
    }
    const videoTime = roundTime(videoRef.current?.currentTime ?? currentTime);
    void createMoment(type, Math.max(0, roundTime(videoTime - 20)), videoTime);
  }, [createMoment, currentTime, sourceUrl]);

  async function markPlayerAction(playerId: string) {
    if (!training || !sourceUrl) return setNotice("Select the training video first.");
    const endTimeSeconds = roundTime(videoRef.current?.currentTime ?? currentTime);
    if (endTimeSeconds <= 0) return setNotice("Move the video forward before marking a player action.");
    try {
      const saved = await apiFetch<PlayerActionRecord>(`/api/trainings/${training.id}/player-actions`, { method: "POST", body: JSON.stringify({ playerId, startTimeSeconds: Math.max(0, roundTime(endTimeSeconds - 15)), endTimeSeconds }) });
      setTraining((current) => current ? { ...current, playerActions: [...current.playerActions, saved], playerActionCount: current.playerActionCount + 1 } : current);
      setNotice(`${saved.player.name}: previous 15 seconds saved.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not save the player action."); }
  }

  async function toggleExercise() {
    if (!training || !sourceUrl) return;
    const active = training.exercises.find((exercise) => exercise.endTimeSeconds === null);
    try {
      if (!active && training.plannedExercises.length && !selectedPlannedExerciseId) return setNotice("Select the exercise represented by this part of the video.");
      const saved = await apiFetch<TrainingDetail["exercises"][number]>(`/api/trainings/${training.id}/exercises`, { method: "POST", body: JSON.stringify({ action: active ? "end" : "start", timeSeconds: roundTime(currentTime), plannedExerciseId: active ? undefined : selectedPlannedExerciseId || null }) });
      setTraining((current) => current ? { ...current, exercises: active ? current.exercises.map((item) => item.id === saved.id ? saved : item) : [...current.exercises, saved], exerciseCount: active ? current.exerciseCount : current.exerciseCount + 1 } : current);
      if (!active) {
        const next = training.plannedExercises.find((plan) => plan.id !== selectedPlannedExerciseId && !training.exercises.some((exercise) => exercise.plannedExerciseId === plan.id || (!exercise.plannedExerciseId && exercise.number === plan.number)));
        setSelectedPlannedExerciseId(next?.id || "");
      }
      setNotice(`Exercise ${saved.number} ${active ? "ended" : "started"} at ${formatTime(currentTime)}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not update the exercise."); }
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.matches("input, textarea, select")) return;
      if (editingMoment || editingTraining || showCloudLibrary) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const video = videoRef.current;
        if (!video) return;
        event.preventDefault();
        const delta = event.key === "ArrowLeft" ? -5 : 5;
        const limit = duration || video.duration || 0;
        const next = Math.max(0, Math.min(limit, video.currentTime + delta));
        setPreviewEnd(null);
        video.currentTime = next;
        setCurrentTime(next);
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        const video = videoRef.current;
        if (!video) return;
        setPreviewEnd(null);
        if (video.paused) void video.play(); else video.pause();
        return;
      }
      const type = settings?.momentTypes.find((item) => item.active && item.defaultShortcut?.toLowerCase() === event.key.toLowerCase());
      if (!type) return;
      event.preventDefault();
      toggleMoment(type);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [duration, editingTraining, editingMoment, settings?.momentTypes, showCloudLibrary, toggleMoment]);

  function seekTo(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.max(0, Math.min(duration || video.duration || 0, seconds));
    setPreviewEnd(null);
    video.currentTime = next;
    setCurrentTime(next);
  }

  function seekBy(seconds: number) { seekTo((videoRef.current?.currentTime ?? currentTime) + seconds); }

  function goToExactTime() {
    const seconds = Number(seekTime);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration) {
      setNotice(`Enter a second between 0 and ${formatTime(duration)}.`);
      return;
    }
    seekTo(seconds);
  }

  function setRate(rate: number) {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    setPreviewEnd(null);
    if (video.paused) void video.play(); else video.pause();
  }

  function reviewMoment(moment: MomentRecord) {
    setSelectedMomentId(moment.id);
    const video = videoRef.current;
    if (!video) return;
    setPreviewEnd(moment.endTimeSeconds);
    video.currentTime = moment.startTimeSeconds;
    void video.play();
  }

  async function updateMoment(moment: MomentRecord, input: Record<string, unknown>) {
    const saved = await apiFetch<MomentRecord>(`/api/moments/${moment.id}`, { method: "PATCH", body: JSON.stringify(input) });
    setTraining((current) => current ? { ...current, moments: current.moments.map((item) => item.id === saved.id ? saved : item).sort((a, b) => a.startTimeSeconds - b.startTimeSeconds) } : current);
    setEditingMoment(null);
    setSelectedMomentId(saved.id);
    setNotice("Moment updated.");
  }

  async function toggleOutcome(moment: MomentRecord, outcome: "positive" | "negative") {
    try { await updateMoment(moment, { outcome: moment.outcome === outcome ? null : outcome }); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not classify the moment."); }
  }

  async function removeMoment(moment: MomentRecord) {
    if (!confirm(`Delete ${moment.momentType.name}?`)) return;
    try {
      await apiFetch(`/api/moments/${moment.id}`, { method: "DELETE" });
      setTraining((current) => {
        if (!current) return current;
        const moments = current.moments.filter((item) => item.id !== moment.id);
        setSelectedMomentId(moments[0]?.id || null);
        return { ...current, moments, momentCount: Math.max(0, current.momentCount - 1) };
      });
      setNotice("Moment deleted.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not delete the moment."); }
  }

  async function removeLastMoment(moment: MomentRecord | null) {
    if (!moment) return;
    try {
      await apiFetch(`/api/moments/${moment.id}`, { method: "DELETE" });
      setTraining((current) => {
        if (!current) return current;
        const moments = current.moments.filter((item) => item.id !== moment.id);
        setSelectedMomentId((selected) => selected === moment.id ? moments[0]?.id || null : selected);
        return { ...current, moments, momentCount: Math.max(0, current.momentCount - 1) };
      });
      setNotice(`Last recorded moment removed: ${moment.momentType.name} at ${formatTime(moment.startTimeSeconds)}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not remove the last recorded moment.");
    }
  }

  async function saveTraining(input: Record<string, unknown>) {
    const saved = await apiFetch<TrainingDetail>(`/api/trainings/${trainingId}`, { method: "PATCH", body: JSON.stringify(input) });
    setTraining(saved);
    setEditingTraining(false);
    setNotice("Training updated.");
  }

  async function removeCurrentTraining() {
    await apiFetch(`/api/trainings/${trainingId}`, { method: "DELETE" });
    router.replace("/");
    router.refresh();
  }

  async function exportAllMoments() {
    if (!training || training.moments.length === 0 || exporting || exportingMomentId) return;

    const localFile = sourceFileRef.current || await getRememberedTrainingVideo(training.id).catch(() => null);
    const remote = !localFile && training.video?.storageStatus === "READY"
      ? await getRemoteVideoUrl(training.id).catch(() => null)
      : null;
    const exportSource: File | string | null = localFile || remote?.url || null;
    if (!exportSource) {
      setNotice("The cloud video is not available. Select the local training video to continue.");
      fileInputRef.current?.click();
      return;
    }

    let directory = null;
    try {
      directory = await pickExportDirectory();
    } catch (error) {
      if (isExportPickerCancellation(error)) return;
      setNotice(error instanceof Error ? error.message : "Could not open the export folder.");
      return;
    }

    setExporting(true);
    setNotice(null);
    setExportStatus("Preparing export…");

    const moments = [...training.moments].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
    const root = `${safeExportName(training.title)}-${moments.length}-clips`;
    const archive = directory ? null : new (await import("jszip")).default();
    const indexRows = [["moment", "start", "end", "exercise", "files"]];
    const exportUrl = typeof exportSource === "string" ? exportSource : URL.createObjectURL(exportSource);
    const ownsExportUrl = typeof exportSource !== "string";
    const session = new SmartVideoExportSession(exportSource);

    try {
      for (const [index, moment] of moments.entries()) {
        const current = index + 1;
        setExportStatus(`Exporting ${current} of ${moments.length}: ${moment.momentType.name}`);
        const result = await session.exportMoment({
          training,
          moment,
          quality: exportQuality,
          includeAudio: soundEnabled,
          sourceUrlFallback: exportUrl,
          onStatus: (message) => setExportStatus(`${current} of ${moments.length}: ${message}`)
        });
        const folders = [moment.exercise ? `Exercise ${moment.exercise.number}` : "Unassigned"];
        const fileName = `${String(current).padStart(3, "0")}-${result.fileName}`;
        const paths = exportLayout === "grouped"
          ? folders.map((folder) => `${safeExportName(moment.momentType.name)}/${safeExportName(folder)}/${fileName}`)
          : [fileName];

        for (const path of paths) {
          if (directory) await writeBlobToDirectory(directory, `${root}/${path}`, result.blob);
          else archive?.file(`${root}/${path}`, result.blob);
        }

        indexRows.push([
          moment.momentType.name,
          formatTime(moment.startTimeSeconds),
          formatTime(moment.endTimeSeconds),
          folders.join(" | "),
          paths.join(" | ")
        ]);
      }

      const csv = new Blob([toCsv(indexRows)], { type: "text/csv;charset=utf-8" });
      if (directory) {
        await writeBlobToDirectory(directory, `${root}/index.csv`, csv);
      } else {
        archive?.file(`${root}/index.csv`, csv);
        setExportStatus("Creating the ZIP file…");
        const blob = await archive!.generateAsync(
          { type: "blob", compression: "STORE", streamFiles: true },
          (metadata) => setExportStatus(`Creating the ZIP file: ${Math.round(metadata.percent)}%`)
        );
        downloadBlob(blob, `${root}.zip`);
      }

      setNotice(`${moments.length} moments exported successfully${directory ? ` to ${root}` : " in a ZIP file"}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not export all moments.");
    } finally {
      session.dispose();
      if (ownsExportUrl) URL.revokeObjectURL(exportUrl);
      setExporting(false);
      setExportStatus("");
    }
  }

  async function exportSingleMoment(moment: MomentRecord) {
    if (!training || exporting || exportingMomentId) return;

    const localParts = await getRememberedTrainingVideoParts(training.id).catch(() => []);
    const localPart = localParts.find((part) => moment.startTimeSeconds >= part.startTimeSeconds - 0.05 && moment.endTimeSeconds <= part.startTimeSeconds + part.durationSeconds + 0.05);
    const exportMoment = localPart ? {
      ...moment,
      startTimeSeconds: Math.max(0, moment.startTimeSeconds - localPart.startTimeSeconds),
      endTimeSeconds: Math.max(0.1, moment.endTimeSeconds - localPart.startTimeSeconds),
    } : moment;
    const localFile = localPart?.file || sourceFileRef.current || await getRememberedTrainingVideo(training.id).catch(() => null);
    const remote = !localFile && training.video?.storageStatus === "READY"
      ? await getRemoteVideoUrl(training.id).catch(() => null)
      : null;
    const exportSource: File | string | null = localFile || remote?.url || null;
    if (!exportSource) {
      setNotice("The video is not available. Select the local training video to export this moment.");
      fileInputRef.current?.click();
      return;
    }

    const exportUrl = typeof exportSource === "string" ? exportSource : URL.createObjectURL(exportSource);
    const ownsExportUrl = typeof exportSource !== "string";
    const session = new SmartVideoExportSession(exportSource);
    setExportingMomentId(moment.id);
    setNotice(`Preparing ${moment.momentType.name} for export…`);

    try {
      const result = await session.exportMoment({
        training,
        moment: exportMoment,
        quality: "high",
        includeAudio: soundEnabled,
        sourceUrlFallback: exportUrl,
        onStatus: (message) => setNotice(message),
      });
      downloadBlob(result.blob, result.fileName);
      setNotice(`${moment.momentType.name} exported successfully.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not export this moment.");
    } finally {
      session.dispose();
      if (ownsExportUrl) URL.revokeObjectURL(exportUrl);
      setExportingMomentId(null);
    }
  }

  if (loading) return <div className="flex min-h-[65vh] items-center justify-center text-slate-400"><Loader2 className="mr-2 animate-spin" />Preparing analysis…</div>;
  if (!training || !settings) return <Panel className="border-red-400/20 p-5 text-red-100">{notice || "Could not open this training."}</Panel>;

  const timelineDuration = duration || training.video?.durationSeconds || Math.max(1, ...training.moments.map((moment) => moment.endTimeSeconds));
  const activeExercise = training.exercises.find((exercise) => exercise.endTimeSeconds === null) ?? null;
  const lastMoment = training.moments.reduce<MomentRecord | null>((latest, moment) => !latest || Date.parse(moment.createdAt) > Date.parse(latest.createdAt) ? moment : latest, null);

  return <div className="flex min-h-0 flex-col gap-2 xl:h-[calc(100dvh-6.5rem)] xl:overflow-hidden">
    <input ref={fileInputRef} type="file" accept="video/*" className="hidden" onChange={(event) => { void loadVideo(event.target.files?.[0]); event.currentTarget.value = ""; }} />

    <Panel className="flex shrink-0 items-stretch overflow-hidden">
      <div className="flex shrink-0 items-center gap-1 border-r border-white/10 px-2">
        <Link href="/" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[10px] font-semibold text-slate-400 hover:bg-white/[.06] hover:text-white"><ArrowLeft size={12} />Trainings</Link>
        <Badge className="max-w-36 truncate border-rose-300/25 bg-rose-300/10 text-[10px] text-rose-100" title={`Analysing ${teamName}`}>Analysing: {teamName}</Badge>
        <button type="button" title="Edit training" aria-label="Edit training" onClick={() => setEditingTraining(true)} className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-white/[.06] hover:text-white"><Settings2 size={13} /></button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-2 py-1.5" aria-label="Main moments in configured order">
        {settings.momentTypes.filter((type) => type.active).map((type) => { const active = activeMoments.some((item) => item.momentTypeId === type.id); return <button key={type.id} type="button" onClick={() => toggleMoment(type)} title={`${type.name}${type.defaultShortcut ? ` · ${type.defaultShortcut.toUpperCase()}` : ""}`} className={`flex h-11 min-w-[6rem] shrink-0 items-center justify-between gap-2 rounded-md border px-2 text-left transition ${active ? "border-rose-200/70 bg-rose-300/10 text-white shadow-[0_0_16px_rgba(34,211,238,.18)]" : "border-white/10 bg-white/[.035] hover:bg-white/[.08]"}`}><span className="min-w-0"><span className="block truncate text-[9px] font-bold" style={{ color: type.color }}>{type.name}</span><span className={`mt-0.5 block text-[8px] ${active ? "text-rose-100" : "text-slate-600"}`}>Previous 20s</span></span><kbd className="rounded border border-white/10 bg-black/25 px-1.5 py-0.5 text-[9px] text-slate-300">{type.defaultShortcut || "—"}</kbd></button>; })}
      </div>
      <div className="flex shrink-0 items-center border-l border-white/10 px-1.5"><Button size="icon" className="mr-1 h-7 w-7" variant="secondary" disabled={uploading} title="Open cloud library" aria-label="Open cloud library" onClick={() => void openCloudLibrary()}><Cloud size={12} /></Button><Button size="icon" className="h-7 w-7" variant={uploading ? "danger" : "secondary"} title={uploading ? `Cancel upload (${Math.round(uploadProgress * 100)}%)` : training.video?.storageStatus === "READY" ? "Replace video" : "Upload video"} aria-label={uploading ? "Cancel video upload" : training.video?.storageStatus === "READY" ? "Replace video" : "Upload video"} onClick={() => uploading ? cancelUpload() : fileInputRef.current?.click()}>{uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}</Button></div>
    </Panel>
    {notice ? <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-leaf-400/25 bg-pitch-950/95 px-4 py-3 text-sm text-emerald-100 shadow-2xl backdrop-blur-xl"><span className="min-w-0 flex-1">{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)} className="shrink-0 text-emerald-200/70 transition hover:text-white"><X size={15} /></button></div> : null}
    {exporting ? <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-leaf-400/25 bg-pitch-950/95 px-4 py-3 text-sm text-emerald-100 shadow-2xl backdrop-blur-xl"><Loader2 size={16} className="shrink-0 animate-spin" /><span className="min-w-0 flex-1">{exportStatus}</span></div> : null}

    <div ref={workspaceRef} data-video-workspace className="grid min-h-0 flex-1 items-stretch gap-2 xl:grid-cols-[16rem_minmax(0,1fr)_16rem]">
      <Panel className="order-2 flex min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="relative aspect-video min-h-72 shrink-0 bg-black xl:aspect-auto xl:min-h-0 xl:flex-1">{sourceUrl ? <video ref={videoRef} src={sourceUrl} crossOrigin="anonymous" className="h-full w-full object-contain" controls={false} playsInline onLoadedMetadata={(event) => { setDuration(event.currentTarget.duration); event.currentTarget.playbackRate = playbackRate; }} onTimeUpdate={(event) => { const video = event.currentTarget; setCurrentTime(video.currentTime); if (previewEnd !== null && video.currentTime >= previewEnd - .04) { video.pause(); video.currentTime = previewEnd; setPreviewEnd(null); } }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} /> : <div className="flex h-full min-h-72 flex-col items-center justify-center p-6 text-center"><FileVideo size={56} className="text-rose-200" /><h2 className="mt-4 text-xl font-semibold text-white">{restoringVideo ? "Loading the training video…" : training.video?.storageStatus === "LOCAL" ? "Upload the existing training video" : "Upload the training video"}</h2><p className="mt-2 max-w-lg text-sm leading-6 text-slate-400">The video will be stored privately in Cloudflare R2 and will be available on every device signed into this account.</p>{training.video ? <div className="mt-4 w-full max-w-lg rounded-md border border-rose-300/25 bg-rose-300/[.07] p-3 text-left"><p className="text-[10px] font-medium uppercase tracking-[.18em] text-rose-200/70">Expected video</p><p className="mt-1 truncate text-sm font-medium text-cyan-50">{training.video.fileName}</p><p className="mt-1 text-xs text-slate-400">{formatBytes(training.video.fileSize)} · {formatTime(training.video.durationSeconds)}</p></div> : null}<div className="mt-5 flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => fileInputRef.current?.click()}><Upload size={16} />Upload new</Button><Button variant="secondary" onClick={() => void openCloudLibrary()}><Cloud size={16} />Cloud library</Button></div></div>}{uploading ? <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10"><div className="h-full bg-rose-300 transition-[width]" style={{ width: `${Math.round(uploadProgress * 100)}%` }} /></div> : null}</div>
        <div className="shrink-0 border-t border-white/10 bg-pitch-950/90 p-2">
          <input aria-label="Video position" type="range" min={0} max={Math.max(duration, .1)} step={.1} value={Math.min(currentTime, duration || 0)} disabled={!sourceUrl || !duration} onChange={(event) => seekTo(Number(event.target.value))} className="h-1.5 w-full cursor-pointer accent-rose-300 disabled:cursor-not-allowed disabled:opacity-40" style={{ background: duration ? `linear-gradient(to right, #67e8f9 ${(currentTime / duration) * 100}%, rgba(255,255,255,.14) ${(currentTime / duration) * 100}%)` : undefined }} />
          <div className="mt-1.5 flex items-center gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto"><div className="flex min-w-max items-center gap-1">
              <Button size="icon" className="h-8 w-8" variant="secondary" disabled={!sourceUrl} title="Back 15 seconds" onClick={() => seekBy(-15)}><ChevronsLeft size={15} /></Button>
              <Button size="icon" className="h-8 w-8" variant="secondary" disabled={!sourceUrl} title="Back 5 seconds (left arrow)" aria-label="Back 5 seconds with the left arrow" onClick={() => seekBy(-5)}><RotateCcw size={15} /></Button>
              <Button size="icon" className="h-8 w-8" variant="primary" disabled={!sourceUrl || saving} onClick={togglePlayback}>{playing ? <Pause size={15} /> : <Play size={15} />}</Button>
              <Button size="icon" className="h-8 w-8" variant="secondary" disabled={!sourceUrl} title="Forward 5 seconds (right arrow)" aria-label="Forward 5 seconds with the right arrow" onClick={() => seekBy(5)}><ChevronsRight size={15} /></Button>
              <Button size="icon" className="h-8 w-8" variant="secondary" disabled={!sourceUrl} title="Forward 15 seconds" onClick={() => seekBy(15)}><ChevronsRight size={15} className="scale-125" /></Button>
              <div className="flex overflow-hidden rounded-md border border-white/10">{[1, 2, 4].map((rate) => <button key={rate} type="button" onClick={() => setRate(rate)} className={`h-8 px-2 text-[10px] font-semibold transition ${playbackRate === rate ? "bg-rose-300 text-slate-950" : "bg-white/[.04] text-slate-300 hover:bg-white/[.1]"}`}>{rate}×</button>)}</div>
              <Button size="icon" variant="danger" className="h-8 w-8" disabled={!lastMoment} title={lastMoment ? `Delete last recorded moment: ${lastMoment.momentType.name} at ${formatTime(lastMoment.startTimeSeconds)}` : "No recorded moment to delete"} aria-label="Delete last recorded moment" onClick={() => void removeLastMoment(lastMoment)}><Trash2 size={14} /></Button>
              {!activeExercise && training.plannedExercises.length ? <Select aria-label="Exercise interval" className="ml-1 h-8 w-40 py-0 text-[10px]" value={selectedPlannedExerciseId} onChange={(event) => setSelectedPlannedExerciseId(event.target.value)}><option value="">Select exercise…</option>{training.plannedExercises.filter((plan) => !training.exercises.some((exercise) => exercise.plannedExerciseId === plan.id || (!exercise.plannedExerciseId && exercise.number === plan.number))).map((plan) => <option key={plan.id} value={plan.id}>Ex. {plan.number} · {plan.name}</option>)}</Select> : null}
              <Button size="sm" variant={activeExercise ? "danger" : "primary"} className="ml-1 h-8 border-l px-2 text-[10px]" disabled={!sourceUrl || (!activeExercise && training.plannedExercises.length > 0 && !selectedPlannedExerciseId)} onClick={() => void toggleExercise()}><Dumbbell size={12} />{activeExercise ? `End exercise ${activeExercise.number}` : "Start selected exercise"}</Button>
              <form className="ml-1 flex items-center gap-1 border-l border-white/10 pl-2" onSubmit={(event) => { event.preventDefault(); goToExactTime(); }}><input aria-label="Exact second" className="h-8 w-20 rounded-md border border-white/10 bg-black/20 px-2 font-mono text-[10px] text-white outline-none placeholder:text-slate-600 focus:border-rose-300/50" type="number" min="0" max={duration || undefined} step="0.1" placeholder="Second" value={seekTime} onChange={(event) => setSeekTime(event.target.value)} disabled={!sourceUrl} /><Button type="submit" size="sm" className="h-8 px-2 text-[10px]" variant="secondary" disabled={!sourceUrl || seekTime === ""}>Go</Button></form>
            </div></div>
            <div className="flex shrink-0 items-center gap-1"><span className="hidden items-center gap-1 font-mono text-xs text-white sm:inline-flex"><Clock3 size={13} className="text-rose-200" />{formatTime(currentTime)} / {formatTime(duration)}</span><VideoAudioToggle compact soundEnabled={soundEnabled} onChange={setSoundEnabled} /><VideoFullscreenButton targetRef={workspaceRef} /><Button size="sm" className="h-8 whitespace-nowrap px-2 text-[10px]" onClick={() => fileInputRef.current?.click()} disabled={uploading}><Upload size={12} />Upload video</Button><Button size="sm" className="h-8 whitespace-nowrap px-2 text-[10px]" onClick={() => void downloadFullVideo()} disabled={!training.video || downloadingVideo}>{downloadingVideo ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}Download full video</Button></div>
          </div>
        </div>
      </Panel>

      <Panel className="order-1 flex min-h-48 flex-col overflow-hidden xl:min-h-0">
        <div className="shrink-0 border-b border-white/10 px-3 py-2"><div className="flex items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Tagged moments</p><p className="text-[10px] text-slate-400">{training.moments.length} in the video</p></div><div className="flex gap-1"><Button size="icon" variant="secondary" className="h-8 w-8" title="Export options" aria-label="Export options" aria-expanded={showExportOptions} onClick={() => setShowExportOptions((value) => !value)}><SlidersHorizontal size={13} /></Button><Button size="sm" variant="secondary" className="h-8 shrink-0 px-2" disabled={training.moments.length === 0 || exporting || Boolean(exportingMomentId)} title={exporting ? exportStatus : "Export all tagged moments"} onClick={() => void exportAllMoments()}>{exporting ? <Loader2 size={14} className="animate-spin" /> : <Archive size={14} />}{exporting ? "Exporting" : "Export all"}</Button></div></div>{showExportOptions ? <div className="mt-2 grid gap-2 rounded-md border border-white/10 bg-black/15 p-2"><label className="grid gap-1"><Label className="text-[9px]">Quality</Label><Select className="h-8 py-0 text-[10px]" value={exportQuality} onChange={(event) => setExportQuality(event.target.value as ExportQuality)}>{exportQualityOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</Select></label><label className="grid gap-1"><Label className="text-[9px]">Organisation</Label><Select className="h-8 py-0 text-[10px]" value={exportLayout} onChange={(event) => setExportLayout(event.target.value as "grouped" | "individual")}><option value="grouped">Grouped by moment/exercise</option><option value="individual">Individual clips in one folder</option></Select></label></div> : null}{exporting && exportStatus ? <p className="mt-2 text-[10px] leading-4 text-rose-100">{exportStatus}</p> : null}</div>
        <div className="min-h-0 flex-1 overflow-y-auto">{training.moments.length === 0 ? <p className="p-3 text-xs leading-5 text-slate-500">Completed moments appear here.</p> : training.moments.map((moment, index) => <div key={moment.id} className={`border-b border-white/[.06] transition hover:bg-white/[.06] ${selectedMomentId === moment.id ? "bg-rose-300/10 text-rose-100" : ""}`}><div className="flex h-8 w-full items-center gap-1 px-2"><button type="button" className="flex min-w-0 flex-1 items-center gap-1.5" onClick={() => reviewMoment(moment)} title={`${moment.momentType.name} · ${formatTime(moment.startTimeSeconds)}–${formatTime(moment.endTimeSeconds)}`}><span className="w-6 shrink-0 text-right font-mono text-[9px] text-slate-500">#{index + 1}</span><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: moment.momentType.color }} /><span className="min-w-0 flex-1 truncate font-mono text-[9px] text-slate-300">{formatTime(moment.startTimeSeconds)}–{formatTime(moment.endTimeSeconds)}</span><Badge className="shrink-0 px-1 py-0 text-[8px]">Ex. {moment.exercise?.number ?? "—"}</Badge></button><button title="Mark as positive" aria-label="Mark as positive" onClick={() => void toggleOutcome(moment, "positive")} className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border transition ${moment.outcome === "positive" ? "border-emerald-300 bg-emerald-400 text-emerald-950" : "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"}`}><Check size={11} /></button><button title="Mark as negative" aria-label="Mark as negative" onClick={() => void toggleOutcome(moment, "negative")} className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border transition ${moment.outcome === "negative" ? "border-red-300 bg-red-400 text-red-950" : "border-red-400/25 bg-red-400/10 text-red-300"}`}><X size={11} /></button><button type="button" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-violet-300/25 bg-violet-300/10 text-violet-100 hover:bg-violet-300/20 disabled:cursor-wait disabled:opacity-50" onClick={() => void exportSingleMoment(moment)} disabled={exporting || Boolean(exportingMomentId)} aria-label={`Export ${moment.momentType.name}`} title="Export this moment as MP4">{exportingMomentId === moment.id ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />}</button><button type="button" title="Edit clip" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-rose-300/25 bg-rose-300/10 text-rose-100 hover:bg-rose-300/20" onClick={() => setEditingMoment(moment)} aria-label="Edit clip"><Pencil size={11} /></button><button type="button" title="Delete clip" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-red-400/30 bg-red-500/10 text-red-100 hover:bg-red-500/25" onClick={() => void removeMoment(moment)} aria-label="Delete clip"><Trash2 size={11} /></button></div>{moment.notes ? <p className="mx-2 mb-1 break-words rounded-sm border border-amber-300/20 bg-amber-300/10 px-1.5 py-0.5 text-[10px] leading-4 text-amber-200">{moment.notes}</p> : null}</div>)}</div>
      </Panel>

      <Panel className="order-3 flex min-h-48 flex-col overflow-hidden xl:min-h-0">
        <div className="shrink-0 border-b border-white/10 px-3 py-2"><div className="flex items-center justify-between"><div><p className="text-xs uppercase tracking-[0.2em] text-slate-500">Players</p><p className="mt-1 text-[10px] text-slate-400">Click to save the previous 15 seconds</p></div><Badge><UserRound size={11} className="mr-1" />{training.participants.length}</Badge></div></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">{training.participants.map(({ player }) => { const count = training.playerActions.filter((action) => action.playerId === player.id).length; return <button key={player.id} type="button" disabled={!sourceUrl || currentTime <= 0} onClick={() => void markPlayerAction(player.id)} className="mb-1 flex h-9 w-full items-center gap-2 rounded-md border border-white/10 bg-white/[.035] px-2 text-left transition hover:border-rose-300/30 hover:bg-rose-300/10 disabled:opacity-40"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-black/25 font-mono text-[9px] text-rose-100">{player.shirtNumber ?? "—"}</span><span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-100">{player.name}</span><span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white/[.07] px-1 text-[9px] text-slate-400">{count}</span></button>; })}</div>
        <div className="shrink-0 border-t border-white/10 px-3 py-2 text-[9px] text-slate-500">{training.playerActionCount} individual actions saved</div>
      </Panel>

    </div>

    <Timeline momentTypes={settings.momentTypes} moments={training.moments} duration={timelineDuration} selectedMomentId={selectedMomentId} onSelect={reviewMoment} />

    {editingMoment ? <MomentEditDialog moment={editingMoment} momentTypes={settings.momentTypes} duration={duration || training.video?.durationSeconds || 0} onSave={(input) => updateMoment(editingMoment, input)} onClose={() => setEditingMoment(null)} /> : null}
    {editingTraining ? <TrainingEditDialog training={training} onSave={saveTraining} onDelete={removeCurrentTraining} onClose={() => setEditingTraining(false)} /> : null}
    {showCloudLibrary ? <CloudVideoLibrary assets={cloudAssets} loading={loadingCloudLibrary} error={cloudLibraryError} attachingAssetId={attachingAssetId} onRetry={() => void openCloudLibrary()} onClose={() => !attachingAssetId && setShowCloudLibrary(false)} onSelect={(asset) => void attachSelectedCloudVideo(asset)} /> : null}
  </div>;
}

function Timeline({ momentTypes, moments, duration, selectedMomentId, onSelect }: { momentTypes: MomentTypeRecord[]; moments: MomentRecord[]; duration: number; selectedMomentId: string | null; onSelect: (moment: MomentRecord) => void }) {
  const visibleTypes = useMemo(() => momentTypes.filter((type) => type.active || moments.some((moment) => moment.momentTypeId === type.id)), [momentTypes, moments]);
  return <Panel className="flex shrink-0 flex-col overflow-hidden xl:h-24"><div className="flex shrink-0 items-center justify-between border-b border-white/10 px-2 py-1"><span className="text-[9px] font-semibold uppercase tracking-[.18em] text-slate-500">Timeline</span><span className="text-[9px] text-slate-500">Moments in the video</span></div><div className="min-h-0 flex-1 overflow-auto bg-black/20"><div className="min-w-[720px] overflow-hidden">{visibleTypes.map((type) => <div key={type.id} className="grid min-h-6 grid-cols-[8rem_minmax(0,1fr)] border-b border-white/[.07] last:border-b-0"><div className="flex items-center gap-2 border-r border-white/[.07] px-2 py-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: type.color }} /><span className="truncate text-[9px] text-slate-300">{type.name}</span></div><div className="relative min-h-6"><div className="absolute inset-x-0 top-1/2 h-px bg-white/10" />{moments.filter((moment) => moment.momentTypeId === type.id).map((moment) => { const left = Math.max(0, Math.min(100, (moment.startTimeSeconds / duration) * 100)); const width = Math.max(.6, Math.min(100 - left, ((moment.endTimeSeconds - moment.startTimeSeconds) / duration) * 100)); return <button key={moment.id} type="button" title={`${type.name}: ${formatTime(moment.startTimeSeconds)} – ${formatTime(moment.endTimeSeconds)}`} onClick={() => onSelect(moment)} className={`absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full border border-white/20 transition hover:h-4 ${selectedMomentId === moment.id ? "h-4 ring-1 ring-white/50" : ""}`} style={{ left: `${left}%`, width: `${width}%`, backgroundColor: type.color }} />; })}</div></div>)}</div></div></Panel>;
}

function safeExportName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-").replace(/\s+/g, " ").trim() || "Unnamed";
}

function toCsv(rows: string[][]) {
  return `\uFEFF${rows.map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(",")).join("\r\n")}`;
}
