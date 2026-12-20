import * as THREE from "three";

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface CameraMotion {
  azimuth: number;
  polar: number;
  zoom: number;
  pan: [number, number, number];
}

export function cameraPose(position: THREE.Vector3, target: THREE.Vector3): CameraPose {
  return { position: position.toArray() as CameraPose["position"], target: target.toArray() as CameraPose["target"] };
}

export function cameraMotion(before: CameraPose, after: CameraPose): CameraMotion {
  const oldTarget = new THREE.Vector3().fromArray(before.target);
  const newTarget = new THREE.Vector3().fromArray(after.target);
  const oldOrbit = new THREE.Spherical().setFromVector3(new THREE.Vector3().fromArray(before.position).sub(oldTarget));
  const newOrbit = new THREE.Spherical().setFromVector3(new THREE.Vector3().fromArray(after.position).sub(newTarget));
  const azimuth = newOrbit.theta - oldOrbit.theta;
  const pan = newTarget.sub(oldTarget);
  return {
    azimuth: Math.atan2(Math.sin(azimuth), Math.cos(azimuth)),
    polar: newOrbit.phi - oldOrbit.phi,
    zoom: newOrbit.radius / oldOrbit.radius,
    pan: pan.toArray() as CameraMotion["pan"],
  };
}

export function applyCameraMotion(pose: CameraPose, motion: CameraMotion): CameraPose {
  const target = new THREE.Vector3().fromArray(pose.target).add(new THREE.Vector3().fromArray(motion.pan));
  const orbit = new THREE.Spherical().setFromVector3(
    new THREE.Vector3().fromArray(pose.position).sub(new THREE.Vector3().fromArray(pose.target)),
  );
  orbit.theta += motion.azimuth;
  orbit.phi = Math.min(Math.PI - 1e-6, Math.max(1e-6, orbit.phi + motion.polar));
  orbit.radius *= motion.zoom;
  const position = new THREE.Vector3().setFromSpherical(orbit).add(target);
  return cameraPose(position, target);
}

export class CameraSyncBus {
  enabled = true;
  private listeners = new Map<string, (motion: CameraMotion) => void>();

  subscribe(id: string, listener: (motion: CameraMotion) => void): () => void {
    this.listeners.set(id, listener);
    return () => { this.listeners.delete(id); };
  }

  publish(sourceId: string, motion: CameraMotion): void {
    if (!this.enabled) return;
    for (const [id, listener] of this.listeners) {
      if (id !== sourceId) listener(motion);
    }
  }
}
