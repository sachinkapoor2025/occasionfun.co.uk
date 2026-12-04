import { company, partnershipSummary } from "@/config/company";
import { policyDocuments } from "@/content/policies";
import { services } from "@/content/services";
import type { Service } from "@/content/services";

export const KNOWLEDGE_CATEGORIES = [
  "BUSINESS_IDENTITY",
  "COMPANY_RELATIONSHIP",
  "SERVICES",
  "TECHNICAL_CAPABILITIES",
  "CERTIFICATES",
  "QUALIFICATIONS",
  "POLICIES",
  "PROCUREMENT",
  "TENDER_SUPPORT",
  "SUBCONTRACTING",
  "ENQUIRY_PROCESS",
] as const;

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export type KnowledgeItem = {
  id: string;
  category: KnowledgeCategory;
  title: string;
  text: string;
  /** Public page or repository file the wording was taken from. */
  source: string;
  /** No separate review date is published for this material. */
  lastReviewed: string | null;
};

const REVIEWED: string | null = null;

function serviceItem(service: Service): KnowledgeItem {
  return {
    id: `service-${service.slug}`,
    category: "SERVICES",
    title: service.title,
    text: `${service.title}: ${service.cardText} ${service.introduction}`,
    source: `/services/${service.slug}`,
    lastReviewed: REVIEWED,
  };
}

function capabilityItem(service: Service): KnowledgeItem {
  return {
    id: `capability-${service.slug}`,
    category: "TECHNICAL_CAPABILITIES",
    title: `${service.title} scope`,
    text: `${service.title} can cover ${service.covers.join(", ")}. ${service.securityNotes}`,
    source: `/services/${service.slug}`,
    lastReviewed: REVIEWED,
  };
}

const policySummary = policyDocuments
  .map((policy) => `${policy.title} (${policy.status.replaceAll("-", " ")}): ${policy.description}`)
  .join(" ");

export const knowledgeBase: KnowledgeItem[] = [
  {
    id: "identity",
    category: "BUSINESS_IDENTITY",
    title: "Who OccasionFun is",
    text: `${company.legalName} is a UK technology services company, company number ${company.companyNumber}, registered in the ${company.jurisdiction}. It engages clients, gathers requirements and coordinates technology projects. The published business address is ${company.businessAddress}. The registered office is not published on the website. ${company.ukRepresentativeName}, ${company.ukRepresentativeRole}, is the UK representative for business engagement.`,
    source: "/about",
    lastReviewed: REVIEWED,
  },
  {
    id: "team",
    category: "BUSINESS_IDENTITY",
    title: "The published team",
    text: "The team page names Nitesh Shukla (Full Stack Developer), Nitin Bhatt (Full Stack AI Software Engineer), Gungun (Web Developer, WordPress and e-commerce), Priya Yadav (Senior Software QA Analyst), Mohammad Ashaz (QA Tester and Frontend Developer), Akash Yadav (SEO Manager) and Ankit Verma (Digital Marketing and Creative Specialist). Their published professional backgrounds describe experience. They are not certificates or tender qualifications.",
    source: "/team",
    lastReviewed: REVIEWED,
  },
  {
    id: "relationship",
    category: "COMPANY_RELATIONSHIP",
    title: "OccasionFun and DGV",
    text: `${partnershipSummary} OccasionFun Ltd and Divit Global Ventures (DGV) are separate legal entities under common ownership and work under a signed agreement. DGV is the technology delivery partner. DGV is not a subsidiary of OccasionFun and is not the same legal entity. OccasionFun handles UK client engagement, requirements, bidding and project coordination. DGV designs, develops and delivers IT solutions and digital platforms for clients. Published partner details name ${company.dgvPartnerName}, the business address ${company.dgvPartnerAddress}, and partner contact ${company.dgvPartnerContact}. That address is not shown as a registered office.`,
    source: "/technology-partner",
    lastReviewed: REVIEWED,
  },
  ...services.map(serviceItem),
  ...services.map(capabilityItem),
  {
    id: "certificates",
    category: "CERTIFICATES",
    title: "Published certificate position",
    text: "OccasionFun does not publish a verified certificate on this website. The company does not display a Cyber Essentials badge and does not claim Cyber Essentials or Cyber Essentials Plus. It does not claim ISO accreditation or a certified management system. Quality, security and data-protection descriptions on the trust page are delivery practices, not certificates. Insurance certificates may be shared privately where appropriate and are not published, including policy numbers. This chat cannot show, preview or download certificate documents.",
    source: "/trust",
    lastReviewed: REVIEWED,
  },
  {
    id: "qualifications",
    category: "QUALIFICATIONS",
    title: "Qualifications and assurance",
    text: "No company qualification or individual qualification is published as a certificate on the website. Professional backgrounds on the team page describe experience. They are not certificates or tender qualifications. Procurement teams should treat tender responses and executed agreements as the binding source. The company must assess each tender's exact requirements and only proceed where it can meet them.",
    source: "/trust",
    lastReviewed: REVIEWED,
  },
  {
    id: "policies",
    category: "POLICIES",
    title: "Published policy position",
    text: policySummary,
    source: "/policies",
    lastReviewed: REVIEWED,
  },
  {
    id: "procurement",
    category: "PROCUREMENT",
    title: "Procurement positioning",
    text: `${company.legalName} is interested in suitable IT requirements, subject to each procurement's eligibility and selection criteria. Tender readiness is assessed requirement by requirement. No framework approval, contract history or certification is claimed on the public-sector page.`,
    source: "/public-sector",
    lastReviewed: REVIEWED,
  },
  {
    id: "tender",
    category: "TENDER_SUPPORT",
    title: "Tender support",
    text: "OccasionFun can discuss a UK public-sector or prime-contractor requirement. It does not claim blanket government approval, framework membership or tender eligibility. Where a tender asks about delivery location, system access or DGV's role, that is answered for the specific requirement. Access from outside the UK is not assumed to be acceptable.",
    source: "/public-sector",
    lastReviewed: REVIEWED,
  },
  {
    id: "subcontracting",
    category: "SUBCONTRACTING",
    title: "Subcontracting",
    text: "Prime-contractor and subcontracting enquiries are a published enquiry type. OccasionFun can discuss them. Fit is confirmed for the specific opportunity, not assumed.",
    source: "/contact",
    lastReviewed: REVIEWED,
  },
  {
    id: "enquiry",
    category: "ENQUIRY_PROCESS",
    title: "How to enquire",
    text: "A visitor can submit an enquiry through the website contact page. The team aims to respond within 24 hours. That is a response target, not a guaranteed or immediate reply. The enquiry assistant does not create quotations, select packages or negotiate commercial terms. The team reviews the enquiry afterwards.",
    source: "/contact",
    lastReviewed: REVIEWED,
  },
  {
    id: "delivery-stages",
    category: "TECHNICAL_CAPABILITIES",
    title: "How a project can proceed",
    text: "A project can move through opportunity identification, requirement evaluation, proposal and planning, technical architecture, development, testing and handover. Not every engagement uses every stage. Ongoing support exists only when it is part of the engagement. No response time is published for support.",
    source: "/how-we-work",
    lastReviewed: REVIEWED,
  },
];

export function knowledgeByCategory(category: KnowledgeCategory): KnowledgeItem[] {
  return knowledgeBase.filter((item) => item.category === category);
}

export function serviceKnowledge(): KnowledgeItem[] {
  return knowledgeByCategory("SERVICES");
}
