// Online user manual and field playbooks (.claude/skills/e2e-playbook/references/registry-pattern.md).
// Data only: app/manual and app/playbooks render it, guides.test.ts checks every link against src/app.

/** One step of a menu path. `to` is a real route; steps that need an id (a drawing, a quote) have none. */
export type ScreenLink = { label: string; to?: string };

export type DatasetId =
  | "apartment84"
  | "office150"
  | "officeBefore"
  | "officeAfter"
  | "factoryBefore"
  | "factoryAcAfter"
  | "factoryCleanroomAfter"
  | "house2f"
  | "housePlanImage"
  | "housePlanTraced"
  | "officePlanPdf"
  | "officePlanTraced"
  | "electronicsCase"
  | "spurGear";

export type Dataset = {
  id: DatasetId;
  label: string;
  fileName: string;
  note: string;
  /** A binary file (an image, a DXF in a Korean code page): its module holds base64, downloaded as this type. */
  mime?: string;
};

export type ManualTopic = {
  id: string;
  title: string;
  purpose: string;
  path: ScreenLink[];
  steps: string[];
  terms: { term: string; meaning: string }[];
  knowledge: string[];
};

export type PlaybookScenario = {
  id: string;
  question: string;
  path: ScreenLink[];
  datasets: DatasetId[];
  data?: string;
  setup?: string;
  steps: string[];
  check: string;
  meaning: string;
  decision: string;
  tips: string[];
};

/** One row of "the same job in other CAD tools": where users of those tools look, and the AX-CAD screen. */
export type CrosswalkRow = {
  task: string;
  autocad: string;
  fusion: string;
  nx: string;
  solidworks: string;
  screen: ScreenLink;
  use: string;
};

export type PlaybookChapter = { id: string; title: string; intro: string; scenarios: PlaybookScenario[] };

export type Playbook = {
  id: string;
  code: string;
  title: string;
  summary: string;
  audience: string;
  chapters: PlaybookChapter[];
  crosswalk?: CrosswalkRow[];
  sources: { title: string; note: string; url?: string }[];
};
