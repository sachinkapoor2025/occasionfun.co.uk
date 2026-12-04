"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Section } from "@/components/ui/Section";
import type { TeamGroup, TeamMember } from "@/content/team";

function initials(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-navy-900 text-sm font-semibold text-white"
    >
      {initials(name)}
    </span>
  );
}

export function TeamDirectory({ groups }: { groups: readonly TeamGroup[] }) {
  const [selected, setSelected] = useState<TeamMember | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!selected) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = triggerRef.current;
    const inerted: HTMLElement[] = [];
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement) || child === dialog) continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      inerted.push(child);
    }

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    dialog.querySelector<HTMLButtonElement>("[data-close-profile]")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelected(null);
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "button, [href], [tabindex]:not([tabindex='-1'])",
        ),
      ).filter((node) => !node.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      for (const node of inerted) node.removeAttribute("inert");
      trigger?.focus();
    };
  }, [selected]);

  return (
    <>
      {groups.map((group, index) => (
        <Section
          key={group.id}
          id={group.id}
          tone={index % 2 === 1 ? "muted" : "default"}
          title={group.title}
        >
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.members.map((member) => (
              <li key={member.name} className="min-w-0">
                <button
                  type="button"
                  className="team-profile-card"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    triggerRef.current = event.currentTarget;
                    setSelected(member);
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType !== "mouse") return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    event.currentTarget.style.setProperty(
                      "--spot-x",
                      `${event.clientX - rect.left}px`,
                    );
                    event.currentTarget.style.setProperty(
                      "--spot-y",
                      `${event.clientY - rect.top}px`,
                    );
                  }}
                >
                  <span className="flex min-w-0 items-start gap-3">
                    <Avatar name={member.name} />
                    <span className="min-w-0">
                      <h3 className="text-lg leading-snug text-navy-900">
                        {member.name}
                      </h3>
                      <p className="mt-1 text-sm font-semibold leading-snug text-accent">
                        {member.role}
                      </p>
                    </span>
                  </span>
                  <span className="mt-auto inline-flex items-center gap-1 text-sm font-semibold text-accent">
                    View profile
                    <span aria-hidden="true">→</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ))}

      {selected
        ? createPortal(
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className="fixed inset-0 z-[60] flex items-stretch justify-center bg-navy-950/50 p-2 sm:items-center sm:p-6"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setSelected(null);
              }}
            >
              <div className="flex max-h-full w-full min-h-0 flex-col overflow-hidden rounded-2xl bg-white shadow-[var(--shadow-soft)] sm:max-h-[min(85vh,44rem)] sm:max-w-3xl">
                <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6">
                  <div className="flex min-w-0 items-start gap-3">
                    <Avatar name={selected.name} />
                    <div className="min-w-0">
                      <h2 id={titleId} className="text-3xl text-navy-900">
                        {selected.name}
                      </h2>
                      <p className="mt-1 text-sm font-semibold leading-snug text-accent">
                        {selected.role}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    className="shrink-0 px-3 py-2"
                    data-close-profile
                    onClick={() => setSelected(null)}
                  >
                    Close
                  </Button>
                </div>
                <div
                  role="region"
                  aria-label="Profile details"
                  tabIndex={0}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6"
                >
                  <p className="text-sm leading-relaxed text-slate-600">
                    {selected.summary}
                  </p>
                  <h3 className="mt-6 text-xl text-navy-900">
                    Areas of expertise
                  </h3>
                  <div className="mt-4 grid gap-5 sm:grid-cols-2">
                    {selected.expertise.map((group) => (
                      <div key={group.title}>
                        <h4 className="text-sm font-semibold text-navy-900">
                          {group.title}
                        </h4>
                        <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700">
                          {group.items.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <p className="mt-6 border-t border-slate-200 pt-4 text-sm leading-relaxed text-slate-600">
                    <span className="font-semibold text-navy-900">
                      Professional background:{" "}
                    </span>
                    {selected.background}
                  </p>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
