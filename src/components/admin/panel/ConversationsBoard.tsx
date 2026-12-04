"use client";

import { useEffect, useState, type FormEvent } from "react";
import { currentAccessToken } from "@/lib/admin/auth";
import { categoryForSlug } from "@/lib/chatbot/enquiry";
import {
  conversationFilters,
  fetchConversation,
  fetchConversations,
  type ConversationDetail,
  type ConversationFilter,
  type ConversationSummary,
} from "@/lib/admin/api";

const FILTER_LABEL: Record<ConversationFilter, string> = {
  all: "All conversations",
  active: "Active",
  completed: "Completed",
  pending: "Notification pending",
  sending: "Notification sending",
  sent: "Notification sent",
  failed: "Notification failed",
};

const londonTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  dateStyle: "medium",
  timeStyle: "short",
});

type ListState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "invalid" }
  | { status: "ready"; items: ConversationSummary[]; cursor: string | null };

export function ConversationsBoard({ onUnauthorised }: { onUnauthorised: () => void }) {
  const [status, setStatus] = useState<ConversationFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [cursor, setCursor] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[]>([]);
  const [reload, setReload] = useState(0);
  const [fetched, setFetched] = useState<{ key: string; result: Exclude<ListState, { status: "loading" }> } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listKey = `${status}\u0000${applied.from}\u0000${applied.to}\u0000${cursor ?? ""}\u0000${reload}`;
  const list: ListState = fetched?.key === listKey ? fetched.result : { status: "loading" };

  useEffect(() => {
    let cancelled = false;
    const key = listKey;
    void (async () => {
      const access = await currentAccessToken();
      if (cancelled) return;
      if (access.status !== "token") {
        onUnauthorised();
        return;
      }
      const result = await fetchConversations(access.token, {
        status,
        ...(cursor ? { cursor } : {}),
        ...(applied.from && applied.to ? { from: applied.from, to: applied.to } : {}),
      });
      if (cancelled) return;
      if (result.status === "unauthorized") {
        onUnauthorised();
        return;
      }
      if (result.status === "invalid_query") {
        setFetched({ key, result: { status: "invalid" } });
        return;
      }
      if (result.status !== "ok") {
        setFetched({ key, result: { status: "error" } });
        return;
      }
      setFetched({ key, result: { status: "ready", items: result.items, cursor: result.cursor } });
    })();
    return () => {
      cancelled = true;
    };
  }, [applied.from, applied.to, cursor, listKey, onUnauthorised, status]);

  function applyDates(event: FormEvent) {
    event.preventDefault();
    setHistory([]);
    setCursor(null);
    setSelectedId(null);
    setApplied({ from, to });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <label className="text-sm font-semibold text-navy-900">
          Status
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ConversationFilter);
              setHistory([]);
              setCursor(null);
              setSelectedId(null);
            }}
          >
            {conversationFilters.map((filter) => (
              <option key={filter} value={filter}>
                {FILTER_LABEL[filter]}
              </option>
            ))}
          </select>
        </label>
        <form className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end" onSubmit={applyDates}>
          <label className="text-sm font-semibold text-navy-900">
            From
            <input
              type="date"
              className="mt-1 block rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="text-sm font-semibold text-navy-900">
            To
            <input
              type="date"
              className="mt-1 block rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <button type="submit" className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white">
            Apply dates
          </button>
          <button
            type="button"
            className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-navy-900"
            onClick={() => setReload((value) => value + 1)}
          >
            Refresh
          </button>
        </form>
      </div>
      <p className="text-sm leading-6 text-slate-600">
        Conversations are read from the same enquiry store that saved the chatbot transcript. Dates filter the day the conversation started, in UTC. Refresh loads the current page again.
      </p>
      {list.status === "loading" ? <p className="text-sm text-slate-600">Loading conversations…</p> : null}
      {list.status === "error" ? (
        <p className="text-sm leading-6 text-slate-600">Conversations could not be loaded. Refresh to try again.</p>
      ) : null}
      {list.status === "invalid" ? (
        <p className="text-sm leading-6 text-slate-600">Choose both dates, with the start on or before the end.</p>
      ) : null}
      {list.status === "ready" && list.items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 bg-surface px-4 py-5 text-sm leading-6 text-slate-600">
          No chatbot conversations match this status and date range.
        </p>
      ) : null}
      {list.status === "ready" && list.items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-navy-900">
                <th className="py-2 pr-3 font-semibold">Visitor</th>
                <th className="py-2 pr-3 font-semibold">Status</th>
                <th className="py-2 pr-3 font-semibold">Started</th>
                <th className="py-2 pr-3 font-semibold">Completed</th>
                <th className="py-2 font-semibold">Notification</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((item) => (
                <tr key={item.conversationId} className="border-b border-slate-100">
                  <td className="py-3 pr-3">
                    <button
                      type="button"
                      className="font-semibold text-accent"
                      onClick={() => setSelectedId(item.conversationId)}
                    >
                      {item.name}
                    </button>
                    <p className="text-slate-600">{item.email}</p>
                    <p className="text-slate-600">{item.phone}{item.companyName ? ` · ${item.companyName}` : ""}</p>
                    <p className="break-all text-xs text-slate-500">{item.conversationId}</p>
                  </td>
                  <td className="py-3 pr-3">
                    {item.status}
                    <p className="text-slate-600">{item.closureReason ?? "Open"}</p>
                  </td>
                  <td className="py-3 pr-3">{formatTime(item.createdAt)}</td>
                  <td className="py-3 pr-3">{item.closedAt ? formatTime(item.closedAt) : "—"}</td>
                  <td className="py-3">{item.notificationStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {list.status === "ready" ? (
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50"
            disabled={history.length === 0}
            onClick={() => {
              const previous = history[history.length - 1] ?? null;
              setHistory((current) => current.slice(0, -1));
              setCursor(previous);
              setSelectedId(null);
            }}
          >
            Previous
          </button>
          <button
            type="button"
            className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50"
            disabled={!list.cursor}
            onClick={() => {
              setHistory((current) => [...current, cursor]);
              setCursor(list.cursor);
              setSelectedId(null);
            }}
          >
            Next
          </button>
        </div>
      ) : null}
      {selectedId ? <ConversationDetailView id={selectedId} onUnauthorised={onUnauthorised} /> : null}
    </div>
  );
}

function ConversationDetailView({ id, onUnauthorised }: { id: string; onUnauthorised: () => void }) {
  const [state, setState] = useState<"loading" | "error" | "missing" | ConversationDetail>("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const access = await currentAccessToken();
      if (cancelled) return;
      if (access.status !== "token") {
        onUnauthorised();
        return;
      }
      const result = await fetchConversation(access.token, id);
      if (cancelled) return;
      if (result.status === "unauthorized") {
        onUnauthorised();
        return;
      }
      if (result.status === "missing") {
        setState("missing");
        return;
      }
      if (result.status !== "ok") {
        setState("error");
        return;
      }
      setState(result.conversation);
    })();
    return () => {
      cancelled = true;
    };
  }, [id, onUnauthorised]);

  if (state === "loading") return <p className="text-sm text-slate-600">Loading transcript…</p>;
  if (state === "missing") return <p className="text-sm text-slate-600">That conversation was not found.</p>;
  if (state === "error") return <p className="text-sm text-slate-600">The transcript could not be loaded.</p>;

  return (
    <article className="space-y-3 rounded-lg border border-slate-200 bg-surface p-4">
      <h2 className="font-display text-2xl text-navy-900">{state.name}</h2>
      <p className="text-sm leading-6 text-slate-600">
        {state.email} · {state.phone}
      </p>
      <p className="text-sm text-slate-700">Company {state.companyName?.trim() || "Not provided"}</p>
      <p className="break-all text-sm text-slate-600">Conversation {state.conversationId}</p>
      <p className="text-sm text-slate-600">
        {state.status} · {state.closureReason ?? "No closure reason"} · Notification {state.notificationStatus}
        {state.outboxStatus ? ` · Outbox ${state.outboxStatus.replace("chat-outbox-", "")}` : ""}
      </p>
      <EnquirySummary enquiry={state.enquiry} />
      <h3 className="text-sm font-semibold text-navy-900">Conversation</h3>
      <ol className="space-y-3">
        {state.messages.map((message) => (
          <li key={message.messageId} className="rounded-md bg-white px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {message.role === "visitor" ? "Visitor" : "Assistant"} · {formatTime(message.createdAt)}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-navy-900">{message.content}</p>
          </li>
        ))}
      </ol>
    </article>
  );
}

