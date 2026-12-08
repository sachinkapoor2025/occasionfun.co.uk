"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  CONSENT_SAVE_ERROR,
  CONSENT_SAVE_INCOMPLETE,
  CONSENT_WITHDRAW_ERROR,
  CONSENT_WITHDRAW_UNPERSISTED,
} from "@/lib/consent";
import { useConsent } from "./useConsent";

/**
 * Blocking consent modal.
 * A version-1 choice is stored in this browser. Analytics collection starts only after Allow analytics.
 * The delay is remembered for this page load so a remount does not start it again.
 */
export const CONSENT_PROMPT_DELAY_MS = 2000;

let promptStartedAt: number | null = null;

export function resetConsentPromptSchedule(): void {
  promptStartedAt = null;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CookieBanner() {
  const consent = useConsent();
  const titleId = useId();
  const descriptionId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pending =
    consent.ready && (consent.outcome === "pending" || consent.saveError === "save-incomplete");
  const [due, setDue] = useState(false);

  useEffect(() => {
    if (!pending) {
      promptStartedAt = null;
      return;
    }
    if (promptStartedAt === null) promptStartedAt = Date.now();
    const remaining = Math.max(0, CONSENT_PROMPT_DELAY_MS - (Date.now() - promptStartedAt));
    const timer = window.setTimeout(() => setDue(true), remaining);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const open = pending && due;

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const dialog = dialogRef.current;
    if (!root || !dialog) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const htmlOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const inerted: HTMLElement[] = [];

    let node: HTMLElement = root;
    while (true) {
      const parent: HTMLElement | null = node.parentElement;
      if (!parent) break;
      for (const child of parent.children) {
        if (child === node || !(child instanceof HTMLElement) || child.hasAttribute("inert")) continue;
        child.setAttribute("inert", "");
        inerted.push(child);
      }
      if (parent === document.body) break;
      node = parent;
    }

    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    dialog.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (active === last || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      for (const element of inerted) element.removeAttribute("inert");
      document.documentElement.style.overflow = htmlOverflow;
      document.body.style.overflow = bodyOverflow;
      window.scrollTo(scrollX, scrollY);
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div ref={rootRef} className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-navy-950/45 motion-safe:animate-fade-in" data-cookie-backdrop="" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-surface text-navy-900 shadow-[var(--shadow-soft)] outline-none motion-safe:animate-fade-in motion-reduce:animate-none"
      >
        <div className="overflow-y-auto px-6 py-6 sm:px-8 sm:py-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">OccasionFun</p>
          <h2 id={titleId} className="mt-2 font-display text-2xl text-navy-900">
            Cookie preferences
          </h2>
          <p id={descriptionId} className="mt-3 text-sm leading-relaxed text-slate-600">
            Essential storage is needed for this site to work, including remembering this choice.
            Analytics storage is optional. Allowing analytics stores a first-party page view for pages
            you open after that choice, and counts this browser tab once for the country reported by
            the content network on each London day. The browser does not choose that country. It does
            not store your IP address. See our{" "}
            <Link href="/cookies" className="font-semibold text-accent underline-offset-2 hover:underline">
              cookie notice
            </Link>
            .
          </p>
          {consent.saveError ? (
            <p role="alert" className="mt-3 text-sm font-semibold text-navy-900">
              {consent.saveError === "withdraw-unpersisted"
                ? CONSENT_WITHDRAW_UNPERSISTED
                : consent.saveError === "withdraw-failed"
                  ? CONSENT_WITHDRAW_ERROR
                  : consent.saveError === "save-incomplete"
                    ? CONSENT_SAVE_INCOMPLETE
                    : CONSENT_SAVE_ERROR}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="button" variant="ghost" onClick={() => consent.choose("essential")}>
              Essential only
            </Button>
            <Button type="button" onClick={() => consent.choose("all")}>
              Allow analytics
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
