"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Info, Inbox, Mail, MessagesSquare, Users } from "lucide-react";
import {
  fetchConversations,
  fetchEnquirySummary,
  fetchVisitorActivity,
  type EnquirySummary,
} from "@/lib/admin/api";
import { currentAccessToken } from "@/lib/admin/auth";
import { reportingWindow } from "@/lib/analytics/dates";
import { AggregateBoard } from "./AggregateBoard";
import { VisitorsBoard } from "./VisitorsBoard";
import { ConversationsBoard } from "./ConversationsBoard";
import { EnquiryBoard } from "./EnquiryBoard";
import { MarketingDesk } from "./MarketingDesk";
import { NotificationBoard } from "./NotificationBoard";
import { adminSections, overviewCounts, type AdminSectionId } from "./modules";

export type PanelHealth = "loading" | "ok" | "unavailable" | "unconfigured";

export function AdminPanel({
  health,
  onSignOut,
  onRetry,
  onUnauthorised,
}: {
  health: PanelHealth;
  onSignOut: () => Promise<void>;
  onRetry?: () => void;
  onUnauthorised?: () => void;
}) {
  const [section, setSection] = useState<AdminSectionId>("overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const current = adminSections.find((item) => item.id === section) ?? adminSections[0];

  function choose(id: AdminSectionId) {
    setSection(id);
    setMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-background text-navy-900">
      <header className="border-b border-slate-200 bg-surface">
        <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
          <button
            type="button"
            className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-navy-900 md:hidden"
            aria-expanded={menuOpen}
            aria-controls="admin-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? "Close menu" : "Menu"}
          </button>
          <img
            src="/brand/occasionfun-logo.png"
            alt="OccasionFun Ltd"
            width={903}
            height={198}
            className="brand-lockup-logo"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-xl text-navy-900">Admin Panel</p>
            <HealthStatus health={health} onRetry={onRetry} />
            <Link
              href="/cookies/"
              className="text-sm font-semibold text-accent underline-offset-2 hover:underline"
            >
              Cookie settings
            </Link>
          </div>
          <SignOutButton onSignOut={onSignOut} />
        </div>
      </header>
      <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
        <nav
          id="admin-navigation"
          aria-label="Admin sections"
          className={`${menuOpen ? "block" : "hidden"} border-b border-slate-200 bg-navy-900 md:block md:min-h-[calc(100vh-4.5rem)] md:border-b-0`}
        >
          <ul className="space-y-1 p-3">
            {adminSections.map((item) => {
              const active = item.id === section;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    className={`w-full rounded-md px-3 py-2 text-left text-sm font-semibold ${
                      active
                        ? "bg-white text-navy-900"
                        : "text-slate-100 hover:bg-white/10"
                    }`}
                    onClick={() => choose(item.id)}
                  >
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <main id="main-content" className="px-4 py-6 sm:px-6 lg:px-8">
          <h1 className={`font-display text-navy-900 ${section === "overview" ? "text-3xl sm:text-4xl" : "text-3xl"}`}>
            {current.label}
          </h1>
          <p
            className={
              section === "overview"
                ? "mt-3 max-w-2xl text-base leading-7 text-slate-600"
                : "mt-2 max-w-3xl text-sm leading-6 text-slate-600"
            }
          >
            {current.summary}
          </p>
          <div className="mt-6">
            <SectionBody id={section} health={health} onUnauthorised={onUnauthorised} onOpen={choose} />
          </div>
        </main>
      </div>
    </div>
  );
}

function SignOutButton({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const pending = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  async function signOut() {
    if (pending.current) return;
    pending.current = true;
    setError(null);
    setSigningOut(true);
    try {
      await onSignOut();
    } catch {
      pending.current = false;
      setSigningOut(false);
      setError("Sign out could not be completed. Try again.");
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-error px-3 py-2 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#991b1b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f1d1d] disabled:cursor-not-allowed"
        disabled={signingOut}
        aria-busy={signingOut}
        aria-describedby={error ? errorId : undefined}
        onClick={() => void signOut()}
      >
        {signingOut ? (
          <>
            <span
              aria-hidden="true"
              className="size-3.5 animate-spin rounded-full border-2 border-white/35 border-t-white motion-reduce:animate-none"
            />
            Signing out...
          </>
        ) : (
          "Sign out"
        )}
      </button>
      {error ? (
        <p id={errorId} role="alert" className="max-w-44 text-right text-xs leading-4 text-error sm:max-w-none">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function HealthStatus({
  health,
  onRetry,
}: {
  health: PanelHealth;
  onRetry?: () => void;
}) {
  if (health === "ok") {
    return <p className="text-sm text-success">Status: ok</p>;
  }
  if (health === "loading") {
    return <p className="text-sm text-slate-600">Checking the administration service…</p>;
  }
  if (health === "unconfigured") {
    return (
      <p className="text-sm text-slate-600">
        The administration API is not configured, so no administration request was sent.
      </p>
    );
  }
  return (
    <p className="text-sm text-slate-600">
      The administration service could not be reached.{" "}
      {onRetry ? (
        <button type="button" className="font-semibold text-accent" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </p>
  );
}

function SectionBody({
  id,
  health,
  onUnauthorised,
  onOpen,
}: {
  id: AdminSectionId;
  health: PanelHealth;
  onUnauthorised?: () => void;
  onOpen: (id: AdminSectionId) => void;
}) {
  if (id === "overview") return <Overview health={health} onUnauthorised={onUnauthorised} onOpen={onOpen} />;
  if (id === "visitors") return <Visitors health={health} onUnauthorised={onUnauthorised} />;
  if (id === "aggregate") return <Aggregate health={health} onUnauthorised={onUnauthorised} />;
  if (id === "enquiries") return <Enquiries health={health} onUnauthorised={onUnauthorised} />;
  if (id === "conversations") return <Conversations health={health} onUnauthorised={onUnauthorised} />;
  if (id === "notifications") return <Notifications health={health} onUnauthorised={onUnauthorised} />;
  if (id === "marketing") return <Marketing health={health} onUnauthorised={onUnauthorised} />;
  if (id === "knowledge") return <Knowledge />;
  return <Access />;
}

function NotConnected({ children }: { children: string }) {
  return (
    <p className="rounded-lg border border-dashed border-slate-200 bg-surface px-4 py-5 text-sm leading-6 text-slate-600">
      {children}
    </p>
  );
}

type CountState = "idle" | "loading" | "unavailable" | number;

const overviewIcons = {
  "Total visitors": Users,
  "Total enquiries": Inbox,
  "Pending notifications": Mail,
  "Chatbot conversations": MessagesSquare,
} as const;

function Overview({
  health,
  onUnauthorised,
  onOpen,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
  onOpen: (id: AdminSectionId) => void;
}) {
  const [summary, setSummary] = useState<EnquirySummary | "loading" | "idle">(
    health === "ok" ? "loading" : "idle",
  );
  const [visitors, setVisitors] = useState<CountState>(health === "ok" ? "loading" : "idle");
  const [conversations, setConversations] = useState<CountState>(health === "ok" ? "loading" : "idle");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (health !== "ok") return;
    let cancelled = false;
    void (async () => {
      const access = await currentAccessToken();
      if (cancelled) return;
      if (access.status !== "token") {
        onUnauthorised?.();
        return;
      }
      const window = reportingWindow(new Date());
      const [enquiry, visitorResult, conversationCount] = await Promise.all([
        fetchEnquirySummary(access.token),
        fetchVisitorActivity(access.token, { start: window.start, end: window.end, limit: 1 }),
        countSavedConversations(access.token),
      ]);
      if (cancelled) return;
      if (
        enquiry.status === "unauthorized" ||
        visitorResult.status === "unauthorized" ||
        conversationCount === "unauthorized"
      ) {
        onUnauthorised?.();
        return;
      }
      setSummary(enquiry);
      setVisitors(
        visitorResult.status === "ok" && visitorResult.activity.summary.recordedVisitors !== null
          ? visitorResult.activity.summary.recordedVisitors
          : "unavailable",
      );
      setConversations(typeof conversationCount === "number" ? conversationCount : "unavailable");
    })();
    return () => {
      cancelled = true;
    };
  }, [health, onUnauthorised, reload]);

  const total = summary !== "loading" && summary !== "idle" && summary.status === "ok" ? String(summary.total) : null;
  const pending =
    summary !== "loading" && summary !== "idle" && summary.status === "ok"
      ? String(summary.byNotificationStatus.pending)
      : null;
  const failed =
    health === "ok" &&
    ((summary !== "loading" && summary !== "idle" && summary.status !== "ok") ||
      visitors === "unavailable" ||
      conversations === "unavailable");

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {overviewCounts.map((item) => {
          const figure =
            item.label === "Total enquiries"
              ? figureFor(health, summary, total)
              : item.label === "Pending notifications"
                ? figureFor(health, summary, pending)
                : item.label === "Total visitors"
                  ? countFigure(health, visitors)
                  : countFigure(health, conversations);
          const Icon = overviewIcons[item.label];
          return (
            <article
              key={item.label}
              className="relative rounded-lg border border-slate-200 bg-surface shadow-[0_12px_30px_-24px_rgba(11,31,51,0.8)] transition duration-200 hover:border-navy-700 hover:shadow-[0_18px_36px_-24px_rgba(11,31,51,0.65)]"
            >
              <button
                type="button"
                className="block w-full rounded-lg p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => onOpen(item.destination)}
              >
                <span className="inline-flex rounded-md bg-accent-soft p-2 text-accent">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="mt-4 block pr-8">
                  <h2 className="text-sm font-semibold text-navy-900">{item.label}</h2>
                  <p className="mt-2 font-display text-3xl text-navy-900">{figure}</p>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{item.detail}</p>
                </span>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-accent">
                  {item.action}
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </span>
                <span role="tooltip" className="sr-only">
                  {item.opens}
                </span>
              </button>
              <MetricTip label={item.label} text={item.tip} />
            </article>
          );
        })}
      </div>
      {failed ? (
        <button type="button" className="text-sm font-semibold text-accent" onClick={() => setReload((value) => value + 1)}>
          Try again
        </button>
      ) : null}
      <section className="max-w-3xl space-y-3">
        <h2 className="font-display text-2xl">Recent activity</h2>
        <div className="rounded-lg border border-dashed border-slate-200 bg-surface px-4 py-5">
          <h3 className="text-sm font-semibold text-navy-900">No combined activity list is available</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            This page does not keep one timeline of events, so there are no times or dummy records to show. Open the section that holds the records you need.
          </p>
          <ul className="mt-4 grid gap-2 sm:grid-cols-3">
            <ActivityLink label="Enquiries" detail="Contact form records" onClick={() => onOpen("enquiries")} />
            <ActivityLink
              label="Chatbot Conversations"
              detail="Saved transcripts"
              onClick={() => onOpen("conversations")}
            />
            <ActivityLink
              label="Visitors & Activity"
              detail="Consented visitor activity"
              onClick={() => onOpen("visitors")}
            />
          </ul>
        </div>
      </section>
    </div>
  );
}

function MetricTip({ label, text }: { label: string; text: string }) {
  const id = `overview-tip-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <span className="absolute top-4 right-4 z-20">
      <button
        type="button"
        className="peer rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-navy-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={`About ${label.toLowerCase()}`}
        aria-describedby={id}
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        className="invisible absolute right-0 top-full z-30 mt-2 w-64 rounded-md bg-navy-900 px-3 py-2 text-left text-xs leading-5 font-normal text-white opacity-0 shadow-lg peer-hover:visible peer-hover:opacity-100 peer-focus:visible peer-focus:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

function ActivityLink({ label, detail, onClick }: { label: string; detail: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        className="h-full w-full rounded-md border border-slate-200 px-3 py-3 text-left transition hover:border-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={onClick}
      >
        <span className="block text-sm font-semibold text-navy-900">{label}</span>
        <span className="mt-1 block text-sm leading-5 text-slate-600">{detail}</span>
        <span role="tooltip" className="sr-only">
          Opens the {label} section.
        </span>
      </button>
    </li>
  );
}

async function countSavedConversations(accessToken: string): Promise<number | "unauthorized" | "unavailable"> {
  let total = 0;
  let cursor: string | null = null;
  for (let page = 0; page < 25; page += 1) {
    const result = await fetchConversations(accessToken, {
      status: "all",
      ...(cursor ? { cursor } : {}),
    });
    if (result.status === "unauthorized") return "unauthorized";
    if (result.status !== "ok") return "unavailable";
    total += result.items.length;
    if (!result.cursor) return total;
    cursor = result.cursor;
  }
  return "unavailable";
}

function countFigure(health: PanelHealth, state: CountState): string {
  if (health !== "ok") return "Not connected";
  if (state === "idle" || state === "loading") return "Loading…";
  if (state === "unavailable") return "Could not be loaded";
  return String(state);
}

function figureFor(
  health: PanelHealth,
  summary: EnquirySummary | "loading" | "idle",
  value: string | null,
) {
  if (health !== "ok") return "Not connected";
  if (summary === "loading" || summary === "idle") return "Loading…";
  if (!value) return "Could not be loaded";
  return value;
}

function Aggregate({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Aggregate counts can be read when the administration API is available. This section does not list individual visitors.
      </NotConnected>
    );
  }
  return <AggregateBoard onUnauthorised={onUnauthorised} />;
}

function Visitors({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Consent-based page views can be listed when the administration API is available. This section does not show visitor identifiers.
      </NotConnected>
    );
  }
  return <VisitorsBoard onUnauthorised={onUnauthorised} />;
}

function Enquiries({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Enquiry records are stored by the contact form. This panel can list them when the administration API is available.
      </NotConnected>
    );
  }
  return <EnquiryBoard onUnauthorised={onUnauthorised} />;
}

function Conversations({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Chatbot conversations are stored with the contact service. This panel can list them when the administration API is available.
      </NotConnected>
    );
  }
  return <ConversationsBoard onUnauthorised={onUnauthorised} />;
}

function Notifications({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Enquiry notification results are stored with each contact form lead. This panel can read them when the administration API is available.
      </NotConnected>
    );
  }
  return <NotificationBoard onUnauthorised={onUnauthorised} />;
}

function Marketing({
  health,
  onUnauthorised,
}: {
  health: PanelHealth;
  onUnauthorised?: () => void;
}) {
  if (health !== "ok" || !onUnauthorised) {
    return (
      <NotConnected>
        Contacts, campaigns, and marketing SMTP can be managed when the administration API is available.
      </NotConnected>
    );
  }
  return <MarketingDesk onUnauthorised={onUnauthorised} />;
}

function Knowledge() {
  return (
    <NotConnected>
      Chatbot knowledge is not configured. There are no entries to draft, approve, or retire, and no chatbot is using a knowledge store.
    </NotConnected>
  );
}

function Access() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <article className="rounded-lg border border-slate-200 bg-surface p-4">
        <h2 className="font-display text-2xl">Admin access</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
          <li>You are signed in on this device.</li>
          <li>There is one Cognito group, named admin. There is no Super Admin role and no other role.</li>
          <li>Registration does not add that group. Membership is changed in the Cognito console.</li>
          <li>This panel does not read the ID token and does not show a password.</li>
        </ul>
      </article>
      <article className="rounded-lg border border-slate-200 bg-surface p-4">
        <h2 className="font-display text-2xl">Settings and audit</h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Sign-in uses the Cognito user pool configured for this site. Pool settings are not edited here. No administrative audit history is connected.
        </p>
      </article>
    </div>
  );
}
