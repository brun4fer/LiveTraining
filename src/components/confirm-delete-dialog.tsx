"use client";
import { useEffect, useState } from "react";
import { Button, Panel } from "@/components/ui";

type Props = { title: string; message: string; onCancel: () => void; associatedLabel: string; onConfirm: (deleteAssociated: boolean) => Promise<void> };

export function ConfirmDeleteDialog({ title, message, associatedLabel, onCancel, onConfirm }: Props) {
  const [busy, setBusy] = useState(false);
  const [deleteAssociated, setDeleteAssociated] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onCancel(); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [busy, onCancel]);
  const confirm = async () => { setBusy(true); setLocked(true); setError(""); try { await onConfirm(deleteAssociated); } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not delete. Please try again."); setBusy(false); } };
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4" role="alertdialog" aria-modal="true" aria-labelledby="delete-dialog-title"><Panel className="w-full max-w-md space-y-4 p-6"><h2 id="delete-dialog-title" className="text-lg font-bold text-white">{title}</h2><p className="text-sm text-slate-300">{message}</p><label className="flex items-start gap-2 text-sm text-slate-200"><input type="checkbox" checked={deleteAssociated} disabled={busy || locked} onChange={(event) => setDeleteAssociated(event.target.checked)} />{associatedLabel}</label>{error && <p role="alert" className="text-sm text-red-300">{error}</p>}<div className="flex justify-end gap-2"><Button type="button" autoFocus disabled={busy} onClick={onCancel}>Cancel</Button><Button type="button" variant="danger" disabled={busy} onClick={() => void confirm()}>{busy ? "Deleting..." : "Delete"}</Button></div></Panel></div>;
}
