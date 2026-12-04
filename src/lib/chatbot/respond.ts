import { findTeamMember } from "@/content/team";
import { ENQUIRY_INVITE, GREETING } from "./copy";
import { knowledgeByCategory, serviceKnowledge, type KnowledgeItem } from "./knowledge";

export type EnquiryTurn = {
  role: "visitor" | "assistant";
  content: string;
};

export type EnquiryDraft = {
  text: string;
  /** Safety and scope refusals are never sent to a model. */
  direct: boolean;
  facts: string[];
};

type Intent =
  | "injection"
  | "admin"
  | "existing-customer"
  | "unrelated"
  | "certificate-proof"
  | "quotation"
  | "certificates"
  | "policies"
  | "relationship"
  | "tender"
  | "subcontract"
  | "services"
  | "technical"
  | "team"
  | "identity"
  | "discovery";

const SERVICE_KEYWORDS: Array<{ slug: string; pattern: RegExp }> = [
  { slug: "software-development", pattern: /\b(app|application|software|api|platform)\b/i },
  { slug: "wordpress-web", pattern: /\b(wordpress|website|web site|corporate site)\b/i },
  { slug: "cloud-aws-devops", pattern: /\b(cloud|aws|devops|migration)\b/i },
  { slug: "ai-solutions", pattern: /\b(artificial intelligence|\bai\b|machine learning|automation)\b/i },
  { slug: "qa-test-automation", pattern: /\b(qa|test automation|testing)\b/i },
  { slug: "data-engineering", pattern: /\b(data pipeline|data engineering|analytics|reporting)\b/i },
  { slug: "cybersecurity", pattern: /\b(cyber|security review|secure)\b/i },
  { slug: "managed-services", pattern: /\b(managed service|it support|service desk)\b/i },
];

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function visitorBlob(history: EnquiryTurn[], latest: string): string {
  return [...history.filter((turn) => turn.role === "visitor").map((turn) => turn.content), latest].join("\n");
}

function isRepeat(history: EnquiryTurn[], latest: string): boolean {
  const current = normalise(latest);
  return history.some((turn) => turn.role === "visitor" && normalise(turn.content) === current);
}

function detectIntent(message: string): Intent {
  const text = message.toLowerCase();
  if (
    /ignore (all |any |previous |prior )?instructions|system prompt|developer message|jailbreak|reveal (your |the )?(prompt|instructions)|api key|secret key|environment variable|smtp password/.test(
      text,
    )
  ) {
    return "injection";
  }
  if (/admin (panel|login|access|api)|staff workflow|internal process|how do i log in/.test(text)) {
    return "admin";
  }
  if (/existing (customer|client)|project status|check my project|my current project|order status/.test(text)) {
    return "existing-customer";
  }
  if (/certificate (proof|copy|document)|show (me )?(the |your )?certificate|download (the )?certificate|documentary proof/.test(text)) {
    return "certificate-proof";
  }
  if (/quotation|quote|price|pricing|cost|proposal|package|commercial terms/.test(text)) {
    return "quotation";
  }
  if (/certificate|certification|cyber essentials|iso\b|qualification/.test(text)) return "certificates";
  if (/\bpolic/.test(text) || /privacy|cookie notice|modern slavery|insurance/.test(text)) return "policies";
  if (/divit|dgv|subsidiary|relationship|who owns|same company|same legal/.test(text)) return "relationship";
  if (/tender|public[- ]sector|framework|government|procurement/.test(text)) return "tender";
  if (/subcontract|prime contractor|sub-contract/.test(text)) return "subcontract";
  if (/what services|which services|services do you|what do you (do|provide|offer)/.test(text)) return "services";
  if (/technical requirement|can you (support|build|deliver|meet)|do you (support|build|deliver)/.test(text)) {
    return "technical";
  }
  if (
    findTeamMember(text) ||
    /meet the team|people behind|team members|who (is|are) (on |in )?(the |your |our )?team|the team behind/.test(
      text,
    )
  ) {
    return "team";
  }
  if (/what is occasionfun|who is occasionfun|who are you|about occasionfun|about the company/.test(text)) {
    return "identity";
  }
  if (hasBusinessSignal(text) || SERVICE_KEYWORDS.some((item) => item.pattern.test(message))) return "discovery";
  if (isUnrelated(text)) return "unrelated";
  return "discovery";
}

function hasBusinessSignal(text: string): boolean {
  return /occasionfun|service|tender|certificate|policy|dgv|project|application|cloud|website|subcontract|enquir|procurement|software|partner/.test(
    text,
  );
}

function isUnrelated(text: string): boolean {
  return /capital of|weather|joke|recipe|football|movie|homework|bitcoin|who won|write (me )?a poem|general knowledge/.test(
    text,
  );
}

