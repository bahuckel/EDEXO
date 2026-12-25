/** The launcher's radar, sweeping over an empty scope, with what to do next: the System map before anything is known. */
import type { ReactNode } from "react";

export function RadarPrompt({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="radar-prompt" role="status">
      <div className="bio-empty-scope radar-prompt__scope" aria-hidden="true" />
      <p className="bio-empty-caption-hed">{title}</p>
      <p className="bio-empty-caption-sub">{children}</p>
    </div>
  );
}
