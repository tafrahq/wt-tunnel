import { access, readFile } from 'node:fs/promises';

/** Like `existsSync`: false for any path that cannot be accessed. */
const pathExists = async (path: string) => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const readTextIfExists = async (file: string): Promise<string | undefined> => {
  if (!(await pathExists(file))) {
    return undefined;
  }
  return readFile(file, 'utf8');
};

export { pathExists, readTextIfExists };
