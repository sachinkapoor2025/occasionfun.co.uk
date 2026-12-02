"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { trackAnalyticsAction } from "@/lib/analytics/actions";
import type { AnalyticsAction } from "@/lib/analytics/event-core";
import { ButtonLink } from "./Button";

function recordAction(action: AnalyticsAction) {
  try {
    trackAnalyticsAction(action);
  } catch {
    // The link destination stays available when tracking cannot run.
  }
}

export function TrackedButtonLink({
  action,
  href,
  children,
  variant = "primary",
  className = "",
}: {
  action: AnalyticsAction;
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  className?: string;
}) {
  return (
    <ButtonLink href={href} variant={variant} className={className} onClick={() => recordAction(action)}>
      {children}
    </ButtonLink>
  );
}

export function TrackedTextLink({
  action,
  href,
  className,
  children,
}: {
  action: AnalyticsAction;
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={className} onClick={() => recordAction(action)}>
      {children}
    </Link>
  );
}
