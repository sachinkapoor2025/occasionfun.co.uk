/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnquiryGuide } from "../src/components/chat/EnquiryGuide";

const contact = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "+44 7700 900123",
  company: "Analytical Engines",
};

afterEach(() => {
  cleanup();
});

function renderGuide(onSubmit = vi.fn(), onInterpret = vi.fn(async () => null)) {
  render(<EnquiryGuide contact={contact} submitting={false} error="" onSubmit={onSubmit} onInterpret={onInterpret} />);
  return { onSubmit, onInterpret };
}

describe("guided enquiry builder", () => {
  it("reuses the collected contact details and does not ask for them again", () => {
    renderGuide();
    expect(screen.getByText(/Ada Lovelace/)).toBeInTheDocument();
    expect(screen.getByText(/ada@example.com/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
  });

  it("selects services from more than one category and keeps them when the category changes", () => {
    renderGuide();
    fireEvent.click(screen.getByRole("button", { name: "Choose services" }));
    fireEvent.click(screen.getByRole("button", { name: "Cloud, Infrastructure and DevOps" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Cloud & DevOps/ }));
    fireEvent.click(screen.getByRole("button", { name: "AI, Data and Automation" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /AI solutions/ }));
    expect(screen.getByRole("button", { name: /Cloud & DevOps Remove/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /AI solutions Remove/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /AI solutions Remove/ }));
    expect(screen.queryByRole("button", { name: /AI solutions Remove/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cloud & DevOps Remove/ })).toBeInTheDocument();
  });

  it("filters the current category and submits the original description once", () => {
    const { onSubmit } = renderGuide();
    fireEvent.click(screen.getByRole("button", { name: "Choose services" }));
    fireEvent.change(screen.getByLabelText("Search services"), { target: { value: "pipeline" } });
    expect(screen.queryByRole("checkbox", { name: /Data engineering/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "AI, Data and Automation" }));
    fireEvent.change(screen.getByLabelText("Search services"), { target: { value: "pipeline" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Data engineering/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("What are you looking to achieve?"), {
      target: { value: "A corporate site for the existing brand." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review enquiry" }));
    expect(screen.getByText(/A corporate site for the existing brand./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    fireEvent.change(screen.getByLabelText("What are you looking to achieve?"), {
      target: { value: "A corporate site with a news section." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review enquiry" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit enquiry" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].requirementDescription).toBe("A corporate site with a news section.");
    expect(onSubmit.mock.calls[0]?.[0].selectedServices).toEqual(["data-engineering"]);
  });

  it("disables submit while the enquiry is being sent", () => {
    render(
      <EnquiryGuide contact={contact} submitting error="" onSubmit={vi.fn()} onInterpret={async () => null} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Describe a requirement" }));
    fireEvent.change(screen.getByLabelText("What are you looking to achieve?"), { target: { value: "A private network review." } });
    fireEvent.click(screen.getByRole("button", { name: "Review enquiry" }));
    expect(screen.getByRole("button", { name: "Submitting enquiry…" })).toBeDisabled();
  });

  it("keeps the draft when submission reports a failure", () => {
    render(
      <EnquiryGuide
        contact={contact}
        submitting={false}
        error="The enquiry was not submitted. Your draft is still here."
        onSubmit={vi.fn()}
        onInterpret={async () => null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Describe a requirement" }));
    fireEvent.change(screen.getByLabelText("What are you looking to achieve?"), { target: { value: "A private network review." } });
    fireEvent.click(screen.getByRole("button", { name: "Review enquiry" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/not submitted/i);
    expect(screen.getByText(/A private network review./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit enquiry" })).toBeEnabled();
  });

  it("does not place the service catalogue in chat quick replies", () => {
    const widget = readFileSync(path.join(process.cwd(), "src/components/chat/EnquiryChat.tsx"), "utf8");
    const guide = readFileSync(path.join(process.cwd(), "src/components/chat/EnquiryGuide.tsx"), "utf8");
    expect(widget).not.toContain("quickRepliesFor");
    expect(widget).not.toContain("Suggested replies");
    expect(guide).toContain("overflow-y-auto");
    expect(guide).toContain("flex-wrap");
  });
});
