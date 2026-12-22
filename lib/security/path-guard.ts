import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export class PathGuardError extends Error {
  constructor() {
    super("O caminho solicitado está fora da pasta permitida.");
    this.name = "PathGuardError";
  }
}

export async function resolveWithin(rootDirectory: string, requestedPath: string): Promise<string> {
  if (requestedPath.includes("\0")) throw new PathGuardError();
  const root = await realpath(rootDirectory);
  const target = isAbsolute(requestedPath) ? resolve(requestedPath) : resolve(root, requestedPath);
  assertContained(root, target);

  let ancestor = target;
  while (true) {
    try {
      const metadata = await lstat(ancestor);
      const resolvedAncestor = await realpath(ancestor);
      assertContained(root, resolvedAncestor);
      if (metadata.isSymbolicLink() && resolvedAncestor === ancestor) throw new PathGuardError();
      return target;
    } catch (error) {
      if (error instanceof PathGuardError) throw error;
      if (!isMissingPath(error)) throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw new PathGuardError();
      ancestor = parent;
    }
  }
}

function assertContained(root: string, candidate: string) {
  const relativePath = relative(root, candidate);
  if (relativePath === "" || (!relativePath.startsWith(`..${sep}`) && relativePath !== ".." && !isAbsolute(relativePath))) return;
  throw new PathGuardError();
}

function isMissingPath(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

