import { describe, expect, it, vi } from "vitest";
import { acceptEnquiry, interpretRequirement, matchCatalogue } from "../src/lib/chatbot/enquiry";

describe("catalogue enquiry matching", () => {
  it("uses an exact service name without calling a model", async () => {
    const complete = vi.fn();
    const result = await interpretRequirement("Cloud, AWS and DevOps", complete);
    expect(result.outcome).toBe("matched");
    expect(result.services.map((service) => service.slug)).toEqual(["cloud-aws-devops"]);
    expect(complete).not.toHaveBeenCalled();
  });

  it("matches a related description and asks when more than one service fits", () => {
    expect(matchCatalogue("We need a data pipeline").services.map((service) => service.slug)).toEqual(["data-engineering"]);
    const ambiguous = matchCatalogue("We need cloud migration and a wordpress website");
    expect(ambiguous.outcome).toBe("ambiguous");
    expect(ambiguous.services.map((service) => service.slug).sort()).toEqual(["cloud-aws-devops", "wordpress-web"]);
    expect(ambiguous.clarificationNeeded).toBe(true);
  });

  it("keeps an unmatched description as a custom requirement", async () => {
    const result = await interpretRequirement("We need catering for a spaceship");
    expect(result.outcome).toBe("custom");
    expect(result.services).toEqual([]);
    expect(result.customRequirement).toBe("We need catering for a spaceship");
  });

  it("drops an invented model slug and keeps the original description", async () => {
    const result = await interpretRequirement("Something outside the catalogue", async () =>
      JSON.stringify({ slugs: ["invented-service"], clarificationNeeded: false, followUpQuestion: "The price is £10." }),
    );
    expect(result.outcome).toBe("custom");
    expect(result.customRequirement).toBe("Something outside the catalogue");
    expect(result.services).toEqual([]);
  });

  it("accepts one catalogue slug returned by the model", async () => {
    const result = await interpretRequirement("A requirement the keywords do not name", async () =>
      JSON.stringify({ slugs: ["managed-services"], clarificationNeeded: false, followUpQuestion: "Which locations are in scope?" }),
    );
    expect(result.outcome).toBe("matched");
    expect(result.services[0]?.slug).toBe("managed-services");
    expect(result.services[0]?.title).toBe("IT managed services and support");
    expect(result.customRequirement).toBeNull();
  });

  it("rejects an unknown slug, a visitor id, and an empty enquiry", () => {
    expect(
      acceptEnquiry(
        { selectedServices: ["not-real"], requirementDescription: "Work", customRequirement: "", followUps: [] },
        "2026-12-02T12:00:00.000Z",
      ),
    ).toBeNull();
    expect(
      acceptEnquiry(
        {
          selectedServices: ["software-development"],
          requirementDescription: "An application",
          customRequirement: "",
          followUps: [],
          visitorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        },
        "2026-12-02T12:00:00.000Z",
      ),
    ).toBeNull();
    const accepted = acceptEnquiry(
      {
        selectedServices: ["software-development"],
        requirementDescription: "An application",
        customRequirement: "",
        followUps: [],
      },
      "2026-12-02T12:00:00.000Z",
    );
    expect(accepted?.selectedServices).toEqual([
      { slug: "software-development", title: "Software and application development" },
    ]);
    expect(accepted?.enquiryStatus).toBe("submitted");
  });
});
