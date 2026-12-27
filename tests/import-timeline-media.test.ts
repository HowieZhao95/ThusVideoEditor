import { UnsupportedInputFormatError } from "mediabunny";
import { expect, it } from "vitest";
import { readTimelineMedia } from "../src/lib/import-timeline-media";

it("reports a damaged file once per import or retry without a second unhandled rejection", async () => {
  const broken = new File(["broken video"], "broken.mp4", { type: "video/mp4" });
  const { signal } = new AbortController();
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(readTimelineMedia(broken, signal)).rejects.toBeInstanceOf(UnsupportedInputFormatError);
  }
  // Allow Vitest to catch any unhandled rejection from asynchronous disposal.
  await new Promise((resolve) => setTimeout(resolve, 0));
});
