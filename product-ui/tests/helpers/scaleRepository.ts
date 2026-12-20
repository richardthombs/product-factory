import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";

export type ScaleRepository = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string; commits: string[] };

/**
 * A temporary Git repository of realistic size, built quickly by writing event
 * files directly: a product, three capabilities, and features that each have a
 * requirement, an acceptance criterion and a test, so that there are `events`
 * events in all. They are committed over `commits` commits, and a test run
 * recorded on each commit reports every test as passed.
 */
export async function createScaleRepository(options: { events: number; commits: number }): Promise<ScaleRepository> {
  const root = await mkdtemp(path.join(os.tmpdir(), "projection-scale-"));
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  const testEventsDir = path.join(root, "test-events");
  const git = (args: string[], input?: string) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).trim();
  git(["init", "--quiet", "--initial-branch=main"]);

  const files: Array<{ file: string; body: object }> = [];
  const start = Date.parse("2026-06-01T00:00:00Z");
  const add = (type: string, payload: object) => {
    const sequence = files.length + 1;
    const id = `EVT-20260601-${String(sequence).padStart(4, "0")}`;
    const slug = type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
    files.push({
      file: path.join(eventsRoot, "2026", "06", "01", `${id}-${slug}.yaml`),
      body: { id, type, occurred_at: new Date(start + sequence * 1000).toISOString(), actor: { type: "agent", id: "test" }, payload },
    });
  };
  add("ProductCreated", { product_id: "PROD-001", name: "Large product", description: "A product of realistic size." });
  for (let capability = 1; capability <= 3; capability += 1) {
    add("CapabilityAdded", { capability_id: `CAP-00${capability}`, name: `Capability ${capability}`, description: "Capability." });
  }
  const tests: string[] = [];
  for (let unit = 1; files.length + 4 <= options.events; unit += 1) {
    const n = String(unit).padStart(3, "0");
    add("FeatureAdded", { feature_id: `FEAT-${n}`, capability_id: `CAP-00${(unit % 3) + 1}`, name: `Feature ${unit}`, description: "Feature." });
    add("RequirementAdded", { requirement_id: `REQ-${n}`, feature_id: `FEAT-${n}`, description: `The system shall do thing ${unit}.` });
    add("AcceptanceCriterionAdded", { acceptance_criterion_id: `AC-${n}`, requirement_id: `REQ-${n}`, text: `Given ${unit}, when it runs, then it works.` });
    add("TestCreated", { test_id: `TEST-${n}`, acceptance_criterion_id: `AC-${n}`, description: `Run thing ${unit}.` });
    tests.push(`TEST-${n}`);
  }

  await mkdir(path.join(eventsRoot, "2026", "06", "01"), { recursive: true });
  await mkdir(testEventsDir, { recursive: true });
  // Every commit is made in one git fast-import, which is far quicker than a git add and git commit for each.
  const perCommit = Math.ceil(files.length / options.commits);
  const stream: string[] = [];
  const data = (text: string) => `data ${Buffer.byteLength(text, "utf8")}\n${text}\n`;
  for (let index = 0; index < options.commits; index += 1) {
    const batch = files.slice(index * perCommit, (index + 1) * perCommit);
    const contents = batch.map(({ file, body }) => ({ file, text: YAML.stringify(body) }));
    await Promise.all(contents.map(({ file, text }) => writeFile(file, text, "utf8")));
    stream.push(`commit refs/heads/main\nmark :${index + 1}\ncommitter t <t@example.com> ${1_780_000_000 + index * 60} +0000\n${data(`events ${index + 1}`)}`);
    if (index > 0) {
      stream.push(`from :${index}\n`);
    }
    for (const { file, text } of contents) {
      stream.push(`M 100644 inline ${path.relative(root, file).replaceAll("\\", "/")}\n${data(text)}`);
    }
  }
  const marks = path.join(root, ".git", "scale-marks");
  git(["fast-import", "--quiet", `--export-marks=${marks}`], stream.join(""));
  // Make the index match HEAD; the working tree already holds the same files.
  git(["reset", "--quiet"]);
  const marked = new Map((await readFile(marks, "utf8")).trim().split("\n").map((line) => line.split(" ") as [string, string]));
  const commits = Array.from({ length: options.commits }, (_, index) => marked.get(`:${index + 1}`)!);

  await Promise.all(
    commits.map((commit, index) => {
      let sequence = 0;
      const runId = `run-${String(index + 1).padStart(2, "0")}`;
      const line = (body: object) => JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date(start + 86_400_000 + index * 60_000 + sequence).toISOString(), ...body });
      const lines = [line({ type: "run_started", commit, branch: "main", dirty: false, source: "local" })];
      for (const testId of tests) {
        lines.push(line({ type: "test_started", test_id: testId }), line({ type: "test_finished", test_id: testId, status: "passed", duration_ms: 1 }));
      }
      lines.push(line({ type: "run_finished" }));
      return writeFile(path.join(testEventsDir, `${runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
    }),
  );

  return { root, eventsRoot, modelRoot, testEventsDir, commits };
}
