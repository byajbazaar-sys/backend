/** A warm worker session asking for work (also its heartbeat). */
export interface WorkerSessionPoll {
  sessionId: string;
  token: string;
  /** Kaggle session seconds it has left. */
  remainingSeconds: number;
  /** Pipeline currently loaded on its GPUs. */
  pipeline?: 'image' | 'video' | 'video-fast' | null;
  /** The job it just ran, and the error it raised if it crashed. */
  finishedJobId?: string | null;
  jobError?: string | null;
  /** The session is speaking for ByajBazaar AI right now: it takes voice jobs only (keeps its voice engine up). */
  aiVoiceHot?: boolean;
  /** Its voice lane's state (unchecked input: read through laneStatus()). */
  aiVoice?: Record<string, unknown> | null;
}
