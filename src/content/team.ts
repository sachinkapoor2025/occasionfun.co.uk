export type ExpertiseGroup = {
  title: string;
  items: readonly string[];
};

export type TeamMember = {
  name: string;
  /** Distinctive name used when a visitor asks about this person. */
  matchName: string;
  role: string;
  summary: string;
  expertise: readonly ExpertiseGroup[];
  background: string;
};

export type TeamGroup = {
  id: string;
  title: string;
  members: readonly TeamMember[];
};

export const teamGroups: readonly TeamGroup[] = [
  {
    id: "technology",
    title: "Technology and website development",
    members: [
      {
        name: "Nitesh Shukla",
        matchName: "nitesh",
        role: "Full Stack Developer",
        summary:
          "Nitesh works across frontend and backend development, building and maintaining web applications and digital platforms.",
        expertise: [
          {
            title: "Frontend Development",
            items: [
              "React.js, Next.js and TypeScript",
              "HTML5, CSS3 and Tailwind CSS",
              "Responsive UI development and reusable components",
            ],
          },
          {
            title: "Backend Development",
            items: [
              "Node.js and Express.js",
              "REST API development and integration",
              "Authentication, authorisation and RBAC",
            ],
          },
          {
            title: "Databases",
            items: ["MongoDB", "Amazon DynamoDB", "PostgreSQL", "MySQL"],
          },
          {
            title: "AI Integration",
            items: [
              "OpenAI API integration",
              "AI-powered chatbots",
              "LLM-based structured data extraction",
            ],
          },
          {
            title: "Cloud & DevOps",
            items: [
              "AWS Lambda, API Gateway and Amplify",
              "Amazon S3 and CloudFront",
              "AWS IAM and SAM",
              "GitHub Actions and CI/CD",
              "Docker and CloudWatch",
            ],
          },
        ],
        background: "More than one year of professional experience.",
      },
      {
        name: "Nitin Bhatt",
        matchName: "nitin",
        role: "Full Stack AI Software Engineer",
        summary:
          "Nitin works across full-stack software development, AI-powered applications and database technologies. His technical work includes developing web applications, integrating AI capabilities and working with different database architectures.",
        expertise: [
          {
            title: "Frontend Development",
            items: [
              "React.js and Next.js",
              "JavaScript and TypeScript",
              "HTML5, CSS3 and Tailwind CSS",
            ],
          },
          {
            title: "Backend Development",
            items: [
              "Node.js and Express.js",
              "REST API development and integration",
              "Backend application development",
            ],
          },
          {
            title: "SQL Databases",
            items: ["PostgreSQL", "MySQL"],
          },
          {
            title: "NoSQL Databases",
            items: ["Redis", "MongoDB", "Amazon DynamoDB"],
          },
          {
            title: "Vector & Graph Databases",
            items: ["Pinecone – vector database", "Neo4j – graph database"],
          },
          {
            title: "AI & Generative AI",
            items: [
              "OpenAI, Claude and Gemini APIs",
              "Large Language Model integration",
              "Retrieval-Augmented Generation (RAG)",
              "AI agents and prompt engineering",
            ],
          },
          {
            title: "Cloud & DevOps",
            items: [
              "AWS Lambda, Amplify and API Gateway",
              "Amazon S3 and CloudFront",
              "Amazon Cognito and IAM",
              "AWS SAM and Docker",
              "GitHub Actions and CI/CD",
              "CloudWatch and CloudTrail",
            ],
          },
        ],
        background: "More than one year of professional experience.",
      },
      {
        name: "Gungun",
        matchName: "gungun",
        role: "Web Developer | WordPress & E-commerce",
        summary:
          "Gungun works on website development and maintenance, with a focus on e-commerce platforms, WordPress websites and business websites. Her work includes implementing website updates, maintaining functionality, testing user journeys and resolving technical issues.",
        expertise: [
          {
            title: "Website Development",
            items: [
              "HTML, CSS and JavaScript",
              "Next.js",
              "Responsive website development",
              "Frontend and backend functionality",
            ],
          },
          {
            title: "WordPress & E-commerce",
            items: [
              "WordPress development",
              "WooCommerce",
              "E-commerce website management",
              "Product and content management",
            ],
          },
          {
            title: "Quality & Maintenance",
            items: [
              "Frontend and backend testing",
              "Website functionality testing",
              "Bug fixing and troubleshooting",
              "Live website maintenance",
            ],
          },
          {
            title: "SEO & Website Optimisation",
            items: [
              "On-page SEO",
              "Website optimisation",
              "Google Analytics and Search Console",
            ],
          },
          {
            title: "Cloud & Development Tools",
            items: [
              "AWS S3, CloudFront and Lambda",
              "GitHub",
              "VS Code and Cursor",
            ],
          },
        ],
        background: "One year of professional experience in web development.",
      },
    ],
  },
  {
    id: "quality",
    title: "Quality assurance and testing",
    members: [
      {
        name: "Priya Yadav",
        matchName: "priya",
        role: "Senior Software QA Analyst",
        summary:
          "Priya specialises in software quality assurance, with extensive experience in manual and functional testing across web and mobile applications. Her work focuses on test planning, test execution, defect management and ensuring application reliability.",
        expertise: [
          {
            title: "Manual & Functional Testing",
            items: [
              "Manual testing",
              "Functional testing",
              "Smoke and sanity testing",
              "Integration and system testing",
              "Regression testing",
            ],
          },
          {
            title: "Web & Mobile Testing",
            items: [
              "Web application testing",
              "Android and iOS application testing",
              "End-to-end application testing",
            ],
          },
          {
            title: "API & Database Testing",
            items: [
              "API testing using Postman",
              "Basic SQL and database testing",
              "API test scenario validation",
            ],
          },
          {
            title: "Test Management",
            items: [
              "Test case and test scenario preparation",
              "Test script preparation",
              "Defect identification and reporting",
              "Bug lifecycle management",
              "Jira and Mantis",
            ],
          },
          {
            title: "Automation & Methodologies",
            items: [
              "Selenium WebDriver",
              "Playwright",
              "Basic Java",
              "Automation testing",
              "Software Testing Life Cycle (STLC)",
              "Agile methodologies",
            ],
          },
        ],
        background:
          "More than 7.5 years of software quality assurance and testing experience.",
      },
      {
        name: "Mohammad Ashaz",
        matchName: "ashaz",
        role: "QA Tester & Frontend Developer",
        summary:
          "Ashaz primarily focuses on software testing and quality assurance, with additional capabilities in frontend development. He contributes to application quality by testing functionality, validating responsive interfaces, identifying defects and supporting frontend implementation.",
        expertise: [
          {
            title: "Software Testing & QA",
            items: [
              "Manual QA testing",
              "Functional testing",
              "End-to-end testing",
              "Responsive website testing",
              "Bug identification and reproduction",
              "Fix verification and browser-based quality checks",
            ],
          },
          {
            title: "Frontend Development",
            items: [
              "HTML5 and CSS3",
              "JavaScript and TypeScript",
              "React.js and Next.js",
              "Astro",
              "Tailwind CSS",
            ],
          },
          {
            title: "Motion & Interactive Development",
            items: [
              "GSAP and ScrollTrigger",
              "Lenis",
              "Three.js",
              "React Three Fiber",
            ],
          },
          {
            title: "Testing Tools & Workflow",
            items: ["Playwright", "Manual testing workflows", "Git and GitHub"],
          },
        ],
        background:
          "One year of freelance frontend development project experience, alongside his current QA responsibilities.",
      },
    ],
  },
  {
    id: "marketing",
    title: "Digital marketing and creative",
    members: [
      {
        name: "Akash Yadav",
        matchName: "akash",
        role: "SEO Manager | Digital Growth & Strategy",
        summary:
          "Akash works on SEO strategy and digital growth, focusing on improving organic search visibility, website performance and search engine rankings. His background also includes managing SEO teams, developing optimisation roadmaps and coordinating digital marketing activities.",
        expertise: [
          {
            title: "SEO Strategy & Management",
            items: [
              "SEO strategy planning and execution",
              "On-page and off-page SEO",
              "Technical SEO",
              "SEO roadmap development",
              "Team leadership and training",
            ],
          },
          {
            title: "Research & Optimisation",
            items: [
              "Keyword and competitor research",
              "Website architecture optimisation",
              "Technical website improvements",
              "High-quality link building",
              "Content strategy and optimisation",
            ],
          },
          {
            title: "Analytics & Performance",
            items: [
              "Google Analytics",
              "Google Search Console",
              "SEO performance tracking",
              "Organic traffic analysis",
              "Performance reporting",
            ],
          },
          {
            title: "SEO Tools & Platforms",
            items: [
              "SEMrush",
              "Ahrefs",
              "Moz",
              "Ubersuggest",
              "WordPress and Shopify",
            ],
          },
          {
            title: "Digital Growth & Collaboration",
            items: [
              "Data-driven decision making",
              "Marketing and sales alignment",
              "Cross-department collaboration",
              "SEO team coordination",
            ],
          },
        ],
        background:
          "His CV documents SEO management experience at Onlive Server from November 2021 to December 2025.",
      },
      {
        name: "Ankit Verma",
        matchName: "ankit",
        role: "Digital Marketing & Creative Specialist",
        summary:
          "Ankit works across digital marketing, AI-assisted video creation and frontend development. His multidisciplinary background combines SEO execution, social media content activities, promotional video production and website interface development.",
        expertise: [
          {
            title: "SEO & Digital Marketing",
            items: [
              "Off-page SEO",
              "Backlink building",
              "Keyword-focused content",
              "Blog and directory submissions",
              "Profile creation and classified listings",
              "Social media publishing",
            ],
          },
          {
            title: "AI Video & Creative Production",
            items: [
              "AI-assisted promotional video creation",
              "Short-form video concepts",
              "Reels and Shorts content",
              "Prompt writing",
              "Visual storytelling",
              "Animated-style creative concepts",
            ],
          },
          {
            title: "Frontend Development",
            items: [
              "React.js",
              "Frontend UI development",
              "Reusable UI components",
              "Website layouts",
              "Responsive interface implementation",
            ],
          },
          {
            title: "Content & Social Platforms",
            items: [
              "SEO content preparation",
              "Instagram",
              "Facebook",
              "LinkedIn",
            ],
          },
        ],
        background:
          "His CV describes one year of SEO experience, two years of AI video creation and one year of frontend development experience.",
      },
    ],
  },
] as const;

export const collectiveExpertise = [
  "Full-stack software development",
  "Website and e-commerce development",
  "Software quality assurance",
  "Manual and functional testing",
  "AI integration and creative production",
  "SEO and organic digital growth",
  "Website maintenance and optimisation",
  "Cloud infrastructure and deployment",
] as const;

export const teamMembers: readonly TeamMember[] = teamGroups.flatMap(
  (group) => group.members,
);

export function findTeamMember(text: string): TeamMember | undefined {
  const normalised = text.toLowerCase();
  return teamMembers.find(
    (member) =>
      normalised.includes(member.name.toLowerCase()) ||
      new RegExp(`\\b${member.matchName}\\b`).test(normalised),
  );
}
