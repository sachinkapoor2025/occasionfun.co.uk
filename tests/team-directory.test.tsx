/**
 * @vitest-environment jsdom
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TeamDirectory } from "../src/components/team/TeamDirectory";
import { teamGroups, teamMembers } from "../src/content/team";

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
  document.documentElement.style.overflow = "";
});

function card(name: string) {
  return screen.getByRole("button", { name: new RegExp(name) });
}

describe("team directory", () => {
  it("shows compact cards and keeps full profiles closed", () => {
    render(<TeamDirectory groups={teamGroups} />);

    expect(screen.getByRole("heading", { name: "Technology and website development" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Quality assurance and testing" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Digital marketing and creative" })).toBeInTheDocument();
    expect(screen.getAllByText("View profile")).toHaveLength(teamMembers.length);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Areas of expertise")).not.toBeInTheDocument();

    for (const member of teamMembers) {
      expect(card(member.name)).toBeInTheDocument();
      expect(screen.getByText(member.role)).toBeInTheDocument();
      expect(screen.queryByText(member.summary)).not.toBeInTheDocument();
      expect(screen.queryByText(member.background)).not.toBeInTheDocument();
    }
  });

  it("opens each complete profile and closes it again", () => {
    render(<TeamDirectory groups={teamGroups} />);

    for (const member of teamMembers) {
      fireEvent.click(card(member.name));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAccessibleName(member.name);
      expect(dialog).toHaveTextContent(member.role);
      expect(dialog).toHaveTextContent(member.summary);
      expect(dialog).toHaveTextContent(member.background);
      for (const group of member.expertise) {
        expect(dialog).toHaveTextContent(group.title);
        for (const item of group.items) {
          expect(dialog).toHaveTextContent(item);
        }
      }
      expect(screen.getByRole("region", { name: "Profile details" })).toHaveClass("overflow-y-auto");
      expect(document.body.style.overflow).toBe("hidden");

      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(card(member.name)).toHaveFocus();
      expect(document.body.style.overflow).toBe("");
    }
  });

  it("closes from Escape and the backdrop, and keeps an inside press open", () => {
    render(<TeamDirectory groups={teamGroups} />);
    const nitesh = card("Nitesh Shukla");
    nitesh.focus();
    fireEvent.click(nitesh);

    fireEvent.mouseDown(screen.getByRole("heading", { name: "Nitesh Shukla", level: 2 }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(nitesh).toHaveFocus();

    fireEvent.click(nitesh);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(nitesh).toHaveFocus();
  });

  it("traps tab order inside the dialog", () => {
    render(<TeamDirectory groups={teamGroups} />);
    fireEvent.click(card("Priya Yadav"));
    const close = screen.getByRole("button", { name: "Close" });
    const details = screen.getByRole("region", { name: "Profile details" });
    expect(close).toHaveFocus();

    details.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(close).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(details).toHaveFocus();
  });

  it("keeps the hover lift behind a reduced-motion preference", () => {
    const css = readFileSync(path.resolve("src/app/globals.css"), "utf8");
    const cardCss = css.slice(css.indexOf(".team-profile-card {"));
    expect(cardCss).toContain("prefers-reduced-motion: no-preference");
    expect(cardCss).toContain("translateY(-3px)");
    const beforeMotion = cardCss.split("prefers-reduced-motion: no-preference")[0] ?? "";
    expect(beforeMotion).not.toContain("translateY");
  });
});
