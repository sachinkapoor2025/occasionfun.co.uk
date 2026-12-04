import { serviceKnowledge } from "./knowledge";

export type QuickReply = {
  id: string;
  label: string;
  message: string;
};

/** Labels are the visitor's choices. Messages are questions the published knowledge base can answer. */
export const INITIAL_CHOICES: readonly QuickReply[] = [
  {
    id: "services",
    label: "Explore our services",
    message: "What services do you provide?",
  },
  {
    id: "project",
    label: "Discuss a project",
    message: "We are looking for a company to develop an application.",
  },
  {
    id: "tenders",
    label: "Public sector and tenders",
    message: "Can OccasionFun support a UK public-sector project?",
  },
  {
    id: "other",
    label: "Something else",
    message: "What is OccasionFun?",
  },
];

const PROJECT_FOLLOW_UPS: readonly QuickReply[] = [
  {
    id: "project-software",
    label: "Software and application development",
    message: "We need a software application.",
  },
  {
    id: "project-web",
    label: "WordPress and web development",
    message: "We need a website.",
  },
  {
    id: "project-cloud",
    label: "Cloud, AWS and DevOps",
    message: "We need a cloud environment on AWS.",
  },
];

const TENDER_FOLLOW_UPS: readonly QuickReply[] = [
  {
    id: "tender-subcontract",
    label: "Subcontracting",
    message: "Can you act as a subcontractor?",
  },
  {
    id: "tender-certificates",
    label: "Certificates",
    message: "Which certificates do you hold?",
  },
  {
    id: "tender-policies",
    label: "Policies",
    message: "What policies do you follow?",
  },
];

const OTHER_FOLLOW_UPS: readonly QuickReply[] = [
  {
    id: "other-relationship",
    label: "OccasionFun and DGV",
    message: "What is the relationship between OccasionFun and DGV?",
  },
  {
    id: "other-services",
    label: "Published services",
    message: "What services do you provide?",
  },
  {
    id: "other-enquiry",
    label: "Submit an enquiry",
    message: "Can you provide a quotation?",
  },
];

function serviceFollowUps(): QuickReply[] {
  return serviceKnowledge().map((item) => ({
    id: item.id,
    label: item.title,
    message: `Can you support a ${item.title} requirement?`,
  }));
}

function isMessage(latest: string, replies: readonly QuickReply[]): boolean {
  return replies.some((reply) => reply.message.toLowerCase() === latest);
}

/** Quick replies for the current visitor thread. An empty thread shows the four opening choices. */
export function quickRepliesFor(visitorMessages: readonly string[]): QuickReply[] {
  const latest = visitorMessages.at(-1)?.trim().toLowerCase() ?? "";
  if (!latest) return [...INITIAL_CHOICES];
  if (isMessage(latest, [INITIAL_CHOICES[0], OTHER_FOLLOW_UPS[1]])) return serviceFollowUps();
  if (latest.startsWith("can you support a ") && latest.endsWith(" requirement?")) return serviceFollowUps();
  if (isMessage(latest, [INITIAL_CHOICES[2], ...TENDER_FOLLOW_UPS]) || /tender|public-sector|public sector|procurement|government|subcontract/.test(latest)) {
    return [...TENDER_FOLLOW_UPS];
  }
  if (isMessage(latest, [INITIAL_CHOICES[1], ...PROJECT_FOLLOW_UPS]) || /application|website|project|software|cloud|aws/.test(latest)) {
    return [...PROJECT_FOLLOW_UPS];
  }
  if (isMessage(latest, [INITIAL_CHOICES[3], ...OTHER_FOLLOW_UPS])) return [...OTHER_FOLLOW_UPS];
  return [...OTHER_FOLLOW_UPS];
}
