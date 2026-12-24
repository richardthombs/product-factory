// SPDX-License-Identifier: LGPL-3.0-or-later
import path from "node:path";
import { findRepositoryRoot } from "../util/repositoryRoot.js";
import { loadConfigSync, type ProductFactoryConfig } from "./config.js";

/** Names the folder test results are written to, overriding the configuration. */
export const TEST_EVENTS_DIR_VARIABLE = "PRODUCT_TEST_EVENTS_DIR";

/** A repository using Product Factory: its root, its configuration and the absolute paths of its folders. */
export type Workspace = {
  root: string;
  config: ProductFactoryConfig;
  productEvents: string;
  productModel: string;
  /** PRODUCT_TEST_EVENTS_DIR when set, otherwise the configured folder. */
  testEvents: string;
  branchDelta: string;
  todoEvents: string;
  /** The generated todo list file. */
  todoList: string;
};

/**
 * Finds the repository containing a folder (see findRepositoryRoot), reads its
 * configuration and works out where each of its folders is. A folder outside
 * any repository is treated as the root. Throws ConfigError, before anything is
 * written, when the configuration file is invalid.
 */
export function resolveWorkspace(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Workspace {
  const root = findRepositoryRoot(cwd) ?? path.resolve(cwd);
  return workspaceAt(root, cwd, env);
}

/** The workspace whose root is known, for example the repository root of an event store. */
export function workspaceAt(root: string, cwd: string = root, env: NodeJS.ProcessEnv = process.env): Workspace {
  const config = loadConfigSync(root);
  const at = (folder: string) => path.resolve(root, folder);
  const override = env[TEST_EVENTS_DIR_VARIABLE];
  return {
    root,
    config,
    productEvents: at(config.folders.productEvents),
    productModel: at(config.folders.productModel),
    testEvents: override && override.trim().length > 0 ? path.resolve(cwd, override) : at(config.folders.testEvents),
    branchDelta: at(config.folders.branchDelta),
    todoEvents: at(config.folders.todoEvents),
    todoList: at(config.files.todoList),
  };
}
