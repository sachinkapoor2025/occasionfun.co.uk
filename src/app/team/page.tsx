import { TeamDirectory } from "@/components/team/TeamDirectory";
import { CTABanner } from "@/components/ui/CTABanner";
import { PageHeader } from "@/components/ui/PageHeader";
import { Section } from "@/components/ui/Section";
import { collectiveExpertise, teamGroups } from "@/content/team";
import { createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata({
  title: "Our team",
  description:
    "The people behind OccasionFun work across software development, quality assurance, digital marketing, creative production and website management.",
  path: "/team",
});

export default function TeamPage() {
  return (
    <>
      <PageHeader
        title="Our team"
        description="The people behind OccasionFun bring together expertise in software development, quality assurance, digital marketing, creative production and website management. The team combines technical skills and practical experience to develop, maintain and improve digital experiences for customers."
      />

      <TeamDirectory groups={teamGroups} />

      <Section
        tone="muted"
        title="Our collective expertise"
        description="Together, the team covers the work below. A professional background describes experience. It is not a certificate, and it does not by itself confirm eligibility for a tender."
      >
        <ul className="grid gap-3 sm:grid-cols-2">
          {collectiveExpertise.map((item) => (
            <li
              key={item}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-navy-900"
            >
              {item}
            </li>
          ))}
        </ul>
        <p className="mt-8 max-w-3xl text-sm leading-relaxed text-slate-600">
          At OccasionFun, these capabilities are brought together to support
          the development, quality and growth of digital platforms.
        </p>
      </Section>

      <CTABanner
        title="Discuss a project"
        description="Share the opportunity or the requirement. OccasionFun will coordinate the conversation."
        primaryHref="/contact"
        primaryLabel="Discuss a project"
        secondaryHref="/about"
        secondaryLabel="About OccasionFun"
      />
    </>
  );
}
