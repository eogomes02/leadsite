import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "./index";
import { settings } from "./schema";

export const appSettingsSchema = z.object({
  agencyName: z.string().trim().max(100),
  agencyWhatsapp: z.string().trim().max(30),
  agencyEmail: z.union([z.email(), z.literal("")]),
  agencyCity: z.string().trim().max(100),
  nominatimContact: z.union([z.email(), z.literal("")]),
  followupsEnabled: z.boolean(),
  followupD2Days: z.number().int().min(1).max(30),
  followupD5Days: z.number().int().min(2).max(60),
  monthlyGoalCents: z.number().int().min(0).max(100_000_000),
  theme: z.enum(["auto", "light", "dark"]),
  onboardingComplete: z.boolean(),
}).strict().refine((value) => value.followupD5Days > value.followupD2Days, {
  path: ["followupD5Days"], message: "O segundo follow-up precisa ocorrer depois do primeiro.",
});

export type AppSettings = z.infer<typeof appSettingsSchema>;

export const defaultSettings: AppSettings = {
  agencyName: "",
  agencyWhatsapp: "",
  agencyEmail: "",
  agencyCity: "",
  nominatimContact: "",
  followupsEnabled: true,
  followupD2Days: 2,
  followupD5Days: 5,
  monthlyGoalCents: 0,
  theme: "auto",
  onboardingComplete: false,
};

export async function getAppSettings(database?: Pick<AppDatabase, "orm">): Promise<{ settings: AppSettings; pinEnabled: boolean; demoMode: boolean }> {
  const { orm } = database ?? await getDatabase();
  const rows = await orm.select().from(settings);
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  const stored = { ...defaultSettings } as Record<keyof AppSettings, unknown>;
  for (const key of Object.keys(defaultSettings) as (keyof AppSettings)[]) {
    const value = values.get(key);
    if (value !== undefined) {
      try { stored[key] = JSON.parse(value) as unknown; } catch { stored[key] = undefined; }
    }
  }
  const parsed = appSettingsSchema.safeParse(stored);
  return { settings: parsed.success ? parsed.data : defaultSettings, pinEnabled: values.has("pin_hash"), demoMode: values.get("demo_fixture_v1") === "true" };
}

export async function saveAppSettings(value: AppSettings, database?: Pick<AppDatabase, "orm">): Promise<AppSettings> {
  const validated = appSettingsSchema.parse(value);
  const { orm } = database ?? await getDatabase();
  const timestamp = Date.now();
  await orm.transaction((transaction) => {
    for (const [key, storedValue] of Object.entries(validated)) {
      transaction.insert(settings).values({ key, value: JSON.stringify(storedValue), updatedAt: timestamp })
        .onConflictDoUpdate({ target: settings.key, set: { value: JSON.stringify(storedValue), updatedAt: timestamp } }).run();
    }
  });
  return validated;
}

export async function savePinHash(hash: string) {
  const { native } = await getDatabase();
  return native.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('pin_hash', ?, ?) ON CONFLICT(key) DO NOTHING").run(JSON.stringify(hash), Date.now()).changes === 1;
}

export async function getPinHash(): Promise<string | null> {
  const { orm } = await getDatabase();
  const [row] = await orm.select({ value: settings.value }).from(settings).where(eq(settings.key, "pin_hash")).limit(1);
  if (!row) return null;
  return z.string().min(1).parse(JSON.parse(row.value));
}

export async function deletePinHash() {
  const { orm } = await getDatabase();
  await orm.delete(settings).where(eq(settings.key, "pin_hash"));
}

