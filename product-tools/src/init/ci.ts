// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { GitHubActionsSourceConfig, Platform } from "../config/config.js";
import { planBlock, type BlockPlan, type BlockSpec } from "./blocks.js";

export const CI_SYSTEMS = ["github-actions", "azure-pipelines"] as const;
export type CiSystem = (typeof CI_SYSTEMS)[number];

type CiDetails = {
  /** The pipeline file init writes. */
  file: string;
  template: string;
  /** The name of the block that is the whole pipeline file. */
  block: string;
  label: string;
  /** The agent each platform's tests run on. */
  agents: Record<Platform, string>;
};

export const CI: Record<CiSystem, CiDetails> = {
  "github-actions": {
    file: ".github/workflows/product-factory.yml",
    template: "github-actions.yml",
    block: "github-actions-workflow",
    label: "GitHub Actions workflow",
    agents: { linux: "ubuntu-latest", windows: "windows-latest", macos: "macos-latest" },
  },
  "azure-pipelines": {
    file: "azure-pipelines.yml",
    template: "azure-pipelines.yml",
    block: "azure-pipeline",
    label: "Azure Pipelines pipeline",
    agents: { linux: "ubuntu-latest", windows: "windows-latest", macos: "macOS-latest" },
  },
};

/** The test result source for the workflow init writes, apart from the repository. */
export const GITHUB_SOURCE_SETTINGS = { name: "github", type: "github-actions", workflow: "product-factory.yml", artifact: "test-events", tokenVariable: "GITHUB_TOKEN" } as const;

export type PipelineContext = {
  ci: CiSystem;
  platforms: Platform[];
  defaultBranch: string;
  testEvents: string;
  checkCommand: string;
  hasPackageJson: boolean;
  hasPackageLock: boolean;
};

/** The values the pipeline template's placeholders take. */
export function pipelineValues(context: PipelineContext): Record<string, string> {
  const platforms: Platform[] = context.platforms.length > 0 ? context.platforms : ["linux"];
  const agents = platforms.map((platform) => CI[context.ci].agents[platform]);
  const common = { defaultBranch: context.defaultBranch, testEvents: context.testEvents, checkCommand: context.checkCommand };
  const install = context.hasPackageLock ? "npm ci" : "npm install";
  const replaceMessage = `Replace the Run tests step in ${CI[context.ci].file} with the command that runs your tests.`;

  if (context.ci === "github-actions") {
    const node = ["      - name: Setup Node.js", "        uses: actions/setup-node@v7", "        with:", "          node-version: 24", ...(context.hasPackageLock ? ["          cache: npm"] : [])];
    const installStep = ["      - name: Install dependencies", `        run: ${install}`];
    const testSteps = context.hasPackageJson
      ? [...node, ...installStep, "      - name: Run tests", "        run: npm test"]
      : ["      - name: Run tests", "        # Replace this step with the command that runs your tests.", "        run: |", `          echo "${replaceMessage}" >&2`, "          exit 1"];
    return { ...common, runners: agents.join(", "), testSteps: testSteps.join("\n"), checkSteps: [...node, ...(context.hasPackageJson ? installStep : [])].join("\n") };
  }

  const node = ["      - task: UseNode@1", "        inputs:", "          version: 24.x"];
  const installStep = [`      - script: ${install}`, "        displayName: Install dependencies"];
  const testSteps = context.hasPackageJson
    ? [...node, ...installStep, "      - script: npm test", "        displayName: Run tests"]
    : ["      # Replace this step with the command that runs your tests.", "      - bash: |", `          echo "${replaceMessage}" >&2`, "          exit 1", "        displayName: Run tests"];
  const matrix = platforms.flatMap((platform) => [`        ${platform}:`, `          imageName: ${CI[context.ci].agents[platform]}`]);
  return { ...common, matrix: matrix.join("\n"), testSteps: testSteps.join("\n"), checkSteps: [...node, ...(context.hasPackageJson ? installStep : [])].join("\n") };
}

export type PipelinePlan = {
  /** Whether the file is Product Factory's: new, or holding its block. */
  ours: boolean;
  block: BlockPlan | null;
};

/** Works out how to write the pipeline file. A file with that name that is not Product Factory's is never changed. */
export async function planPipeline(root: string, ci: CiSystem, spec: BlockSpec, options: { replaceEdited?: boolean; newFileEol: "\n" | "\r\n" }): Promise<PipelinePlan> {
  const file = path.join(root, CI[ci].file);
  if (!existsSync(file)) {
    return { ours: true, block: planBlock(null, spec, options) };
  }
  const existing = await readFile(file, "utf8");
  if (!existing.includes(`BEGIN product-factory ${spec.name}`) && !existing.includes(`END product-factory ${spec.name}`)) {
    return { ours: false, block: null };
  }
  return { ours: true, block: planBlock(existing, spec, options) };
}

/** What to add by hand to a pipeline file init left alone, so it runs the checks and keeps the test results. */
export function existingPipelineNote(ci: CiSystem, checkCommand: string): string {
  const file = CI[ci].file;
  return ci === "github-actions"
    ? `${file} already exists and is not Product Factory's, so init left it as it is. To check pull requests, add a job that runs ` +
        `${checkCommand} --base "origin/\${{ github.base_ref }}" after a checkout with fetch-depth: 0. To keep the test results for fetch-test-results, ` +
        "upload each platform's test-events folder with actions/upload-artifact as an artifact named test-events-${{ runner.os }}."
    : `${file} already exists and is not Product Factory's, so init left it as it is. To check pull requests, add a step that runs ` +
        `${checkCommand} --base "origin/\${SYSTEM_PULLREQUEST_TARGETBRANCH#refs/heads/}" after a checkout with fetchDepth: 0. To keep the test results, ` +
        "publish each platform's test-events folder with PublishPipelineArtifact as an artifact named test-events-$(Agent.OS).";
}

/** The GitHub repository, as owner/name, that a remote address points at, or undefined when it is not on github.com. */
export function githubRepository(url: string): string | undefined {
  const match = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return match ? `${match[1]}/${match[2]}` : undefined;
}

/** The github-actions source for the workflow init writes, or why it cannot be worked out. */
export function githubSource(root: string): { source: GitHubActionsSourceConfig } | { reason: string } {
  const url = git(root, ["remote", "get-url", "origin"]);
  if (url === undefined) {
    return { reason: "the repository has no origin remote" };
  }
  const repository = githubRepository(url);
  return repository === undefined ? { reason: `the origin remote, ${url}, is not on GitHub` } : { source: { name: GITHUB_SOURCE_SETTINGS.name, type: GITHUB_SOURCE_SETTINGS.type, repository, workflow: GITHUB_SOURCE_SETTINGS.workflow, artifact: GITHUB_SOURCE_SETTINGS.artifact, tokenVariable: GITHUB_SOURCE_SETTINGS.tokenVariable } };
}

/** The branch pushes are checked on: the origin remote's default branch, else main or master, else the current branch. */
export function defaultBranch(root: string): string {
  const remoteHead = git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (remoteHead?.startsWith("origin/")) {
    return remoteHead.slice("origin/".length);
  }
  for (const branch of ["main", "master"]) {
    if (git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]) !== undefined) {
      return branch;
    }
  }
  return git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]) ?? "main";
}

function git(root: string, args: string[]): string | undefined {
  try {
    const output = execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return output.length > 0 ? output : undefined;
  } catch {
    return undefined;
  }
}