function EnquirySummary({ enquiry }: { enquiry: ConversationDetail["enquiry"] | undefined }) {
  const value = enquiry ?? null;
  return (
    <section className="space-y-2 rounded-md border border-slate-200 bg-white p-3">
      <h3 className="text-sm font-semibold text-navy-900">Enquiry</h3>
      <p className="text-sm text-slate-700">
        Status {value ? "Submitted" : "Not provided"}
        {value ? ` · ${formatTime(value.submittedAt)}` : ""}
      </p>
      <p className="text-sm text-slate-700">
        Services{" "}
        {value && value.selectedServices.length > 0
          ? value.selectedServices
              .map((service) => {
                const category = categoryForSlug(service.slug);
                return category ? `${service.title} (${category})` : service.title;
              })
              .join(", ")
          : "Not provided"}
      </p>
      <p className="text-sm text-slate-700">Custom requirement {value?.customRequirement?.trim() || "Not provided"}</p>
      <p className="whitespace-pre-wrap text-sm text-slate-700">
        Description {value?.requirementDescription?.trim() || "Not provided"}
      </p>
      {value && value.followUps.length > 0 ? (
        <ul className="space-y-1 text-sm text-slate-700">
          {value.followUps.map((item) => (
            <li key={`${item.serviceSlug ?? "custom"}-${item.question}`}>
              {item.question} {item.answer.trim() || "Not provided"}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-700">Follow-up answers Not provided</p>
      )}
    </section>
  );
}

function formatTime(value: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  return londonTime.format(time);
}
