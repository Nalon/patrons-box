import { fileURLToPath } from 'node:url';

export const defaultDataDir = fileURLToPath(new URL('../../../../data', import.meta.url));
