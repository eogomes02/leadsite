import { beforeEach, expect, it, vi } from "vitest";
import type { LookupAddress } from "node:dns";
const { dns, send } = vi.hoisted(() => ({ dns: vi.fn<() => Promise<LookupAddress[]>>(), send: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: dns }));
vi.mock("undici", async (original) => ({ ...await original<typeof import("undici")>(), fetch: send }));
import { openRemote } from "../../lib/osm-local/remote";
const url = "https://download.geofabrik.de/south-america/brazil/sudeste-261031.osm.pbf";
beforeEach(() => { dns.mockReset(); send.mockReset(); });
it("refuses private DNS answers, including a mix of public and private addresses", async () => {
  dns.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]);
  await expect(openRemote(url, "GET", {}, new AbortController().signal)).rejects.toThrow(/não público/); expect(send).not.toHaveBeenCalled();
});
it("pins the public lookup while preserving the HTTPS URL and rejects off-host redirects", async () => {
  dns.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]); send.mockResolvedValue(new Response(null, { status: 301, headers: { location: "https://127.0.0.1/secret" } }));
  await expect(openRemote(url, "GET", {}, new AbortController().signal)).rejects.toThrow(/não permitida/);
  expect(String(send.mock.calls[0]![0])).toBe(url); expect(send.mock.calls[0]![1]).toMatchObject({ redirect: "manual", dispatcher: expect.anything() });
});
it("cancels even a pending DNS lookup and never opens a connection after abort", async () => {
  dns.mockImplementation(() => new Promise(() => undefined)); const controller = new AbortController();
  const pending = openRemote(url, "GET", {}, controller.signal); controller.abort(new Error("cancelado"));
  await expect(pending).rejects.toThrow("cancelado"); expect(send).not.toHaveBeenCalled();
});

