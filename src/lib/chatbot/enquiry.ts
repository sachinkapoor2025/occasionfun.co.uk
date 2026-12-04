import { serviceGroups, services, type Service } from "@/content/services";

export const MAX_SELECTED_SERVICES = 8;
export const MAX_REQUIREMENT_LENGTH = 2_000;
export const MAX_FOLLOW_UPS = 6;
export const MAX_FOLLOW_UP_LENGTH = 1_000;

export type SelectedService = {
  slug: string;
  title: string;
};

export type FollowUpAnswer = {
  serviceSlug: string | null;
  question: string;
  answer: string;
};

export type StructuredEnquiry = {
  selectedServices: SelectedService[];
  customRequirement: string | null;
  requirementDescription: string;
  followUps: FollowUpAnswer[];
  enquiryStatus: "submitted";
  submittedAt: string;
};

export type EnquiryDraftInput = {
  selectedServices: string[];
  requirementDescription: string;
  customRequirement: string;
  followUps: Array<{ serviceSlug: string | null; question: string; answer: string }>;
};

export type EnquiryInterpretation = {
  outcome: "matched" | "ambiguous" | "custom";
  services: SelectedService[];
  customRequirement: string | null;
  followUpQuestion: string | null;
  clarificationNeeded: boolean;
};

const KEYWORDS: Array<{ slug: string; pattern: RegExp }> = [
  { slug: "software-development", pattern: /\b(app|application|software|api|platform)\b/i },
  { slug: "wordpress-web", pattern: /\b(wordpress|website|web site|corporate site)\b/i },
  { slug: "cloud-aws-devops", pattern: /\b(cloud|aws|devops|migration)\b/i },
  { slug: "ai-solutions", pattern: /\b(artificial intelligence|\bai\b|machine learning|automation)\b/i },
  { slug: "qa-test-automation", pattern: /\b(qa|test automation|testing)\b/i },
  { slug: "data-engineering", pattern: /\b(data pipeline|data engineering|analytics|reporting)\b/i },
  { slug: "cybersecurity", pattern: /\b(cyber|security review|secure)\b/i },
  { slug: "managed-services", pattern: /\b(managed service|it support|service desk)\b/i },
];

const BLOCKED_MODEL_CLAIM = /price|pricing|£|\$|guarantee|certif|iso\b|eligible|availability/i;

export function categoryForSlug(slug: string): string | null {
  return serviceGroups.find((group) => group.slugs.includes(slug))?.title ?? null;
}

export function serviceBySlug(slug: string): Service | undefined {
  return services.find((service) => service.slug === slug);
}

export function catalogueService(slug: string): SelectedService | null {
  const service = serviceBySlug(slug);
  return service ? { slug: service.slug, title: service.title } : null;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function named(service: Service, text: string): boolean {
  const hay = normalise(text);
  return [service.title, service.shortTitle, service.slug.replaceAll("-", " ")].some((label) => normalise(label) === hay);
}

function coverMatch(service: Service, text: string): boolean {
  const hay = normalise(text);
  return service.covers.some((cover) => {
    const phrase = normalise(cover);
    return phrase.length > 12 && hay.includes(phrase);
  });
}

/** Catalogue lookup only. A single clear match is returned; several matches stay unresolved. */
export function matchCatalogue(description: string): EnquiryInterpretation {
  const text = description.trim();
  const namedMatches = services.filter((service) => named(service, text)).map((service) => catalogueService(service.slug)!);
  if (namedMatches.length === 1) return decided("matched", namedMatches, false, null);
  if (namedMatches.length > 1) return decided("ambiguous", namedMatches, true, "Which of these services should be included?");
  const keywordMatches = uniqueServices(KEYWORDS.filter((item) => item.pattern.test(text)).map((item) => item.slug));
  if (keywordMatches.length === 1) return decided("matched", keywordMatches, false, null);
  if (keywordMatches.length > 1) return decided("ambiguous", keywordMatches, true, "Which of these services should be included?");
  const covers = uniqueServices(services.filter((service) => coverMatch(service, text)).map((service) => service.slug));
  if (covers.length === 1) return decided("matched", covers, false, null);
  if (covers.length > 1) return decided("ambiguous", covers, true, "Which of these services should be included?");
  return {
    outcome: "custom",
    services: [],
    customRequirement: text || null,
    followUpQuestion: text ? "Anything else we should know about this requirement?" : null,
    clarificationNeeded: false,
  };
}

function uniqueServices(slugs: string[]): SelectedService[] {
  const seen = new Set<string>();
  const selected: SelectedService[] = [];
  for (const slug of slugs) {
    if (seen.has(slug)) continue;
    const service = catalogueService(slug);
    if (!service) continue;
    seen.add(slug);
    selected.push(service);
  }
  return selected;
}

function decided(
  outcome: "matched" | "ambiguous",
  selected: SelectedService[],
  clarificationNeeded: boolean,
  question: string | null,
): EnquiryInterpretation {
  const followUp = question ?? (selected[0] ? followUpQuestion(selected[0].slug) : null);
  return {
    outcome,
    services: selected,
    customRequirement: null,
    followUpQuestion: followUp,
    clarificationNeeded,
  };
}

export function followUpQuestion(slug: string): string | null {
  const service = serviceBySlug(slug);
  if (!service) return null;
  const challenge = service.challenges[0]?.trim();
  return challenge ? `${service.shortTitle}: ${challenge}` : `${service.shortTitle}: ${service.engagement}`;
}

export function followUpQuestions(slugs: readonly string[], custom: string | null): Array<{ serviceSlug: string | null; question: string }> {
  const questions: Array<{ serviceSlug: string | null; question: string }> = [];
  for (const slug of slugs.slice(0, MAX_FOLLOW_UPS)) {
    const question = followUpQuestion(slug);
    if (question) questions.push({ serviceSlug: slug, question });
  }
  if (custom?.trim() && questions.length < MAX_FOLLOW_UPS) {
    questions.push({ serviceSlug: null, question: "Anything else we should know about this requirement?" });
  }
  return questions;
}

type ModelReading = {
  slugs?: unknown;
  clarificationNeeded?: unknown;
  followUpQuestion?: unknown;
};

function readModel(raw: string): ModelReading | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as ModelReading) : null;
  } catch {
    return null;
  }
}

