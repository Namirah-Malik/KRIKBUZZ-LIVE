import { simulateNextBall } from "./deliveryGenerator";

const DEMO_MATCH_ID = "demo";
const SIMULATOR_INTERVAL_MS = 3000;

let intervalHandle: NodeJS.Timeout | null = null;

export function startDemoSimulator(): void {
  if (process.env.NODE_ENV === "test") {
    return;
  }

  if (intervalHandle !== null) {
    return;
  }

  intervalHandle = setInterval(() => {
    void simulateNextBall(DEMO_MATCH_ID).catch((err) => {
      console.error("Demo simulator tick failed:", err);
    });
  }, SIMULATOR_INTERVAL_MS);
}

export function stopDemoSimulator(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

export function isDemoSimulatorRunning(): boolean {
  return intervalHandle !== null;
}
