import { ConnectionStatus, ControllerMessage, DashboardInfo, RtdeSample } from '../models/robot';

/** Robot communication abstraction. Implementations: RTDE+Dashboard over TCP (real or simulated controller). */
export interface RobotConnector {
  start(): void;
  stop(): void;
  status(): ConnectionStatus;
  latest(): RtdeSample | null;
  dashboard(): DashboardInfo | null;
  onSample(cb: (s: RtdeSample) => void): () => void;
  onStatus(cb: (s: ConnectionStatus) => void): () => void;
  /** Messages published by the controller itself (primary interface, read-only). Oldest first. */
  messages(sinceMs?: number): ControllerMessage[];
  onMessage(cb: (m: ControllerMessage) => void): () => void;
}
