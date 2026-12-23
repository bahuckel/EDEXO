/*
  What the galaxy map says where WebGL 2 cannot run, with the way to the Classic map (1.4.4 refactor: moved out of
  GalaxyMap3D.tsx as it was).
*/
import type { Graphics } from "../galaxy3d/capabilities";

export function GalaxyFallback({ graphics, inTab }: { graphics: Graphics; inTab: boolean }) {
  return (
    <div className="g3d-screen g3d-screen--fallback">
      <div className="g3d-fallback">
        <h1>The 3D galaxy map needs WebGL 2</h1>
        <p>
          This window cannot draw it ({graphics.renderer}). The Classic map works everywhere and has the
          same search.
        </p>
        {/* Safe graphics mode (electron/gpuSafeMode.cjs, L1) is the usual cause in the desktop app. */}
        <p className="dim">
          In the desktop app: if <strong>Hardware acceleration</strong> is off in the launcher&apos;s Settings (it turns itself off
          when the graphics card crashes at start), ticking it again may bring the 3D map back.
        </p>
        {/* In a tab, a window of its own: in place it replaced the whole app window, tabs and all (2026-10-26). */}
        <a className="g3d-btn g3d-btn--primary ui-btn ui-btn--primary ui-btn--md" href="?screen=map" {...(inTab ? { target: "_blank", rel: "noreferrer" } : {})}>
          Open the Classic map
        </a>
      </div>
    </div>
  );
}