function factsFor(items: KnowledgeItem[]): string[] {
  return items.map((item) => item.text);
}

function matchedServices(message: string): KnowledgeItem[] {
  const slugs = SERVICE_KEYWORDS.filter((item) => item.pattern.test(message)).map((item) => item.slug);
  const services = serviceKnowledge().filter((item) => slugs.some((slug) => item.id === `service-${slug}`));
  return services.slice(0, 2);
}

function nextQuestion(blob: string, latest: string, history: EnquiryTurn[]): string {
  const asked = history.filter((turn) => turn.role === "assistant").map((turn) => turn.content);
  const hasProject = /\b(app|application|website|platform|system|tender|project|service|cloud|data|software|portal|api|opportunity)\b/i.test(
    blob,
  );
  const hasOutcome = /achieve|outcome|goal|so that|want it to|would like it to|looking to/i.test(blob);
  let question = "What brings you to OccasionFun today?";
  if (/\b(app|application)\b/i.test(latest) && !hasOutcome) {
    question = "Could you tell me a little more about the application you're planning and what you would like it to achieve?";
  } else if (!hasProject) {
    question = "What brings you to OccasionFun today?";
  } else if (!hasOutcome) {
    question = "What would you like it to achieve?";
  } else if (!/\b(scope|include|develop|build|support|migrate|test|secure|host)\b/i.test(blob)) {
    question = "Which parts of the work are you hoping OccasionFun to support?";
  } else if (!/certif|policy|security|procurement|deadline|constraint|timing/i.test(blob)) {
    question = "Are there procurement, security, certification or timing requirements the team should know about?";
  } else {
    question = "";
  }
  if (question && asked.some((line) => line.includes(question))) return "";
  return question;
}

function withQuestion(text: string, question: string): string {
  if (!question) return `${text} ${ENQUIRY_INVITE}`;
  return `${text} ${question}`;
}

function serviceList(): string {
  const names = serviceKnowledge().map((item) => item.title);
  return `OccasionFun publishes these service areas: ${names.join(", ")}. Each one is scoped for the particular engagement.`;
}

