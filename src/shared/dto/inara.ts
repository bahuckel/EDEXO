/** Options › Online data, Inara's row: what the server says of sending there (server/inaraUpload.ts). */
export interface InaraUploadDTO {
  /** This build may send to Inara at all; without it the row is not shown. */
  available: boolean;
  enabled: boolean;
  hasKey: boolean;
  /** The key's last four characters. */
  keyHint: string | null;
  /** Whom the key was stored for. */
  commanderName: string | null;
  /** This session's events: taken, and refused by Inara. */
  sent: number;
  failed: number;
  /** Waiting for the next batch. */
  pending: number;
  /** Why nothing goes right now, in Inara's words where it gave some. */
  error: string | null;
}

export const INARA_NOT_HERE: InaraUploadDTO = {
  available: false,
  enabled: false,
  hasKey: false,
  keyHint: null,
  commanderName: null,
  sent: 0,
  failed: 0,
  pending: 0,
  error: null,
};
