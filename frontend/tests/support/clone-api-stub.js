// Stands in for lib/api/clone: the progress card polls, and the test hands it the same clone back.
export const fetchClone = async () => ({ data: { clone: globalThis.__clone ?? null } });
export const createClone = async () => ({ data: {} });
