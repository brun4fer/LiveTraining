export async function uploadCloudRecordingSegment<Prepared, Saved>(
  blob: Blob,
  durationSeconds: number,
  transport: {
    prepare(): Promise<Prepared>;
    upload(prepared: Prepared, blob: Blob): Promise<void>;
    complete(prepared: Prepared, blob: Blob, durationSeconds: number): Promise<Saved>;
  },
) {
  if (!blob.size || !Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("The recording segment is empty or invalid.");
  const prepared = await transport.prepare();
  await transport.upload(prepared, blob);
  return transport.complete(prepared, blob, durationSeconds);
}
