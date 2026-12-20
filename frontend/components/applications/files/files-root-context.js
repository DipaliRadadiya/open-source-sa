"use client";

import { createContext, useContext } from "react";
import { serverPath } from "@/lib/files/server-path";

const FilesRootContext = createContext(null);

export const FilesRootProvider = FilesRootContext.Provider;

export function useServerPath() {
  const { root, webRoot } = useContext(FilesRootContext) ?? {};
  return { root, webRoot, toServerPath: (path) => serverPath(root, path) };
}
