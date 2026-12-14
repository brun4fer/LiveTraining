import assert from "node:assert/strict";
import test from "node:test";
import { uploadCloudRecordingSegment } from "./cloud-recording-upload";

test("only marks a cloud segment complete after its bytes are uploaded", async () => {
  const steps: string[] = [];
  const result = await uploadCloudRecordingSegment(new Blob(["video"]), 10, {
    prepare: async () => { steps.push("prepare"); return { id: "one" }; },
    upload: async () => { steps.push("upload"); },
    complete: async (prepared) => { steps.push("complete"); return prepared.id; },
  });
  assert.equal(result, "one");
  assert.deepEqual(steps, ["prepare", "upload", "complete"]);
});

test("a failed upload is not marked complete and can be retried", async () => {
  let attempts = 0;
  let completed = 0;
  const blob = new Blob(["video"]);
  const transport = {
    prepare: async () => "segment",
    upload: async () => { if (++attempts === 1) throw new Error("offline"); },
    complete: async () => { completed++; return "saved"; },
  };
  await assert.rejects(() => uploadCloudRecordingSegment(blob, 10, transport), /offline/);
  assert.equal(completed, 0);
  assert.equal(await uploadCloudRecordingSegment(blob, 10, transport), "saved");
  assert.equal(completed, 1);
});