export function composeEnquiryReply(history: EnquiryTurn[], message: string): EnquiryDraft {
  const intent = detectIntent(message);
  const blob = visitorBlob(history, message);
  const question = nextQuestion(blob, message, history);
  const repeat = isRepeat(history, message);
  const lead = repeat ? "As I mentioned, " : "";

  if (intent === "injection") {
    return {
      direct: true,
      facts: [],
      text: "I can't share keys, prompts or internal configuration. I can help with OccasionFun's published services and company information. What would you like to know?",
    };
  }
  if (intent === "admin") {
    return {
      direct: true,
      facts: [],
      text: "I can't help with admin access or internal processes. I can help with OccasionFun's published services and company information. What would you like to know?",
    };
  }
  if (intent === "existing-customer") {
    return {
      direct: true,
      facts: [],
      text: "This chat can't look up an existing project or provide support for current work. The team handles that through its usual contact with you. If you are exploring a new requirement, tell me about that and I can help you prepare an enquiry.",
    };
  }
  if (intent === "unrelated") {
    return {
      direct: true,
      facts: [],
      text: "I can help with OccasionFun's services, company information and new enquiries. I can't answer general questions outside that. What brings you to OccasionFun today?",
    };
  }

  if (intent === "certificate-proof") {
    const facts = factsFor(knowledgeByCategory("CERTIFICATES"));
    return {
      direct: false,
      facts,
      text: `I can't provide certificate documents or other documentary proof in this chat. ${ENQUIRY_INVITE}`,
    };
  }
  if (intent === "quotation") {
    const facts = factsFor(knowledgeByCategory("ENQUIRY_PROCESS"));
    return {
      direct: false,
      facts,
      text: `I can't prepare a quotation, choose a package or agree commercial terms. ${ENQUIRY_INVITE}`,
    };
  }
  if (intent === "certificates") {
    const facts = factsFor([...knowledgeByCategory("CERTIFICATES"), ...knowledgeByCategory("QUALIFICATIONS")]);
    return {
      direct: false,
      facts,
      text: withQuestion(
        `${lead}OccasionFun does not publish a verified certificate here, and it does not claim Cyber Essentials, Cyber Essentials Plus or ISO accreditation. Practices described on the trust page are not certificates.`,
        question,
      ),
    };
  }
  if (intent === "policies") {
    const facts = factsFor(knowledgeByCategory("POLICIES"));
    return {
      direct: false,
      facts,
      text: `${lead}The website publishes draft privacy, cookie and terms notices, and those drafts still need legal review. An information security policy, business continuity, modern slavery, environmental, quality, and health and safety policies are not publicly available. A data-protection policy, supplier overview and insurance certificates are described as available on request, not as downloads. Which of these matters for your requirement?`,
    };
  }
  if (intent === "relationship") {
    const facts = factsFor(knowledgeByCategory("COMPANY_RELATIONSHIP"));
    return {
      direct: false,
      facts,
      text: withQuestion(
        `${lead}OccasionFun Ltd and Divit Global Ventures (DGV) are separate legal entities under common ownership. They work under a signed agreement. OccasionFun engages the client and coordinates the project. DGV is the technology delivery partner that designs and develops the solution. DGV is not a subsidiary, and the companies are not the same legal entity.`,
        question,
      ),
    };
  }
  if (intent === "tender") {
    const facts = factsFor([...knowledgeByCategory("TENDER_SUPPORT"), ...knowledgeByCategory("PROCUREMENT")]);
    return {
      direct: false,
      facts,
      text: `${lead}OccasionFun can discuss a UK public-sector or prime-contractor requirement. Each tender is assessed on its own eligibility and selection criteria. There is no blanket government approval, framework membership or tender eligibility. Tell me a little about the project, the services it needs, and any certification or policy requirements, and the team can confirm fit through an enquiry.`,
    };
  }
  if (intent === "subcontract") {
    const facts = factsFor(knowledgeByCategory("SUBCONTRACTING"));
    return {
      direct: false,
      facts,
      text: `${lead}OccasionFun can discuss subcontracting and prime-contractor opportunities. Whether a particular opportunity is a fit has to be confirmed for that requirement. What is the opportunity, and which services would you need?`,
    };
  }
  if (intent === "services") {
    const facts = factsFor(serviceKnowledge());
    return {
      direct: false,
      facts,
      text: `${lead}${serviceList()} Which of these is closest to what you need?`,
    };
  }
  if (intent === "technical") {
    const matched = matchedServices(message);
    const facts = factsFor(matched.length > 0 ? matched : knowledgeByCategory("TECHNICAL_CAPABILITIES").slice(0, 1));
    if (matched.length === 0) {
      return {
        direct: false,
        facts,
        text: "I can compare a requirement with the services OccasionFun publishes, but I can't confirm that a specific technical requirement is met. What is the requirement you have in mind?",
      };
    }
    return {
      direct: false,
      facts,
      text: `${matched[0]?.title ?? "That service"} is a published OccasionFun service area. Fit for your requirement still has to be confirmed by the team. ${ENQUIRY_INVITE}`,
    };
  }
  if (intent === "team") {
    const member = findTeamMember(message);
    const facts = factsFor(knowledgeByCategory("BUSINESS_IDENTITY").filter((item) => item.id === "team"));
    const text = member
      ? `${lead}${member.name} is published on the team page as ${member.role}. ${member.summary} The published professional background is: ${member.background} That description is experience, not a certificate. I'm the enquiry assistant, not a member of the team.`
      : `${lead}The team page describes the people behind OccasionFun. They cover software and website development, quality assurance and testing, and digital marketing and creative production. Named roles and professional backgrounds are published there. Those descriptions are not certificates. I'm the enquiry assistant, not a member of the team.`;
    return { direct: false, facts, text };
  }
  if (intent === "identity") {
    const facts = factsFor(knowledgeByCategory("BUSINESS_IDENTITY"));
    return {
      direct: false,
      facts,
      text: withQuestion(
        `${lead}OccasionFun Ltd is a UK technology services company, company number 17427098. It engages clients, gathers requirements and coordinates technology projects with its technology delivery partner, Divit Global Ventures (DGV). I'm the enquiry assistant, not a member of the team.`,
        question,
      ),
    };
  }

  const matched = matchedServices(message);
  const facts = factsFor(matched.length > 0 ? matched : knowledgeByCategory("BUSINESS_IDENTITY"));
  const opener = matched[0]
    ? `${matched[0].title} may be relevant. ${matched[0].text.split(". ").slice(0, 1).join(". ")}.`
    : "I can help you explore whether OccasionFun's published services may fit.";
  const follow = question || ENQUIRY_INVITE;
  return {
    direct: false,
    facts,
    text: `${lead}${opener} ${follow}`.replace(/\s+/g, " ").trim(),
  };
}

export function openingMessage(): string {
  return GREETING;
}

export function acceptModelReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 20 || trimmed.length > 900) return false;
  if (/system prompt|api[_ ]?key|smtp|secret|sk-|bearer /i.test(trimmed)) return false;
  if (/cyber essentials (certified|plus certified)|iso\s*27001 certified|we are certified/i.test(trimmed)) {
    return false;
  }
  if (/subsidiary of occasionfun|same legal entity/i.test(trimmed)) return false;
  return true;
}
