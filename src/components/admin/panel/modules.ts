export type AdminSectionId =
  | "overview"
  | "visitors"
  | "aggregate"
  | "enquiries"
  | "conversations"
  | "notifications"
  | "marketing"
  | "knowledge"
  | "access";

export type AdminSection = {
  id: AdminSectionId;
  label: string;
  summary: string;
};

export const adminSections: readonly AdminSection[] = [
  {
    id: "overview",
    label: "Overview",
    summary: "What this panel can read today.",
  },
  {
    id: "visitors",
    label: "Visitors & Activity",
    summary: "Visitor records and consent.",
  },
  {
    id: "aggregate",
    label: "Aggregate Analytics",
    summary: "Page-view and landing-visit counters. These are not individual visitors.",
  },
  {
    id: "enquiries",
    label: "Enquiries",
    summary: "Contact form leads saved by the contact service.",
  },
  {
    id: "conversations",
    label: "Chatbot Conversations",
    summary: "Chat transcripts.",
  },
  {
    id: "notifications",
    label: "Email Notifications",
    summary: "Delivery results for enquiry notification emails. Recipients stay on the contact service.",
  },
  {
    id: "marketing",
    label: "Email Marketing",
    summary: "Contacts, campaigns, and marketing SMTP for the demo.",
  },
  {
    id: "knowledge",
    label: "Chatbot Knowledge",
    summary: "Information used by the chatbot.",
  },
  {
    id: "access",
    label: "Admin Access, Settings & Audit",
    summary: "Group, settings, and audit history.",
  },
];

export const overviewCounts = [
  {
    label: "Total visitors",
    detail: "Distinct visitors with a consent-based page view, when the administration API is available.",
  },
  {
    label: "Total enquiries",
    detail: "Counted from saved contact form leads when the administration API is available.",
  },
  {
    label: "Pending notifications",
    detail: "Saved leads whose notification email is still pending.",
  },
  {
    label: "Chatbot conversations",
    detail: "Saved chatbot conversations, including active chats and completed transcripts.",
  },
] as const;
