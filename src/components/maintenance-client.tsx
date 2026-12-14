"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Download, Loader2, Pencil, Plus, Trash2 } from "lucide-react";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { Button, Input, Label, Panel } from "@/components/ui";
import type { MaintenanceRecord } from "@/lib/domain";
import { apiFetch } from "@/lib/http";

type Resource = "seasons" | "players";
const tabs: Array<{ key: Resource; label: string; singular: string }> = [
  { key: "seasons", label: "Seasons", singular: "season" },
  { key: "players", label: "Players", singular: "player" },
];
const emptyForm = { name: "", startDate: "", endDate: "", shirtNumber: "", position: "", photoDataUrl: "", active: true };

export function MaintenanceClient() {
  const [resource, setResource] = useState<Resource>("seasons");
  const [showInactive, setShowInactive] = useState(false);
  const [items, setItems] = useState<MaintenanceRecord[]>([]);
  const [editing, setEditing] = useState<MaintenanceRecord | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string; kind: "player" | "season" | "team"; operationId: string } | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncTeam, setSyncTeam] = useState("");
  const [syncTeams, setSyncTeams] = useState<string[]>([]);
  const [syncCandidates, setSyncCandidates] = useState<Array<{ remote: { id: string; name: string; number: string; position: string; photo: string; active: boolean }; local: { id: string; name: string; number: string; position: string; photo: string; active: boolean } }>>([]);
  const [syncLinked, setSyncLinked] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const current = tabs.find((tab) => tab.key === resource)!;

  const load = useCallback(async () => { setItems(await apiFetch<MaintenanceRecord[]>(`/api/maintenance/${resource}`)); }, [resource]);
  useEffect(() => { setEditing(null); setForm(emptyForm); setError(""); setLoading(true); load().catch((caught: Error) => setError(caught.message)).finally(() => setLoading(false)); }, [load]);

  async function openSync() {
    setSyncOpen(true); setSyncMessage(""); setSyncBusy(true);
    try { const result = await apiFetch<{ team: string | null; teams: string[]; candidates: typeof syncCandidates }>("/api/training-sync"); setSyncCandidates(result.candidates); setSyncTeams(result.teams); setSyncTeam(result.team || ""); setSyncLinked(Boolean(result.team)); }
    catch (caught) { setSyncMessage(caught instanceof Error ? caught.message : "Could not load Training Exercises."); }
    finally { setSyncBusy(false); }
  }
  async function sync() {
    setSyncBusy(true); setSyncMessage("");
    try { await apiFetch("/api/training-sync", { method: "POST", body: JSON.stringify({ team: syncTeam }) }); setSyncLinked(true); setSyncMessage("Synchronized successfully."); await load(); }
    catch (caught) { setSyncMessage(caught instanceof Error ? caught.message : "Could not synchronize."); try { const result = await apiFetch<{ team: string | null; teams: string[]; candidates: typeof syncCandidates }>("/api/training-sync"); setSyncLinked(Boolean(result.team)); setSyncCandidates(result.candidates); } catch { /* Keep the original error visible. */ } }
    finally { setSyncBusy(false); }
  }
  async function matchPlayer(candidate: (typeof syncCandidates)[number]) {
    if (!window.confirm(`Are these the same player?\nTraining Exercises: ${candidate.remote.name} ${candidate.remote.number} ${candidate.remote.position}\nLive Training: ${candidate.local.name} ${candidate.local.number} ${candidate.local.position}`)) return;
    const useExercises = window.confirm("Use the details from Training Exercises?\n\nOK: Training Exercises.\nCancel: choose another option.");
    if (!useExercises && !window.confirm("Use the Live Training details? Cancel stops without linking.")) return;
    setSyncBusy(true); setSyncMessage("");
    try { await apiFetch("/api/training-sync/match", { method: "POST", body: JSON.stringify({ localId: candidate.local.id, remoteId: candidate.remote.id, choice: useExercises ? "exercises" : "live" }) }); await sync(); const result = await apiFetch<{ candidates: typeof syncCandidates }>("/api/training-sync"); setSyncCandidates(result.candidates); }
    catch (caught) { setSyncMessage(caught instanceof Error ? caught.message : "Could not link players."); }
    finally { setSyncBusy(false); }
  }

  useEffect(() => {
    let cancelled = false;
    void apiFetch<{ team: string | null; teams: string[] }>("/api/training-sync").then(async (result) => {
      if (cancelled || !result.team) return;
      setSyncTeam(result.team); setSyncTeams(result.teams); setSyncLinked(true);
      await apiFetch("/api/training-sync", { method: "POST", body: JSON.stringify({ team: result.team }) });
      if (!cancelled) await load();
    }).catch((caught: Error) => { if (!cancelled) setSyncMessage(caught.message); });
    return () => { cancelled = true; };
  }, [load]);

  async function loadPhoto(file: File) {
    try {
      if (!file.type.startsWith("image/") || file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
      const bitmap = await createImageBitmap(file);
      try { const canvas = document.createElement("canvas"); const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height)); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale)); const context = canvas.getContext("2d"); if (!context) throw new Error("Could not process photo."); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); setForm((value) => ({ ...value, photoDataUrl: canvas.toDataURL("image/jpeg", .78) })); } finally { bitmap.close(); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not process photo."); }
  }

  function edit(item: MaintenanceRecord) {
    setEditing(item);
    setForm({ name: item.name, startDate: item.startDate?.slice(0, 10) || "", endDate: item.endDate?.slice(0, 10) || "", shirtNumber: item.shirtNumber === null || item.shirtNumber === undefined ? "" : String(item.shirtNumber), position: item.position || "", photoDataUrl: item.photoDataUrl || "", active: item.active !== false });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try { await apiFetch(`/api/maintenance/${resource}${editing ? `/${editing.id}` : ""}`, { method: editing ? "PATCH" : "POST", body: JSON.stringify(form) }); setEditing(null); setForm(emptyForm); await load();
      if (syncLinked) { try { await apiFetch("/api/training-sync", { method: "POST", body: JSON.stringify({ team: syncTeam }) }); setSyncMessage("Synchronized successfully."); } catch (caught) { setSyncOpen(true); setSyncMessage(`Saved locally. ${caught instanceof Error ? caught.message : "Could not synchronize."}`); } }
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save the record."); }
    finally { setSaving(false); }
  }

  async function remove(item: NonNullable<typeof deleting>, deleteAssociated: boolean) {
    await apiFetch("/api/training-sync/delete", { method: "POST", body: JSON.stringify({ kind: item.kind, id: item.id, operationId: item.operationId, deleteAssociated }) });
    await load(); if (item.kind === "team") { setSyncLinked(false); setSyncTeam(""); setSyncOpen(false); } setDeleting(null);
  }

  return <div className="mx-auto max-w-6xl space-y-5">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-bold uppercase tracking-[.22em] text-leaf-400">Configuration</p><h1 className="mt-2 text-3xl font-bold text-white">Maintenance</h1><p className="mt-2 text-sm text-slate-400">Manage seasons and the training squad.</p></div><a href="/api/backup" download><Button><Download size={15} />Download data backup</Button></a></div>
    <div className="flex gap-2"><Button type="button" onClick={() => void openSync()}>Training Exercises sync</Button>{tabs.map((tab) => <Button key={tab.key} variant={resource === tab.key ? "primary" : "secondary"} onClick={() => setResource(tab.key)}>{tab.label}</Button>)}</div>
    {resource === "players" && <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />Show inactive players</label>}
    {!syncOpen && syncMessage && <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-100">{syncMessage}</div>}
    {syncOpen && <Panel className="p-5"><div className="flex justify-between gap-3"><div><h2 className="font-bold text-white">Training Exercises</h2><p className="mt-1 text-sm text-slate-400">Link this workspace to its team, then synchronize players and seasons.</p></div><Button type="button" onClick={() => setSyncOpen(false)}>Close</Button></div>{syncMessage && <p role="status" className="mt-3 text-sm text-amber-200">{syncMessage}</p>}{syncCandidates.map((candidate) => <div key={`${candidate.local.id}-${candidate.remote.id}`} className="mt-3 grid gap-2 rounded border border-white/10 p-3 text-sm text-white"><div className="grid grid-cols-2 gap-3">{([ ["Training Exercises", candidate.remote], ["Live Training", candidate.local] ] as const).map(([label, player]) => <div key={label} className="flex items-center gap-2">{player.photo && <Image unoptimized src={player.photo} alt="" width={42} height={42} className="h-10 w-10 rounded-full object-cover" />}<span><b>{label}</b><br />{player.name} {player.number} {player.position}<br />{player.active ? "Active" : "Inactive"}</span></div>)}</div><Button type="button" disabled={syncBusy} onClick={() => void matchPlayer(candidate)}>Compare and choose</Button></div>)}<div className="mt-4 flex gap-2"><select className="min-w-0 flex-1 rounded border border-white/10 bg-slate-900 p-2 text-sm text-white" value={syncTeam} disabled={syncBusy || syncLinked} onChange={(event) => setSyncTeam(event.target.value)}><option value="">Select team</option>{syncTeams.map((team) => <option value={team} key={team}>{team}</option>)}</select><Button type="button" variant="primary" disabled={syncBusy || !syncTeam} onClick={() => void sync()}>{syncBusy ? "Synchronizing..." : syncLinked ? "Synchronize" : "Link and synchronize"}</Button>{syncLinked && <Button type="button" variant="danger" disabled={syncBusy} onClick={() => setDeleting({ id: syncTeam, name: syncTeam, kind: "team", operationId: crypto.randomUUID() })}>Delete team</Button>}</div></Panel>}
    {deleting && <ConfirmDeleteDialog title={`Delete ${deleting.name}?`} message="Remove this item from Live Training and Training Exercises? If the option below is not selected, the existing history is retained. The account itself is never deleted." associatedLabel={deleting.kind === "player" ? "Also delete this player's recorded actions, participations and exercise references" : "Also delete associated training records and saved projects, including their recorded actions (cloud video files are retained)"} onCancel={() => setDeleting(null)} onConfirm={(deleteAssociated) => remove(deleting, deleteAssociated)} />}
    {error ? <div className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">{error}</div> : null}
    {loading ? <div className="flex min-h-72 items-center justify-center text-slate-400"><Loader2 className="mr-2 animate-spin" />Loading maintenance data…</div> : <div className="grid gap-5 lg:grid-cols-[25rem_minmax(0,1fr)]">
      <Panel className="p-5"><h2 className="mb-4 font-bold text-white">{editing ? "Edit" : "Add"} {current.singular}</h2><form className="grid gap-4" onSubmit={submit}>
        <label className="grid gap-2"><Label>Name</Label><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
        {resource === "seasons" ? <><label className="grid gap-2"><Label>Start date</Label><Input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label><label className="grid gap-2"><Label>End date</Label><Input type="date" value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} /></label></> : <><label className="grid gap-2"><Label>Shirt number</Label><Input type="number" min="0" max="999" step="1" value={form.shirtNumber} onChange={(event) => setForm({ ...form, shirtNumber: event.target.value })} /></label><label className="grid gap-2"><Label>Position</Label><Input value={form.position} onChange={(event) => setForm({ ...form, position: event.target.value })} /></label><label className="grid gap-2"><Label>Photo</Label><Input type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadPhoto(file); }} /></label>{form.photoDataUrl && <div className="flex items-center gap-2"><Image unoptimized src={form.photoDataUrl} alt="Player photo" width={48} height={48} className="h-12 w-12 rounded-full object-cover" /><Button type="button" onClick={() => setForm({ ...form, photoDataUrl: "" })}>Remove photo</Button></div>}<label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} className="h-4 w-4 accent-rose-300" />Available for new trainings</label></>}
        <div className="flex gap-2"><Button variant="primary" disabled={saving}><Plus size={16} />{saving ? "Saving…" : editing ? "Save" : "Add"}</Button>{editing ? <Button type="button" onClick={() => { setEditing(null); setForm(emptyForm); }}>Cancel</Button> : null}</div>
      </form></Panel>
      <Panel className="divide-y divide-white/10 overflow-hidden">{items.filter((item) => resource !== "players" || showInactive || item.active !== false).length === 0 ? <p className="p-6 text-sm text-slate-400">There are no records yet.</p> : items.filter((item) => resource !== "players" || showInactive || item.active !== false).map((item) => <div key={item.id} className="flex items-center justify-between gap-4 p-4"><div className="min-w-0"><p className="truncate font-semibold text-white">{resource === "players" && item.shirtNumber !== null && item.shirtNumber !== undefined ? `${item.shirtNumber} · ` : ""}{item.name}</p><p className="mt-1 text-xs text-slate-500">{resource === "seasons" ? `${item.startDate?.slice(0, 10) || "—"} — ${item.endDate?.slice(0, 10) || "—"}` : `${item.position || "Position not set"} · ${item.active === false ? "Inactive" : "Active"}`}</p></div><div className="flex gap-1"><Button size="icon" onClick={() => edit(item)} aria-label="Edit"><Pencil size={15} /></Button><Button size="icon" variant="danger" onClick={() => setDeleting({ id: item.id, name: item.name, kind: resource === "players" ? "player" : "season", operationId: crypto.randomUUID() })} aria-label="Delete"><Trash2 size={15} /></Button></div></div>)}</Panel>
    </div>}
  </div>;
}
