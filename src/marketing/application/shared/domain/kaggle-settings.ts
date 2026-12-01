/** Kaggle health behaviour, editable by admins. */
export interface KaggleSettings {
  /**
   * Fix stuck renders without an admin: re-run failed account setups after 30 minutes (instead of 6 hours), move a
   * render that Kaggle keeps queued or that never booted to another account, restart silent sessions sooner.
   */
  autoRecover: boolean;
  /**
   * A warm worker session with nothing to do stays alive this many minutes (models stay loaded, the next job starts
   * at once), then stops to save GPU quota. Only the last idle session waits this long; extra idle ones stop sooner.
   */
  warmIdleMinutes: number;
  /**
   * Always ready: between `from` and `to` (India time, "HH:MM"; a window past midnight works) one warm worker is kept
   * up with its voice engine loaded, so no reel or Hindi reply waits for a GPU to boot. It is not stopped for idling,
   * and a replacement boots before Kaggle's 12-hour session limit. Costs GPU hours for the whole window (off by
   * default).
   */
  alwaysReady: AlwaysReadySettings;
}

export interface AlwaysReadySettings {
  enabled: boolean;
  /** India time, "HH:MM". */
  from: string;
  to: string;
}

export const DEFAULT_KAGGLE_SETTINGS: KaggleSettings = {
  autoRecover: true,
  warmIdleMinutes: 45,
  alwaysReady: { enabled: false, from: '10:00', to: '21:00' },
};
