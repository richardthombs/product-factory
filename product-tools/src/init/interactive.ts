// SPDX-License-Identifier: GPL-3.0-or-later
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { PLATFORMS } from "../config/config.js";
import { workspaceAt } from "../config/workspace.js";
import { listFilesRecursive } from "../util/fs.js";
import { CI_SYSTEMS } from "./ci.js";
import { ciChoice, gitRoot, InitError, platformChoice, type InitOptions } from "./init.js";

/**
 * Asks about each choice the options did not make, offering the same choices
 * with the same defaults, and returns the options the answers amount to. An
 * empty answer takes the default, and so does every question once the input ends.
 */
export async function askInitChoices(options: InitOptions, input: Readable, output: Writable): Promise<InitOptions> {
  const root = gitRoot(options.cwd ?? process.cwd());
  const workspace = workspaceAt(root);
  const lines = lineReader(input);
  const ask = async (question: string): Promise<string | null> => {
    output.write(question);
    const answer = await lines.next();
    if (answer === null) {
      output.write("\n");
    }
    return answer === null ? null : answer.trim();
  };
  const answers: InitOptions = { ...options };

  try {
    const events = (await listFilesRecursive(workspace.productEvents).catch(() => [] as string[])).filter((file) => /\.ya?ml$/i.test(file));
    if (events.length === 0) {
      if (answers.name === undefined) {
        const name = await ask("Product name, or leave empty to record no product yet: ");
        answers.name = name ? name : undefined;
      }
      if (answers.name !== undefined && answers.description === undefined) {
        for (;;) {
          const description = await ask("Product description: ");
          if (description === null) {
            throw new InitError("init needs the product's description to record it, and the input ended before one was given. init changed nothing.");
          }
          if (description) {
            answers.description = description;
            break;
          }
          output.write("The product needs a description.\n");
        }
      }
    }

    if (answers.platforms === undefined && workspace.config.testResults.platforms.length === 0) {
      for (;;) {
        const answer = await ask(`Platforms the tests are expected to run on, separated by spaces or commas (${PLATFORMS.join(", ")}), or none [none]: `);
        const platforms = (answer ?? "").split(/[\s,]+/).filter((platform) => platform && platform !== "none");
        try {
          answers.platforms = platformChoice(platforms);
          break;
        } catch (error) {
          output.write(`${firstSentences(error)}\n`);
        }
      }
    }

    if (answers.ci === undefined) {
      for (;;) {
        const answer = await ask(`CI system to write a pipeline for (none, ${CI_SYSTEMS.join(", ")}) [none]: `);
        const ci = answer && answer !== "none" ? answer : undefined;
        try {
          answers.ci = ciChoice(ci);
          break;
        } catch (error) {
          output.write(`${firstSentences(error)}\n`);
        }
      }
    }

    if (answers.ci !== undefined && answers.testResultsSource === undefined) {
      for (;;) {
        const answer = (await ask("Fetch this pipeline's test results with fetch-test-results? [Y/n]: "))?.toLowerCase() ?? "";
        if (["", "y", "yes"].includes(answer)) {
          answers.testResultsSource = true;
          break;
        }
        if (["n", "no"].includes(answer)) {
          answers.testResultsSource = false;
          break;
        }
        output.write("Answer yes or no.\n");
      }
    }
  } finally {
    lines.close();
  }
  return answers;
}

/** The error's message without the closing "init changed nothing", which does not apply to a question. */
function firstSentences(error: unknown): string {
  return (error as Error).message.replace(/ init changed nothing\.$/, "");
}

/** Reads one line at a time; null once the input has ended. */
function lineReader(input: Readable): { next(): Promise<string | null>; close(): void } {
  const reader = createInterface({ input, terminal: false });
  const queued: string[] = [];
  const waiting: Array<(line: string | null) => void> = [];
  let ended = false;
  reader.on("line", (line) => {
    const resolve = waiting.shift();
    if (resolve) {
      resolve(line);
    } else {
      queued.push(line);
    }
  });
  reader.on("close", () => {
    ended = true;
    for (const resolve of waiting.splice(0)) {
      resolve(null);
    }
  });
  return {
    next: () => {
      if (queued.length > 0) {
        return Promise.resolve(queued.shift()!);
      }
      return ended ? Promise.resolve(null) : new Promise((resolve) => waiting.push(resolve));
    },
    close: () => {
      reader.close();
      input.pause();
    },
  };
}
