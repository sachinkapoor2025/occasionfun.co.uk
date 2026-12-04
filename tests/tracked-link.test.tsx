/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TrackedButtonLink, TrackedTextLink } from "../src/components/ui/TrackedLink";
import { bindAnalyticsActions } from "../src/lib/analytics/actions";
import { resetConsentSession, saveConsent } from "../src/lib/consent";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
  bindAnalyticsActions(null);
});

describe("tracked links", () => {
  it("sends one approved action after consent and none in essential-only mode", () => {
    const seen: string[] = [];
    bindAnalyticsActions((action) => {
      seen.push(action);
    });
    render(
      <>
        <TrackedButtonLink href="/contact" action="service_cta">
          Discuss a requirement
        </TrackedButtonLink>
        <TrackedTextLink href="/contact?enquiryType=Public-sector%20procurement" action="service_cta">
          Request via contact
        </TrackedTextLink>
      </>,
    );
    const buttonLink = screen.getByRole("link", { name: "Discuss a requirement" });
    const textLink = screen.getByRole("link", { name: "Request via contact" });
    expect(buttonLink).toHaveAttribute("href", "/contact");
    expect(textLink).toHaveAttribute("href", "/contact?enquiryType=Public-sector%20procurement");
    fireEvent.click(buttonLink);
    fireEvent.click(textLink);
    expect(seen).toEqual([]);
    saveConsent("essential");
    fireEvent.click(buttonLink);
    expect(seen).toEqual([]);
    saveConsent("all");
    fireEvent.click(buttonLink);
    fireEvent.click(textLink);
    expect(seen).toEqual(["service_cta", "service_cta"]);
  });

  it("keeps click handlers inside the client wrapper", () => {
    for (const file of ["CTABanner.tsx", "DocumentList.tsx", "SupplierInfoPanel.tsx"]) {
      const source = readFileSync(path.join(process.cwd(), "src/components/ui", file), "utf8");
      expect(source).not.toContain("onClick");
      expect(source).not.toContain("trackAnalyticsAction");
      expect(source).toContain('action="service_cta"');
      expect(source).not.toContain('"use client"');
    }
  });
});
