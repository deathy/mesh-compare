import { describe, expect, it } from "vitest";
import { applyCameraMotion, cameraMotion, CameraSyncBus, type CameraPose } from "./cameraSync";

describe("relative camera synchronization", () => {
  it("mirrors orbit, pan, and zoom from each view's own pose", () => {
    const before: CameraPose = { position: [0, 0, 5], target: [0, 0, 0] };
    const after: CameraPose = { position: [11, 2, 3], target: [1, 2, 3] };
    const follower: CameraPose = { position: [0, 0, -4], target: [0, 0, 0] };
    const moved = applyCameraMotion(follower, cameraMotion(before, after));
    expect(moved.target).toEqual([1, 2, 3]);
    expect(moved.position[0]).toBeCloseTo(-7);
    expect(moved.position[1]).toBeCloseTo(2);
    expect(moved.position[2]).toBeCloseTo(3);
  });

  it("does not send a stored view when sync is reenabled", () => {
    const bus = new CameraSyncBus();
    const received: number[] = [];
    bus.subscribe("second", (motion) => received.push(motion.azimuth));
    bus.enabled = false;
    bus.publish("first", { azimuth: 1, polar: 0, zoom: 1, pan: [0, 0, 0] });
    bus.enabled = true;
    expect(received).toEqual([]);
    bus.publish("first", { azimuth: 0.25, polar: 0, zoom: 1, pan: [0, 0, 0] });
    expect(received).toEqual([0.25]);
  });
});
