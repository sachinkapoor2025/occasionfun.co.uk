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
    summary:
      "Monitor website visitors, contact form enquiries, notification emails, and chatbot conversations from this page.",
  },
  {
    id: "visitors",
    label: "Visitors & Activity",
    summary: "Consent-based visitors and page views for the selected Europe/London dates.",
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
    detail: "Consent-based visitors in the latest 90 London days.",
    destination: "visitors",
    action: "View visitor activity",
    opens: "Opens Visitors & Activity.",
    tip: "Distinct visitors recorded through consent-based analytics during the latest 90 London days. People who chose essential cookies only are not included, so this is not every person who opened the website. The count comes from the visitor activity summary.",
  },
  {
    label: "Total enquiries",
    detail: "Saved contact form enquiries.",
    destination: "enquiries",
    action: "View enquiries",
    opens: "Opens Enquiries.",
    tip: "Contact form enquiries saved by the system. The count adds every saved enquiry across notification states. It is not limited to a date range. The count comes from the enquiry summary.",
  },
  {
    label: "Pending notifications",
    detail: "Notification emails that are still pending.",
    destination: "notifications",
    action: "View notification emails",
    opens: "Opens Email Notifications.",
    tip: "Saved enquiries whose notification email is still pending. This is not a count of unread enquiries. The count comes from the pending state in the enquiry summary.",
  },
  {
    label: "Chatbot conversations",
    detail: "Saved chats and completed transcripts.",
    destination: "conversations",
    action: "View conversations",
    opens: "Opens Chatbot Conversations.",
    tip: "Saved chatbot conversations, including active chats and completed transcripts. The count comes from the conversation list. If that list is too long to count completely, this figure says it could not be loaded.",
  },
] as const;
