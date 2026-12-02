"use client";

import { FormEvent, useEffect, useId, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { trackAnalyticsAction } from "@/lib/analytics/actions";
import { MessageCircle } from "lucide-react";
import { ASSISTANT_LABEL, GREETING } from "@/lib/chatbot/copy";
import { chatbotApiBase } from "@/lib/chatbot/endpoint";
import {
  checkpointConversation,
  completeConversation,
  failureCopy,
  interpretChatRequirement,
  readChatStatus,
  sendChatMessage,
  startConversation,
  type EnquirySubmission,
  type PublicConversation,
} from "@/lib/chatbot/api";
import { EnquiryGuide } from "@/components/chat/EnquiryGuide";
import {
  applyServerMessages,
  localVisitorMessage,
  persistTranscript,
  subscribeTranscript,
  transcriptServerSnapshot,
  transcriptSnapshot,
  withPersist,
  type PersistState,
  type TranscriptMessage,
} from "@/lib/chatbot/local-transcript";
import { sessionSnapshot, subscribeToSession, writeSession } from "@/lib/chatbot/session";
import { formatVisitorErrors, visitorDetailsSchema } from "@/lib/chatbot/visitor";

type Phase = "form" | "checking" | "ready" | "completed";
type FieldErrors = Partial<Record<"name" | "email" | "phone" | "companyName" | "form", string>>;

function clock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function persistLabel(persist: PersistState): string {
  if (persist === "local") return "Local";
  if (persist === "syncing") return "Syncing";
  return persist === "saved" ? "Saved" : "Failed";
}

function remember(messages: TranscriptMessage[]) {
  persistTranscript(messages);
  return messages;
}

function subscribeHydration(): () => void {
  return () => {};
}

function clientHydrated(): boolean {
  return true;
}

function serverHydrated(): boolean {
  return false;
}

export function EnquiryChat() {
  const base = chatbotApiBase();
  const titleId = useId();
  const endTitleId = useId();
  const endDescriptionId = useId();
  const launcherRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stickToLatest = useRef(true);
  const scrollAdjusting = useRef(false);
  const sendLock = useRef(false);
  const endLock = useRef(false);
  const continueRef = useRef<HTMLButtonElement>(null);
  const session = useSyncExternalStore(subscribeToSession, sessionSnapshot, () => null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const restoredTranscript = useSyncExternalStore(subscribeTranscript, transcriptSnapshot, transcriptServerSnapshot);
  const storageReady = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const [transcript, setTranscript] = useState<TranscriptMessage[] | null>(null);
  const messages = transcript ?? restoredTranscript;
  const [remotePhase, setRemotePhase] = useState<Phase | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [submittedEnquiry, setSubmittedEnquiry] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState("");
  const [banner, setBanner] = useState("");
  const [statusNonce, setStatusNonce] = useState(0);
  const [checkpointState, setCheckpointState] = useState<"idle" | "syncing">("idle");
  const phase: Phase = remotePhase ?? (session ? "checking" : "form");

  function updateTranscript(updater: (current: TranscriptMessage[]) => TranscriptMessage[]) {
    setTranscript((current) => updater(current ?? transcriptSnapshot()));
  }

  useEffect(() => {
    if (!open || confirmEnd) return;
    const focusTarget = phase === "ready" ? messageRef.current : nameRef.current;
    focusTarget?.focus();
  }, [confirmEnd, open, phase]);

  useEffect(() => {
    if (!confirmEnd) return;
    continueRef.current?.focus();
  }, [confirmEnd]);

  useEffect(() => {
    const log = logRef.current;
    if (!log || !stickToLatest.current) return;
    const latest = log.querySelector<HTMLElement>("[data-latest-message]");
    if (!latest) return;
    const delta = latest.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
    if (Math.abs(delta) < 2) return;
    scrollAdjusting.current = true;
    log.scrollTop += delta;
  }, [messages, open, banner, phase]);

  function showCompleted(conversation: PublicConversation | null) {
    updateTranscript((current) => {
      const merged = conversation ? applyServerMessages(current, conversation.messages) : current;
      const next = merged.map((message) => (message.persist === "saved" ? message : { ...message, persist: "failed" as const }));
      persistTranscript(next.filter((message) => message.persist !== "saved"));
      return next;
    });
    setRemotePhase("completed");
    setConfirmEnd(false);
    writeSession(null);
  }

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (confirmEnd) {
        if (ending) return;
        event.preventDefault();
        setEndError("");
        setConfirmEnd(false);
        return;
      }
      stickToLatest.current = true;
      setOpen(false);
      launcherRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmEnd, ending, open]);

  useEffect(() => {
    if (!storageReady || !session || !base || remotePhase === "completed") return;
    let cancelled = false;
    void (async () => {
      const result = await readChatStatus(base, session);
      if (cancelled) return;
      if (result.ok && result.conversation.status === "COMPLETED") {
        showCompleted(result.conversation);
        return;
      }
      if (result.ok) {
        setRemotePhase("ready");
        updateTranscript((current) => remember(applyServerMessages(current, result.conversation.messages)));
        return;
      }
      if (result.error === "invalid_token" || result.error === "closed") {
        updateTranscript((current) =>
          remember(current.map((message) => (message.persist === "saved" ? message : { ...message, persist: "failed" }))),
        );
        setBanner(
          result.error === "closed"
            ? "This chat has ended. Messages that were not confirmed are still here."
            : "This conversation could not be confirmed. Messages that were not saved are still here.",
        );
        setRemotePhase(result.error === "closed" ? "completed" : "form");
        writeSession(null);
        return;
      }
      setBanner("The conversation could not be restored. You can try again.");
      setRemotePhase("ready");
    })();
    return () => {
      cancelled = true;
    };
    // The status check follows the stored conversation, not every local message edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageReady, session?.conversationId, session?.token, base, statusNonce]);

  useEffect(() => {
    if (!open || !session || !base || phase !== "ready") return;
    let cancelled = false;
    async function runCheckpoint() {
      if (!session || !base) return;
      setCheckpointState("syncing");
      const result = await checkpointConversation(base, session);
      if (cancelled) return;
      setCheckpointState("idle");
      if (result.ok && result.conversation.status === "COMPLETED") {
        showCompleted(result.conversation);
        return;
      }
      if (result.ok) {
        updateTranscript((current) => remember(applyServerMessages(current, result.conversation.messages)));
        return;
      }
      if (result.error === "invalid_token" || result.error === "closed") {
        setBanner(failureCopy(result.error));
        setRemotePhase(result.error === "closed" ? "completed" : "form");
        writeSession(null);
      }
    }
    void runCheckpoint();
    const timer = window.setInterval(() => void runCheckpoint(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Checkpoint uses the current session. Message edits must not restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session?.conversationId, session?.token, base, phase]);

  function onConversationScroll() {
    if (scrollAdjusting.current) {
      scrollAdjusting.current = false;
      return;
    }
    const log = logRef.current;
    if (!log) return;
    const remaining = log.scrollHeight - log.scrollTop - log.clientHeight;
    stickToLatest.current = remaining < 72;
  }

  function closePanel() {
    stickToLatest.current = true;
    setOpen(false);
    setConfirmEnd(false);
    launcherRef.current?.focus();
  }

  function startNew() {
    setRemotePhase("form");
    setBanner("");
    setConfirmEnd(false);
    updateTranscript((current) => remember(current.filter((message) => message.persist === "failed")));
  }

  async function startChat(event: FormEvent) {
    event.preventDefault();
    const parsed = visitorDetailsSchema.safeParse({ name, email, phone, companyName, companyWebsite: "" });
    if (!parsed.success) {
      setErrors(formatVisitorErrors(parsed.error));
      return;
    }
    setErrors({});
    if (!base) {
      setErrors({ form: "Enquiry chat is not available from this page." });
      return;
    }
    setBanner("");
    try {
      const result = await startConversation(base, {
        name: parsed.data.name,
        email: parsed.data.email,
        phone: parsed.data.phone,
        companyName: parsed.data.companyName,
      });
      if (!result.ok || !result.token || !result.conversationId) {
        setErrors({ form: "Those details could not be accepted. Please check them and try again." });
        return;
      }
      writeSession({ conversationId: result.conversationId, token: result.token });
      trackAnalyticsAction("chatbot_started");
      updateTranscript((current) => remember(applyServerMessages(current, result.conversation.messages)));
      setRemotePhase("ready");
    } catch {
      setErrors({ form: "The conversation could not be started. Check your connection and try again." });
    }
  }

  async function sendMessage(text: string, clientMessageId = crypto.randomUUID()) {
    const trimmed = text.trim();
    if (!trimmed) return;
    trackAnalyticsAction("chatbot_message");
    stickToLatest.current = true;
    if (!session || !base || phase !== "ready") {
      setBanner("This message is still here, but this conversation can no longer accept it.");
      return;
    }
    if (sendLock.current || messages.some((message) => message.messageId === clientMessageId && message.persist === "syncing")) return;
    sendLock.current = true;
    setBanner("");
    setDraft("");
    const createdAt = new Date().toISOString();
    try {
      updateTranscript((current) => {
        const without = current.filter((message) => message.messageId !== clientMessageId);
        return remember([...without, localVisitorMessage(trimmed, clientMessageId, createdAt)]);
      });
      await Promise.resolve();
      updateTranscript((current) => remember(withPersist(current, clientMessageId, "syncing")));
      const result = await sendChatMessage(base, session, trimmed, clientMessageId);
      if (result.ok) {
        updateTranscript((current) => remember(applyServerMessages(current, result.conversation.messages)));
        if (result.conversation.status === "COMPLETED") showCompleted(result.conversation);
        return;
      }
      updateTranscript((current) => {
        const baseMessages = result.conversation ? applyServerMessages(current, result.conversation.messages) : current;
        const confirmed = result.conversation?.messages.some((message) => message.messageId === clientMessageId) ?? false;
        return remember(confirmed ? baseMessages : withPersist(baseMessages, clientMessageId, "failed"));
      });
      setBanner(failureCopy(result.error));
      if (result.error === "closed") showCompleted(result.conversation ?? null);
      if (result.error === "invalid_token") {
        setRemotePhase("form");
        writeSession(null);
      }
    } finally {
      sendLock.current = false;
    }
  }

  function keepChatting() {
    if (ending) return;
    setEndError("");
    setConfirmEnd(false);
  }

  async function endChat() {
    if (!session || !base || endLock.current) return;
    endLock.current = true;
    setEnding(true);
    setEndError("");
    setCheckpointState("syncing");
    try {
      const result = await completeConversation(base, session);
      if (!result.ok) {
        setEndError(
          result.error === "network"
            ? "The chat could not be ended. Check your connection and try again."
            : "The chat could not be ended. Please try again.",
        );
        return;
      }
      showCompleted(result.conversation);
      setSubmittedEnquiry(false);
      trackAnalyticsAction("chatbot_completed");
    } finally {
      endLock.current = false;
      setEnding(false);
      setCheckpointState("idle");
    }
  }

  async function submitEnquiry(enquiry: EnquirySubmission) {
    if (!session || !base || endLock.current || phase !== "ready") return;
    endLock.current = true;
    setEnding(true);
    setEndError("");
    try {
      const result = await completeConversation(base, session, enquiry);
      if (!result.ok) {
        setEndError("The enquiry was not submitted. Your draft is still here.");
        return;
      }
      setSubmittedEnquiry(true);
      showCompleted(result.conversation);
      trackAnalyticsAction("chatbot_completed");
    } finally {
      endLock.current = false;
      setEnding(false);
    }
  }

  async function interpretDescription(description: string) {
    if (!session || !base) return null;
    const result = await interpretChatRequirement(base, session, description);
    return result.ok ? result.interpretation : null;
  }

  const messageSyncing = messages.some((message) => message.persist === "syncing");

  return (
    <div className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex max-h-[calc(100dvh-1rem)] flex-col items-end gap-3">
      <style>{`
        @keyframes enquiry-launcher-float {
          0%, 100% { transform: translate3d(0, 0, 0); }
          50% { transform: translate3d(0, -10px, 0); }
        }
        .enquiry-launcher-float {
          animation: enquiry-launcher-float 2.25s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .enquiry-launcher-float { animation: none; }
        }
      `}</style>
      {open ? (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className="pointer-events-auto relative flex h-[min(40rem,calc(100dvh-6rem))] max-h-[calc(100dvh-6rem)] w-[min(28rem,calc(100vw-1.5rem))] min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[var(--shadow-soft)]"
        >
          <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 bg-navy-900 px-4 py-3 text-white">
            <div className="min-w-0">
              <p id={titleId} className="font-display text-lg leading-tight">
                OccasionFun
              </p>
              <p className="text-xs text-slate-200">{ASSISTANT_LABEL}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {phase === "ready" && !confirmEnd ? (
                <button type="button" className="rounded-md px-2 py-1 text-sm font-semibold text-white hover:bg-navy-800" onClick={() => setConfirmEnd(true)}>
                  End chat
                </button>
              ) : null}
              <button type="button" className="rounded-md px-2 py-1 text-sm text-white hover:bg-navy-800" onClick={closePanel}>
                Close
              </button>
            </div>
          </header>
          {confirmEnd ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-navy-950/45 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={endTitleId}
                aria-describedby={endDescriptionId}
                className="w-full max-w-sm rounded-xl bg-white p-5 text-navy-900 shadow-[var(--shadow-soft)]"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    keepChatting();
                    return;
                  }
                  if (event.key !== "Tab") return;
                  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
                  if (items.length === 0) {
                    event.preventDefault();
                    return;
                  }
                  const first = items[0];
                  const last = items[items.length - 1];
                  const active = document.activeElement;
                  if (event.shiftKey) {
                    if (active === first || !event.currentTarget.contains(active)) {
                      event.preventDefault();
                      last.focus();
                    }
                    return;
                  }
                  if (active === last || !event.currentTarget.contains(active)) {
                    event.preventDefault();
                    first.focus();
                  }
                }}
              >
                <h2 id={endTitleId} className="font-display text-xl">
                  End this conversation?
                </h2>
                <p id={endDescriptionId} className="mt-2 text-sm leading-6 text-slate-600">
                  The conversation will be submitted to the enquiry team.
                </p>
                {endError ? (
                  <p role="alert" className="mt-3 text-sm font-semibold text-error">
                    {endError}
                  </p>
                ) : null}
                <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
                  <button
                    ref={continueRef}
                    type="button"
                    className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-navy-900 hover:bg-slate-50 disabled:opacity-60"
                    disabled={ending}
                    onClick={keepChatting}
                  >
                    Continue chatting
                  </button>
                  <button
                    type="button"
                    className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                    disabled={ending}
                    onClick={() => void endChat()}
                  >
                    End chat
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <div ref={logRef} onScroll={onConversationScroll} className="flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto overscroll-contain bg-slate-100 px-3 py-3" aria-live="polite">
            {messages.length === 0 ? <MessageBubble role="assistant" content={GREETING} createdAt={new Date().toISOString()} latest /> : null}
            {messages.map((message, index) => (
              <MessageBubble
                key={message.messageId}
                {...message}
                latest={index === messages.length - 1}
                onRetry={message.persist === "failed" ? () => void sendMessage(message.content, message.messageId) : undefined}
              />
            ))}
            {checkpointState === "syncing" ? (
              <p role="status" className="text-xs text-slate-500">
                Syncing conversation
              </p>
            ) : null}
            {banner ? (
              <p role="status" className="w-full rounded-md bg-white px-3 py-2 text-sm text-navy-900">
                {banner}
              </p>
            ) : null}
            {banner.startsWith("The conversation could not be restored") ? (
              <button type="button" className="self-start text-sm font-semibold text-accent" onClick={() => setStatusNonce((value) => value + 1)}>
                Try again
              </button>
            ) : null}
            {phase === "ready" && session ? (
              <EnquiryGuide
                contact={{ name, email, phone, company: companyName }}
                submitting={ending}
                error={endError}
                onSubmit={(enquiry) => void submitEnquiry(enquiry)}
                onInterpret={interpretDescription}
              />
            ) : null}
          </div>

          {phase === "checking" ? <p className="shrink-0 border-t border-slate-200 bg-white px-3 py-3 text-sm text-slate-600">Checking this conversation…</p> : null}

          {phase === "form" ? (
            <form className="max-h-[50%] shrink-0 space-y-2 overflow-y-auto border-t border-slate-200 bg-white p-3" onSubmit={startChat} noValidate>
              <Field id="chat-name" label="Full name" value={name} autoComplete="name" inputRef={nameRef} error={errors.name} onChange={setName} />
              <Field id="chat-email" label="Email" type="email" value={email} autoComplete="email" error={errors.email} onChange={setEmail} />
              <Field id="chat-phone" label="Phone" type="tel" value={phone} autoComplete="tel" error={errors.phone} onChange={setPhone} />
              <Field id="chat-company" label="Company (optional)" value={companyName} autoComplete="organization" error={errors.companyName} onChange={setCompanyName} />
              {errors.form ? (
                <p role="alert" className="text-sm font-semibold text-error">
                  {errors.form}
                </p>
              ) : null}
              <button type="submit" className="inline-flex w-full items-center justify-center rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover">
                Start conversation
              </button>
            </form>
          ) : null}

          {phase === "completed" ? (
            <div className="shrink-0 space-y-2 border-t border-slate-200 bg-white p-3">
              <p className="text-sm text-navy-900">
                {submittedEnquiry
                  ? `Your enquiry was received. Reference ${session?.conversationId ?? "not available"}.`
                  : "This chat has ended."}
              </p>
              <button type="button" className="inline-flex w-full items-center justify-center rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover" onClick={startNew}>
                Start a new conversation
              </button>
            </div>
          ) : null}

          {phase === "ready" && session ? (
            <form
              className="shrink-0 border-t border-slate-200 bg-white p-3"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage(draft);
              }}
            >
              <label htmlFor="chat-message" className="sr-only">
                Message
              </label>
              <textarea
                id="chat-message"
                ref={messageRef}
                value={draft}
                maxLength={2000}
                rows={2}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage(draft);
                  }
                }}
                className="min-h-11 w-full resize-none rounded-md border border-slate-200 px-3 py-2 text-sm leading-5 text-navy-900"
                placeholder="Or type your own message"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={messageSyncing || draft.trim().length === 0}
                  className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Send
                </button>
              </div>
            </form>
          ) : null}
        </section>
      ) : null}

      <button
        ref={launcherRef}
        type="button"
        aria-label="Ask OccasionFun"
        aria-expanded={open}
        aria-controls={open ? titleId : undefined}
        className="enquiry-launcher-float pointer-events-auto relative grid h-14 w-14 shrink-0 place-items-center rounded-full bg-navy-900 text-white shadow-[var(--shadow-soft)] transition-colors duration-200 hover:bg-navy-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:bg-navy-950 motion-safe:active:scale-95 sm:h-16 sm:w-16"
        onClick={() =>
          setOpen((current) => {
            if (!current) {
              trackAnalyticsAction("chatbot_opened");
              if (phase === "form") trackAnalyticsAction("chatbot_contact_requested");
            }
            return !current;
          })
        }
      >
        <span className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-accent/30 motion-safe:animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        <MessageCircle className="relative h-6 w-6" aria-hidden="true" />
      </button>
    </div>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  error,
  type = "text",
  autoComplete,
  inputRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: string;
  autoComplete?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-navy-900">
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        type={type}
        value={value}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-md border border-slate-200 px-3 py-2 text-sm text-navy-900"
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs font-semibold text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function MessageBubble({
  role,
  content,
  createdAt,
  persist,
  onRetry,
  latest = false,
}: {
  role: "visitor" | "assistant";
  content: string;
  createdAt: string;
  persist?: PersistState;
  onRetry?: () => void;
  latest?: boolean;
}) {
  const mine = role === "visitor";
  return (
    <article
      data-latest-message={latest ? "" : undefined}
      className={`max-w-[90%] break-words rounded-2xl px-3 py-2 text-sm leading-relaxed ${mine ? "self-end bg-navy-900 text-white" : "bg-white text-slate-700"}`}
    >
      <p className="whitespace-pre-wrap">{content}</p>
      <p className={`mt-1 text-[11px] ${mine ? "text-slate-300" : "text-slate-500"}`}>
        <span className="sr-only">{mine ? "You" : "Enquiry assistant"} at </span>
        <time dateTime={createdAt}>{clock(createdAt)}</time>
        {persist ? <span className="ml-2">{persistLabel(persist)}</span> : null}
      </p>
      {onRetry ? (
        <button type="button" className={`mt-2 text-xs font-semibold underline ${mine ? "text-white" : "text-accent"}`} onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </article>
  );
}
