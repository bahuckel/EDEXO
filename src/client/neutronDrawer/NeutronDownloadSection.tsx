/**
 * The Neutron route drawer before the neutron stars are downloaded (NeutronDrawer.tsx): what the planner needs, and
 * the download button with its progress.
 */
import type { Status } from "./neutronTypes";

export function NeutronDownloadSection({
  status,
  flying,
  download,
}: {
  status: Status | null;
  /** A route is being flown: its banner is above, so this is not the first section. */
  flying: boolean;
  download: () => void;
}) {
  const rel = status?.release;
  return (
    <div className={`g3d-menu__section${flying ? "" : " g3d-menu__section--first"}`}>
      <p className="g3d-panel__note">
        The planner needs the neutron stars:{" "}
        {rel ? `${rel.neutrons.toLocaleString("en-US")} of them, ` : ""}one download
        {rel ? ` of ${Math.round(rel.bytes / 1e6)} MB` : ""} beside the galaxy index. Routes are planned
        on this machine.
      </p>
      <button
        type="button"
        className="btn-top-toggle"
        onClick={download}
        disabled={!!status?.downloading}
      >
        {status?.downloading
          ? `Downloading… ${status.downloading.total ? Math.round((status.downloading.done / status.downloading.total) * 100) : 0} %`
          : "Download neutron stars"}
      </button>
      {status?.error ? <p className="g3d-panel__note">Download failed: {status.error}</p> : null}
    </div>
  );
}
