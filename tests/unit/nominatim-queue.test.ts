import { afterEach, describe, expect, it, vi } from "vitest";
import { enqueueNominatim } from "../../lib/providers/osm/nominatim-queue";

afterEach(() => vi.useRealTimers());

describe("Nominatim global request queue", () => {
  it("serializes starts at least one second apart", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const started: number[] = [];
    const first = enqueueNominatim(async () => { started.push(Date.now()); return "first"; });
    const second = enqueueNominatim(async () => { started.push(Date.now()); return "second"; });

    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([1_000]);
    await vi.advanceTimersByTimeAsync(999);
    expect(started).toEqual([1_000]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(Promise.all([first, second])).resolves.toEqual(["first", "second"]);
    expect(started).toEqual([1_000, 2_000]);
  });
});