function safeQuestion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 180 || BLOCKED_MODEL_CLAIM.test(trimmed)) return null;
  return trimmed;
}

/**
 * Catalogue first. The optional completer is used only when the catalogue cannot
 * choose a service. Returned slugs are checked against the published catalogue.
 * The visitor's description is never replaced.
 */
export async function interpretRequirement(
  description: string,
  complete?: (system: string, user: string) => Promise<string>,
): Promise<EnquiryInterpretation> {
  const text = description.trim();
  const catalogue = matchCatalogue(text);
  if (catalogue.outcome !== "custom" || !text || !complete) return catalogue;
  try {
    const catalogueLines = services.map((service) => `${service.slug}: ${service.title}. ${service.cardText}`).join("\n");
    const raw = await complete(
      [
        "Interpret the visitor's requirement using only the supplied OccasionFun services.",
        "Reply with JSON: {\"slugs\":[],\"clarificationNeeded\":false,\"followUpQuestion\":\"\"}.",
        "slugs must be copied from the list. Use an empty list when none fit.",
        "Do not invent services, prices, availability, delivery dates, certifications, tender eligibility, guarantees, or capabilities.",
        catalogueLines,
      ].join("\n"),
      text,
    );
    const model = readModel(raw);
    const slugs = Array.isArray(model?.slugs)
      ? uniqueServices(model.slugs.filter((slug): slug is string => typeof slug === "string"))
      : [];
    const clarification = model?.clarificationNeeded === true || slugs.length > 1;
    if (slugs.length === 0) return { ...catalogue, customRequirement: text };
    if (clarification) {
      return decided("ambiguous", slugs, true, safeQuestion(model?.followUpQuestion) ?? "Which of these services should be included?");
    }
    return decided("matched", slugs.slice(0, 1), false, safeQuestion(model?.followUpQuestion));
  } catch {
    return { ...catalogue, customRequirement: text };
  }
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > max) return null;
  return trimmed;
}

export function acceptEnquiry(input: unknown, submittedAt: string): StructuredEnquiry | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  if ("visitorId" in body || "sessionId" in body || "eventId" in body) return null;
  if (!Array.isArray(body.selectedServices) || body.selectedServices.length > MAX_SELECTED_SERVICES) return null;
  const selected: SelectedService[] = [];
  const seen = new Set<string>();
  for (const slug of body.selectedServices) {
    if (typeof slug !== "string" || seen.has(slug)) return null;
    const service = catalogueService(slug);
    if (!service) return null;
    seen.add(slug);
    selected.push(service);
  }
  const requirementDescription = clean(body.requirementDescription, MAX_REQUIREMENT_LENGTH);
  const customRequirement = clean(body.customRequirement ?? "", MAX_REQUIREMENT_LENGTH);
  if (requirementDescription === null || customRequirement === null) return null;
  if (selected.length === 0 && requirementDescription.length === 0 && customRequirement.length === 0) return null;
  if (!Array.isArray(body.followUps) || body.followUps.length > MAX_FOLLOW_UPS) return null;
  const followUps: FollowUpAnswer[] = [];
  for (const item of body.followUps) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const serviceSlug = row.serviceSlug === null ? null : typeof row.serviceSlug === "string" ? row.serviceSlug : undefined;
    if (serviceSlug === undefined) return null;
    if (serviceSlug !== null && !seen.has(serviceSlug)) return null;
    const question = clean(row.question, 300);
    const answer = clean(row.answer, MAX_FOLLOW_UP_LENGTH);
    if (!question || answer === null) return null;
    followUps.push({ serviceSlug, question, answer });
  }
  return {
    selectedServices: selected,
    customRequirement: customRequirement || null,
    requirementDescription,
    followUps,
    enquiryStatus: "submitted",
    submittedAt,
  };
}

export function readStoredEnquiry(value: unknown): StructuredEnquiry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<StructuredEnquiry>;
  if (record.enquiryStatus !== "submitted" || typeof record.submittedAt !== "string") return null;
  if (!Array.isArray(record.selectedServices) || typeof record.requirementDescription !== "string") return null;
  return acceptEnquiry(
    {
      selectedServices: record.selectedServices.map((service) => (service && typeof service === "object" ? service.slug : "")),
      requirementDescription: record.requirementDescription,
      customRequirement: record.customRequirement ?? "",
      followUps: record.followUps ?? [],
    },
    record.submittedAt,
  );
}
