"use client";

import { useId, useRef, useState } from "react";
import { serviceGroups, services } from "@/content/services";
import type { EnquirySubmission } from "@/lib/chatbot/api";
import { followUpQuestions, type EnquiryInterpretation, type SelectedService } from "@/lib/chatbot/enquiry";

type Step = "welcome" | "services" | "requirement" | "review";

const STEPS: Array<{ id: Step; label: string }> = [
  { id: "welcome", label: "Welcome" },
  { id: "services", label: "Services" },
  { id: "requirement", label: "Requirement" },
  { id: "review", label: "Review" },
];

type Contact = {
  name: string;
  email: string;
  phone: string;
  company: string;
};

type Props = {
  contact: Contact;
  submitting: boolean;
  error: string;
  onSubmit: (enquiry: EnquirySubmission) => void;
  onInterpret: (description: string) => Promise<EnquiryInterpretation | null>;
};

export function EnquiryGuide({ contact, submitting, error, onSubmit, onInterpret }: Props) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [category, setCategory] = useState(serviceGroups[0]?.title ?? "");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [customRequirement, setCustomRequirement] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [matches, setMatches] = useState<SelectedService[]>([]);
  const [matchNote, setMatchNote] = useState("");
  const [checking, setChecking] = useState(false);

  const visible = filteredServices(category, query);
  const questions = followUpQuestions(selected, customRequirement || (selected.length === 0 ? description : ""));
  const chosen = selected
    .map((slug) => services.find((service) => service.slug === slug))
    .filter((service): service is (typeof services)[number] => Boolean(service));

  function move(next: Step) {
    setStep(next);
    queueMicrotask(() => headingRef.current?.focus());
  }

  function toggle(slug: string) {
    setSelected((current) => (current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug]));
  }

  async function checkDescription() {
    const text = description.trim();
    if (!text || checking) return;
    setChecking(true);
    setMatchNote("");
    try {
      const interpretation = await onInterpret(text);
      if (!interpretation) {
        setMatchNote("Service matching is unavailable. Your description is unchanged.");
        return;
      }
      if (interpretation.outcome === "ambiguous") {
        setMatches(interpretation.services);
        setMatchNote(interpretation.followUpQuestion ?? "Which of these services should be included?");
        return;
      }
      if (interpretation.outcome === "matched") {
        setSelected((current) => [...new Set([...current, ...interpretation.services.map((service) => service.slug)])]);
        setMatches([]);
        setCustomRequirement("");
        setMatchNote("A published service matches this description. Your wording is unchanged.");
        return;
      }
      setMatches([]);
      setCustomRequirement(text);
      setMatchNote("No published service matches this description. It will be sent as a custom requirement.");
    } finally {
      setChecking(false);
    }
  }

  function submit() {
    if (submitting) return;
    if (chosen.length === 0 && description.trim().length === 0 && customRequirement.trim().length === 0) return;
    onSubmit({
      selectedServices: chosen.map((service) => service.slug),
      requirementDescription: description.trim(),
      customRequirement: customRequirement.trim(),
      followUps: questions.map((question) => ({
        serviceSlug: question.serviceSlug,
        question: question.question,
        answer: answers[question.question] ?? "",
      })),
    });
  }

  return (
    <section aria-labelledby={headingId} className="w-full rounded-lg border border-slate-200 bg-white p-3">
      <ol className="mb-3 flex flex-wrap gap-1" aria-label="Enquiry progress">
        {STEPS.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              className={`rounded-full px-2 py-1 text-xs font-semibold ${step === item.id ? "bg-navy-900 text-white" : "bg-slate-100 text-slate-700"}`}
              aria-current={step === item.id ? "step" : undefined}
              onClick={() => move(item.id)}
            >
              {index + 1}. {item.label}
            </button>
          </li>
        ))}
      </ol>
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-navy-900 outline-none">
        {STEPS.find((item) => item.id === step)?.label}
      </h3>

      {step === "welcome" ? (
        <div className="mt-2 space-y-2 text-sm text-slate-700">
          <p>Tell us what you need. Your contact details are already saved for this enquiry.</p>
          <ContactLines contact={contact} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white" onClick={() => move("services")}>
              Choose services
            </button>
            <button type="button" className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={() => move("requirement")}>
              Describe a requirement
            </button>
          </div>
        </div>
      ) : null}

      {step === "services" ? (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Service categories">
            {serviceGroups.map((group) => (
              <button
                key={group.title}
                type="button"
                aria-pressed={category === group.title}
                className={`rounded-md border px-2 py-1 text-xs font-semibold ${category === group.title ? "border-navy-900 bg-navy-900 text-white" : "border-slate-200 bg-white"}`}
                onClick={() => setCategory(group.title)}
              >
                {group.title}
              </button>
            ))}
          </div>
          <label className="block text-xs font-semibold text-navy-900" htmlFor="service-search">
            Search services
            <input
              id="service-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm font-normal"
            />
          </label>
          <ul className="max-h-36 space-y-1 overflow-y-auto" aria-label="Services">
            {visible.map((service) => (
              <li key={service.slug}>
                <label className="flex items-start gap-2 text-sm text-navy-900">
                  <input type="checkbox" checked={selected.includes(service.slug)} onChange={() => toggle(service.slug)} />
                  <span>
                    {service.shortTitle}
                    <span className="block text-xs font-normal text-slate-600">{service.cardText}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <SelectedChips selected={chosen} onRemove={toggle} onClear={() => setSelected([])} />
          <button type="button" className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white" onClick={() => move("requirement")}>
            Continue
          </button>
        </div>
      ) : null}

      {step === "requirement" ? (
        <div className="mt-2 space-y-2">
          <label className="block text-sm font-semibold text-navy-900" htmlFor="requirement-description">
            What are you looking to achieve?
            <textarea
              id="requirement-description"
              value={description}
              maxLength={2000}
              rows={4}
              onChange={(event) => setDescription(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm font-normal"
            />
          </label>
          <button type="button" className="text-sm font-semibold text-accent disabled:opacity-60" disabled={checking || description.trim().length === 0} onClick={() => void checkDescription()}>
            {checking ? "Checking services…" : "Check against published services"}
          </button>
          {matchNote ? <p className="text-sm text-slate-700">{matchNote}</p> : null}
          {matches.length > 0 ? (
            <div className="space-y-1">
              {matches.map((service) => (
                <label key={service.slug} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selected.includes(service.slug)} onChange={() => toggle(service.slug)} />
                  {service.title}
                </label>
              ))}
            </div>
          ) : null}
          <SelectedChips selected={chosen} onRemove={toggle} onClear={() => setSelected([])} />
          {questions.map((question) => (
            <label key={question.question} className="block text-sm font-semibold text-navy-900">
              {question.question}
              <textarea
                value={answers[question.question] ?? ""}
                maxLength={1000}
                rows={2}
                onChange={(event) => setAnswers((current) => ({ ...current, [question.question]: event.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm font-normal"
              />
            </label>
          ))}
          <button type="button" className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white" onClick={() => move("review")}>
            Review enquiry
          </button>
        </div>
      ) : null}

      {step === "review" ? (
        <div className="mt-2 space-y-2 text-sm text-slate-700">
          <ContactLines contact={contact} />
          <p>Services {chosen.length > 0 ? chosen.map((service) => service.title).join(", ") : "Not provided"}</p>
          <p className="whitespace-pre-wrap">Description {description.trim() || "Not provided"}</p>
          <p className="whitespace-pre-wrap">Custom requirement {customRequirement.trim() || "Not provided"}</p>
          {questions.map((question) => (
            <p key={question.question}>
              {question.question} {(answers[question.question] ?? "").trim() || "Not provided"}
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={() => move("services")}>
              Edit services
            </button>
            <button type="button" className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={() => move("requirement")}>
              Edit description
            </button>
            <button
              type="button"
              className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
              disabled={submitting || (chosen.length === 0 && description.trim().length === 0 && customRequirement.trim().length === 0)}
              onClick={submit}
            >
              {submitting ? "Submitting enquiry…" : "Submit enquiry"}
            </button>
          </div>
          {error ? (
            <p role="alert" className="font-semibold text-error">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ContactLines({ contact }: { contact: Contact }) {
  return (
    <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
      <div>Name {contact.name.trim() || "Not provided"}</div>
      <div>Email {contact.email.trim() || "Not provided"}</div>
      <div>Phone {contact.phone.trim() || "Not provided"}</div>
      <div>Company {contact.company.trim() || "Not provided"}</div>
    </dl>
  );
}

function SelectedChips({
  selected,
  onRemove,
  onClear,
}: {
  selected: Array<{ slug: string; shortTitle: string }>;
  onRemove: (slug: string) => void;
  onClear: () => void;
}) {
  if (selected.length === 0) return <p className="text-xs text-slate-600">No services selected.</p>;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {selected.map((service) => (
        <button key={service.slug} type="button" className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold" onClick={() => onRemove(service.slug)}>
          {service.shortTitle} Remove
        </button>
      ))}
      <button type="button" className="text-xs font-semibold text-accent" onClick={onClear}>
        Clear selection
      </button>
    </div>
  );
}

function filteredServices(category: string, query: string) {
  const group = serviceGroups.find((item) => item.title === category);
  const pool = services.filter((service) => group?.slugs.includes(service.slug));
  const needle = query.trim().toLowerCase();
  if (!needle) return pool;
  return pool.filter((service) =>
    [service.title, service.shortTitle, service.cardText, service.introduction, ...service.covers].join(" ").toLowerCase().includes(needle),
  );
}
