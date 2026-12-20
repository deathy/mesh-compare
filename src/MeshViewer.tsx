import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { disposeMesh, formatOf, loadMesh, meshStats, type MeshMaterial } from "./loadMesh";
import { applyCameraMotion, cameraMotion, cameraPose, type CameraSyncBus, type CameraPose } from "./cameraSync";
import type { MeshEntry, MeshStats } from "./types";
import {
  classifySurface,
  classOverlay,
  extractSurface,
  hexColor,
  texturesReady,
  type Palette,
  type SurfaceSamples,
} from "./surfaceColors";

interface MeshViewerProps {
  entry: MeshEntry;
  index: number;
  wireframe: boolean;
  cameraSyncBus: CameraSyncBus;
  resetVersion: number;
  palette: Palette;
  showClasses: boolean;
  onSurface: (id: string, surface: SurfaceSamples | null) => void;
  onRemove: (id: string) => void;
}

const DEFAULT_POSITION = new THREE.Vector3(3.3, 2.4, 3.3);

export function formatArea(area: number) {
  return `${area.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mm²`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MeshViewer({
  entry,
  index,
  wireframe,
  cameraSyncBus,
  resetVersion,
  palette,
  showClasses,
  onSurface,
  onRemove,
}: MeshViewerProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const materialsRef = useRef<MeshMaterial[]>([]);
  const renderRef = useRef<() => void>(() => undefined);
  const suppressSyncRef = useRef(false);
  const lastPoseRef = useRef<CameraPose | null>(null);
  const [stats, setStats] = useState<MeshStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [surface, setSurface] = useState<SurfaceSamples | null>(null);
  const overlaysRef = useRef<THREE.Mesh[]>([]);
  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;
  const onSurfaceRef = useRef(onSurface);
  onSurfaceRef.current = onSurface;
  const breakdown = useMemo(() => (surface ? classifySurface(surface, palette) : null), [surface, palette]);

  const resetCamera = (publish = true) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.position.copy(DEFAULT_POSITION);
    controls.target.set(0, 0, 0);
    camera.up.set(0, 1, 0);
    camera.updateProjectionMatrix();
    suppressSyncRef.current = !publish;
    controls.update();
    lastPoseRef.current = cameraPose(camera.position, controls.target);
    suppressSyncRef.current = false;
    renderRef.current();
  };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let cancelled = false;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#111516");

    const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 100);
    camera.position.copy(DEFAULT_POSITION);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.setAttribute("aria-label", `3D view of ${entry.file.name}`);
    renderer.domElement.setAttribute("role", "img");
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.minDistance = 1.1;
    controls.maxDistance = 12;
    controls.screenSpacePanning = true;
    controlsRef.current = controls;
    lastPoseRef.current = cameraPose(camera.position, controls.target);

    const hemi = new THREE.HemisphereLight("#f6fbef", "#203036", 2.1);
    scene.add(hemi);
    const key = new THREE.DirectionalLight("#ffffff", 3.8);
    key.position.set(4, 6, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight("#8fc6d1", 2.2);
    rim.position.set(-5, 2, -4);
    scene.add(rim);

    const grid = new THREE.GridHelper(5, 10, "#384144", "#242b2d");
    grid.position.y = -1.12;
    scene.add(grid);

    const render = () => renderer.render(scene, camera);
    renderRef.current = render;

    const onControlChange = () => {
      render();
      const current = cameraPose(camera.position, controls.target);
      const previous = lastPoseRef.current;
      lastPoseRef.current = current;
      if (!suppressSyncRef.current && previous) {
        cameraSyncBus.publish(entry.id, cameraMotion(previous, current));
      }
    };
    controls.addEventListener("change", onControlChange);
    const unsubscribe = cameraSyncBus.subscribe(entry.id, (motion) => {
      const next = applyCameraMotion(cameraPose(camera.position, controls.target), motion);
      suppressSyncRef.current = true;
      camera.position.fromArray(next.position);
      controls.target.fromArray(next.target);
      controls.update();
      lastPoseRef.current = cameraPose(camera.position, controls.target);
      suppressSyncRef.current = false;
      render();
    });

    const resize = () => {
      const { clientWidth, clientHeight } = mount;
      if (!clientWidth || !clientHeight) return;
      renderer.setSize(clientWidth, clientHeight, false);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      render();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();

    let releaseAssets: () => void = () => undefined;
    let loadedObject: THREE.Object3D | null = null;
    let surfaceReported = false;
    // Color statistics need texture pixels, which may arrive after the geometry.
    const reportSurface = () => {
      if (cancelled || surfaceReported || !loadedObject || !texturesReady(loadedObject)) return;
      surfaceReported = true;
      const extracted = extractSurface(loadedObject);
      setSurface(extracted);
      onSurfaceRef.current(entry.id, extracted);
    };
    setError(null);
    setStats(null);
    setSurface(null);
    loadMesh(entry, () => {
      if (cancelled) return;
      render();
      reportSurface();
    })
      .then((loaded) => {
        if (cancelled) {
          disposeMesh(loaded.object);
          loaded.release();
          return;
        }
        const bounds = new THREE.Box3().setFromObject(loaded.object);
        if (bounds.isEmpty() || !Number.isFinite(bounds.min.x)) {
          disposeMesh(loaded.object);
          loaded.release();
          throw new Error("No geometry found");
        }

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bounds.getSize(size);
        bounds.getCenter(center);
        const maxDimension = Math.max(size.x, size.y, size.z);
        if (maxDimension === 0) {
          disposeMesh(loaded.object);
          loaded.release();
          throw new Error("Mesh has no volume");
        }

        releaseAssets = loaded.release;
        const normalized = new THREE.Group();
        normalized.add(loaded.object);
        loaded.object.position.sub(center);
        normalized.scale.setScalar(2 / maxDimension);
        scene.add(normalized);
        const result = meshStats(loaded.object);
        materialsRef.current = result.materials;
        result.materials.forEach((material) => { material.wireframe = wireframe; material.needsUpdate = true; });
        setStats({ triangles: result.triangles });
        render();
        loadedObject = loaded.object;
        reportSurface();
      })
      .catch(() => {
        if (!cancelled) setError(`This file could not be read as a ${formatOf(entry.file)?.toUpperCase() ?? "3D"} mesh.`);
      });

    return () => {
      cancelled = true;
      onSurfaceRef.current(entry.id, null);
      overlaysRef.current = [];
      observer.disconnect();
      unsubscribe();
      controls.removeEventListener("change", onControlChange);
      controls.dispose();
      disposeMesh(scene);
      releaseAssets();
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) grid.material.forEach((material) => material.dispose());
      else grid.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      cameraRef.current = null;
      controlsRef.current = null;
      lastPoseRef.current = null;
      materialsRef.current = [];
    };
  }, [entry.file, entry.companions, entry.color, entry.id, cameraSyncBus]);

  useEffect(() => {
    if (!materialsRef.current.length) return;
    [...materialsRef.current, ...overlaysRef.current.map((mesh) => mesh.material as THREE.MeshStandardMaterial)]
      .forEach((material) => {
        material.wireframe = wireframe;
        material.needsUpdate = true;
      });
    renderRef.current();
  }, [wireframe]);

  // Paint each triangle in its color class, or restore the scan's own colors.
  useEffect(() => {
    if (!surface) return;
    const overlays = showClasses && breakdown
      ? surface.parts.map((part) => {
        const overlay = classOverlay(part, breakdown.labels, palette.classes);
        (overlay.material as THREE.MeshStandardMaterial).wireframe = wireframeRef.current;
        part.mesh.parent?.add(overlay);
        part.mesh.visible = false;
        return overlay;
      })
      : [];
    overlaysRef.current = overlays;
    renderRef.current();
    return () => {
      overlays.forEach((overlay) => {
        overlay.removeFromParent();
        overlay.geometry.dispose();
        (overlay.material as THREE.Material).dispose();
      });
      surface.parts.forEach((part) => { part.mesh.visible = true; });
      renderRef.current();
    };
  }, [surface, breakdown, showClasses, palette]);

  useEffect(() => {
    if (resetVersion > 0) resetCamera(false);
  }, [resetVersion]);

  return (
    <article className="viewer-card">
      <div className="viewer-card__bar">
        <div className="viewer-card__identity">
          <span className="viewer-card__index">{String(index + 1).padStart(2, "0")}</span>
          <div className="viewer-card__name-wrap">
            <h2 className="viewer-card__name" title={entry.file.name}>{entry.file.name}</h2>
            <p className="viewer-card__meta">
              {stats ? `${stats.triangles.toLocaleString()} tris` : "Reading mesh"}
              {surface && <><span aria-hidden="true"> · </span><span title="Total surface area, assuming millimetre units">{formatArea(surface.totalArea)}</span></>}
              <span aria-hidden="true"> · </span>{formatBytes(entry.file.size)}
            </p>
          </div>
        </div>
        <div className="viewer-card__actions">
          <button className="icon-button" type="button" onClick={() => resetCamera()} aria-label={`Reset view for ${entry.file.name}`} title="Reset view">
            <RotateCcw size={15} strokeWidth={1.8} />
          </button>
          <button className="icon-button icon-button--danger" type="button" onClick={() => onRemove(entry.id)} aria-label={`Remove ${entry.file.name}`} title="Remove mesh">
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
      </div>
      {breakdown && (
        <section className="color-stats" aria-label={`Surface area by color for ${entry.file.name}`}>
          <div className="color-stats__bar" aria-hidden="true">
            {palette.classes.map((item, index) => (
              <span key={index} style={{ flexGrow: breakdown.areas[index], background: hexColor(item.rgb) }} />
            ))}
          </div>
          <ol className="color-stats__list">
            {palette.classes.map((item, index) => {
              const share = (breakdown.areas[index] / breakdown.totalArea) * 100;
              const name = item.label ?? hexColor(item.rgb);
              return (
                <li key={index} title={`${name} · L* ${item.lab[0].toFixed(0)} a* ${item.lab[1].toFixed(0)} b* ${item.lab[2].toFixed(0)}`}>
                  <i style={{ background: hexColor(item.rgb) }} />
                  {item.label && <span className="color-stats__label">{item.label}</span>}
                  <strong>{share.toFixed(1)}%</strong>
                  <span>{formatArea(breakdown.areas[index])}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <div
        className="viewer-card__canvas"
        ref={mountRef}
        onDoubleClick={() => resetCamera()}
        data-testid="mesh-canvas"
      >
        {error && <div className="viewer-card__error">{error}</div>}
        {!error && !stats && <div className="viewer-card__loading"><span />Preparing mesh</div>}
      </div>
    </article>
  );
}
