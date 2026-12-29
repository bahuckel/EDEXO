/*
  Whether a file really changed. Windows reports a folder's file as changed when it was only read: the time of its last
  read is noted once an hour, and fs.watch hears of it. So each file's size and time of change are kept, and an event
  about a file that still has both is nothing.
*/
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

/** "size|time" of a file, "dir" of a folder, null when it is not there. */
async function markOf(file: string): Promise<string | null> {
  try {
    const s = await stat(file);
    return s.isDirectory() ? "dir" : `${s.size}|${s.mtimeMs}`;
  } catch {
    return null;
  }
}

async function marksOf(root: string): Promise<Map<string, string>> {
  const marks = new Map<string, string>();
  const names = await readdir(root, { recursive: true }).catch(() => [] as string[]);
  for (let i = 0; i < names.length; i += 64) {
    await Promise.all(
      names.slice(i, i + 64).map(async (n) => {
        const m = await markOf(path.join(root, n));
        if (m) marks.set(path.normalize(n), m);
      }),
    );
  }
  return marks;
}

export interface FileMarks {
  /**
   * Whether what stands under this name (relative to the folder) differs from when it was last looked at. Null, which
   * fs.watch says when more happened at once than it can name: whether anything in the folder does.
   */
  changed(name: string | null): Promise<boolean>;
}

/** The marks of everything in a folder and below, as it stands now. */
export function markFolder(root: string): FileMarks {
  let marks: Map<string, string> | null = null;
  const first = marksOf(root).then((m) => (marks = m));
  let looking: Promise<boolean> | null = null;
  const anyChanged = async (): Promise<boolean> => {
    const was = marks!;
    const now = await marksOf(root);
    marks = now;
    return now.size !== was.size || [...now].some(([n, m]) => was.get(n) !== m);
  };
  return {
    async changed(name) {
      if (!marks) await first;
      if (name === null) return (looking ??= anyChanged().finally(() => (looking = null)));
      const key = path.normalize(name);
      const now = await markOf(path.join(root, key));
      if (now === (marks!.get(key) ?? null)) return false;
      if (now) marks!.set(key, now);
      else marks!.delete(key);
      return true;
    },
  };
}
