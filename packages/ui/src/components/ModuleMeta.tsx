import type { ManagerModule } from '@/api/types';
import { githubUrl } from '@/lib/urls';

/** Version, author and GitHub link of a module, leaving out what its manifest doesn't say. */
export function ModuleMeta({ module }: { module: ManagerModule }) {
  const github = githubUrl(module.github);
  if (!module.version && !module.author && !github) return null;
  return (
    <p className="module-meta">
      {module.version ? <span>v{module.version}</span> : null}
      {module.author ? <span>by <strong>{module.author}</strong></span> : null}
      {github ? <span><a href={github} target="_blank" rel="noopener noreferrer" aria-label={`GitHub page of ${module.name} (opens in a new tab)`}>GitHub ↗</a></span> : null}
    </p>
  );
}
