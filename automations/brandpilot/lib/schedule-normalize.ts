import type { Schedule } from "./types";

/** Shared shape validation for schedule create + update. Returns an error or null. */
export function validate(body: Partial<Schedule>): string | null {
  if (!body.keywords?.length || !body.keywords.some((k) => k.trim()))
    return "At least one keyword is required.";
  if (!body.brandProfileId) return "A brand profile is required.";
  if (!body.wordpressSiteId && !body.headlessSiteId)
    return "A publish site is required.";
  if (body.frequency === "weekly" && !body.daysOfWeek?.length)
    return "Weekly schedules need at least one day.";
  return null;
}

/** Coerces a (partial) client payload into a full, safe Schedule. */
export function normalize(
  body: Partial<Schedule>,
  fixed: Pick<Schedule, "id" | "ownerId" | "nextKeywordIndex" | "createdAt" | "updatedAt">,
): Schedule {
  return {
    ...fixed,
    name: (body.name || "Untitled schedule").slice(0, 120),
    enabled: body.enabled ?? true,
    keywords: (body.keywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 200),
    brandProfileId: body.brandProfileId!,
    // A headless target clears the WordPress site so publishing routes headless.
    wordpressSiteId: body.headlessSiteId ? "" : (body.wordpressSiteId ?? ""),
    headlessSiteId: body.headlessSiteId || undefined,
    knowledgeProduct: body.knowledgeProduct?.trim() || undefined,
    contentLanguage: body.contentLanguage ?? "English",
    geoLocation: body.geoLocation?.trim() || undefined,
    ahrefsCountry: (body.ahrefsCountry || "bd").toLowerCase().slice(0, 2),
    wordCount: body.wordCount && body.wordCount > 0 ? body.wordCount : undefined,
    generateImages: body.generateImages ?? true,
    autoReverseLink: body.autoReverseLink ?? true,
    categoryId:
      typeof body.categoryId === "number" && body.categoryId > 0 ? body.categoryId : undefined,
    categoryAuto: body.categoryAuto ?? false,
    frequency: body.frequency ?? "daily",
    timeOfDay: /^\d{1,2}:\d{2}$/.test(body.timeOfDay || "") ? body.timeOfDay : "09:00",
    daysOfWeek: body.daysOfWeek?.filter((d) => d >= 0 && d <= 6),
    intervalMinutes:
      body.intervalMinutes && body.intervalMinutes >= 15 ? body.intervalMinutes : undefined,
    timezone: body.timezone || "Asia/Dhaka",
    nextKeywordIndex: fixed.nextKeywordIndex,
    lastRunAt: body.lastRunAt,
    lastRunId: body.lastRunId,
    lastError: body.lastError,
    nextRunAt: body.nextRunAt,
  };
}
