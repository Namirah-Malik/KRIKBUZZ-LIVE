import * as deliveryGenerator from "./deliveryGenerator";
import {
  isDemoSimulatorRunning,
  startDemoSimulator,
  stopDemoSimulator,
} from "./simulatorLoop";

describe("simulatorLoop", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.useFakeTimers();
    stopDemoSimulator();
  });

  afterEach(() => {
    stopDemoSimulator();
    process.env.NODE_ENV = originalNodeEnv;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("4. startDemoSimulator does NOT start an interval when NODE_ENV === 'test'", () => {
    process.env.NODE_ENV = "test";
    const simulateSpy = jest
      .spyOn(deliveryGenerator, "simulateNextBall")
      .mockResolvedValue({} as never);

    startDemoSimulator();
    expect(isDemoSimulatorRunning()).toBe(false);

    jest.advanceTimersByTime(10000);
    expect(simulateSpy).not.toHaveBeenCalled();
  });

  it("5. calling startDemoSimulator twice does not stack two concurrent intervals", () => {
    process.env.NODE_ENV = "development";
    const simulateSpy = jest
      .spyOn(deliveryGenerator, "simulateNextBall")
      .mockResolvedValue({} as never);

    startDemoSimulator();
    startDemoSimulator();
    expect(isDemoSimulatorRunning()).toBe(true);

    jest.advanceTimersByTime(9000); // 3 ticks at 3000ms
    expect(simulateSpy).toHaveBeenCalledTimes(3);
  });
});
