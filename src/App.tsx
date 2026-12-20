import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import {
  Box,
  Columns3,
  FilePlus2,
  Grid2X2,
  Link2,
  Palette,
  Rows3,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { GithubMark } from "./GithubMark";
import { DEMO_CATALOG, type DemoInfo } from "./demoCatalog";
import { formatOf, isCompanion } from "./loadMesh";
import { CameraSyncBus } from "./cameraSync";
import { getColumnCount, type LayoutMode } from "./layout";
import type { MeshEntry } from "./types";
import { fitPalette, rednessPalette, type SurfaceSamples } from "./surfaceColors";

type ColorMode = "clusters" | "redness";

const MeshViewer = lazy(() =>
  import("./MeshViewer").then((module) => ({ default: module.MeshViewer })),
);

const MESH_COLORS = ["#d8ff65", "#77c9d4", "#f6a764", "#b9a4ff", "#ff7898", "#79d49b", "#f1d47b", "#73a8ff"];

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

export default function App() {
  const [meshes, setMeshes] = useState<MeshEntry[]>([]);
  const [layout, setLayout] = useState<LayoutMode>("auto");
  const [wireframe, setWireframe] = useState(false);
  const [synced, setSynced] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cameraSyncBus] = useState(() => new CameraSyncBus());
  const [resetVersion, setResetVersion] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [surfaces, setSurfaces] = useState<Record<string, SurfaceSamples>>({});
  const [colorMode, setColorMode] = useState<ColorMode>("clusters");
  const [colorCount, setColorCount] = useState(4);
  // CIELAB a*: off-whites and beiges sit near 0–10, clear pinks near 40.
  const [rednessThreshold, setRednessThreshold] = useState(25);
  const [showClasses, setShowClasses] = useState(false);

  const handleSurface = useCallback((id: string, surface: SurfaceSamples | null) => {
    setSurfaces((current) => {
      if (!surface) {
        if (!(id in current)) return current;
        const { [id]: _removed, ...rest } = current;
        return rest;
      }
      return { ...current, [id]: surface };
    });
  }, []);
  const coloredSurfaces = useMemo(() => Object.values(surfaces).filter((surface) => surface.lab), [surfaces]);
  // One palette for every colored mesh so their areas per color are comparable.
  const palette = useMemo(
    () => (colorMode === "redness"
      ? rednessPalette(coloredSurfaces, rednessThreshold)
      : fitPalette(coloredSurfaces, colorCount)),
    [coloredSurfaces, colorMode, colorCount, rednessThreshold],
  );

  const columns = useMemo(() => getColumnCount(meshes.length, layout), [meshes.length, layout]);

  const addFiles = useCallback((incoming: FileList | File[]) => {
    const files = Array.from(incoming);
    const valid = files.filter((file) => formatOf(file) !== null);
    const companions = files.filter(isCompanion);
    const ignored = files.length - valid.length - companions.length;
    if (!valid.length && !companions.length) {
      setMessage("Choose STL, PLY, or OBJ files.");
      return;
    }
    if (!valid.length && !meshes.some((entry) => formatOf(entry.file) === "obj")) {
      setMessage("Select an OBJ along with its material and texture files.");
      return;
    }
    setMeshes((current) => {
      const withCompanions = current.map((entry) => {
        if (formatOf(entry.file) !== "obj" || companions.length === 0) return entry;
        const merged = new Map([...entry.companions, ...companions].map((file) => [file.name.toLowerCase(), file]));
        return { ...entry, companions: Array.from(merged.values()) };
      });
      return [
        ...withCompanions,
        ...valid.map((file, offset) => ({
          id: makeId(),
          file,
          companions: formatOf(file) === "obj" ? companions : [],
          color: MESH_COLORS[(current.length + offset) % MESH_COLORS.length],
        })),
      ];
    });
    if (ignored) setMessage(`${ignored} unsupported ${ignored === 1 ? "file was" : "files were"} ignored.`);
    else if (!valid.length) setMessage("Material files added to existing OBJ meshes.");
    else setMessage(null);
  }, [meshes]);

  const openPicker = () => inputRef.current?.click();

  const [demoLoading, setDemoLoading] = useState<string | null>(null);
  const loadDemo = async (demo: DemoInfo) => {
    setDemoLoading(demo.id);
    try {
      const { buildDemo } = await import("./demoModels");
      const files = await buildDemo(demo.id);
      if (demo.colorMode) setColorMode(demo.colorMode);
      if (demo.clusters) setColorCount(demo.clusters);
      addFiles(files);
    } catch (error) {
      setMessage(`Could not build the demo: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setDemoLoading(null);
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const removeMesh = (id: string) => setMeshes((current) => current.filter((mesh) => mesh.id !== id));

  return (
    <main
      className={`app-shell${isDragging ? " app-shell--dragging" : ""}`}
      onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        className="visually-hidden"
        type="file"
        accept=".stl,.ply,.obj,.mtl,.jpg,.jpeg,.png,.webp"
        multiple
        onChange={(event) => {
          if (event.target.files) addFiles(event.target.files);
          event.target.value = "";
        }}
      />

      <header className="topbar">
        <a className="brand" href="/" aria-label="Mesh Compare home">
          <span className="brand__mark"><Box size={18} strokeWidth={1.6} /></span>
          <span className="brand__name">MESH <strong>COMPARE</strong></span>
          <span className="brand__status">LOCAL</span>
        </a>
        <div className="topbar__actions">
          {meshes.length > 0 && (
            <>
              <span className="file-count">{meshes.length} {meshes.length === 1 ? "mesh" : "meshes"}</span>
              <button className="button button--quiet" type="button" onClick={() => setMeshes([])}>
                <Trash2 size={15} /> Clear
              </button>
              <button className="button button--primary" type="button" onClick={openPicker}>
                <FilePlus2 size={16} /> Add files
              </button>
            </>
          )}
          <a className="icon-button topbar__github" href="https://github.com/deathy/mesh-compare" aria-label="View source on GitHub" title="GitHub">
            <GithubMark />
          </a>
        </div>
      </header>

      {meshes.length === 0 ? (
        <section className="empty-state" aria-labelledby="empty-title">
          <div className="empty-state__eyebrow"><span /> LOCAL-FIRST 3D WORKSPACE</div>
          <h1 id="empty-title">Compare every angle.<br /><em>Share nothing.</em></h1>
          <p className="empty-state__lede">
            Drop in STL, PLY, or OBJ files. For a textured OBJ, include its MTL and image files. Everything stays on this device.
          </p>
          <button className="drop-zone" type="button" onClick={openPicker}>
            <span className="drop-zone__icon"><Upload size={26} strokeWidth={1.5} /></span>
            <span className="drop-zone__title">Drop mesh files here</span>
            <span className="drop-zone__hint">or click to browse · multiple files welcome</span>
          </button>
          {message && <p className="inline-message" role="status">{message}</p>}
          <div className="feature-strip" aria-label="Key features">
            <span><Grid2X2 size={16} /> Adaptive grid</span>
            <span><Link2 size={16} /> Synchronized views</span>
            <span><Box size={16} /> Browser-only processing</span>
          </div>
          <details className="demo-menu">
            <summary><Sparkles size={13} /> Demo models</summary>
            <div className="demo-menu__list" role="menu">
              {DEMO_CATALOG.map((demo) => (
                <button key={demo.id} type="button" role="menuitem" disabled={demoLoading !== null} onClick={() => loadDemo(demo)}>
                  <strong>{demoLoading === demo.id ? "Generating…" : demo.title}</strong>
                  <span>{demo.summary}</span>
                </button>
              ))}
            </div>
          </details>
        </section>
      ) : (
        <>
          <section className="controlbar" aria-label="Viewer controls">
            <div className="control-group">
              <span className="control-label">Layout</span>
              <div className="segmented">
                {(["auto", 1, 2, 3, 4] as LayoutMode[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={layout === option ? "is-active" : ""}
                    onClick={() => setLayout(option)}
                    aria-pressed={layout === option}
                    title={option === "auto" ? "Adaptive grid" : `${option} ${option === 1 ? "column" : "columns"}`}
                  >
                    {option === "auto" ? "AUTO" : option}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlbar__divider" />
            <button className={`toggle-button${synced ? " is-active" : ""}`} type="button" onClick={() => {
              cameraSyncBus.enabled = !synced;
              setSynced(!synced);
            }} aria-pressed={synced} title="Mirror orbit, pan, and zoom from each view's current position">
              <Link2 size={15} /> Sync views <span className="toggle-button__state">{synced ? "ON" : "OFF"}</span>
            </button>
            <button className={`toggle-button${wireframe ? " is-active" : ""}`} type="button" onClick={() => setWireframe((value) => !value)} aria-pressed={wireframe}>
              <Rows3 size={15} /> Wireframe <span className="toggle-button__state">{wireframe ? "ON" : "OFF"}</span>
            </button>
            {coloredSurfaces.length > 0 && (
              <>
                <div className="controlbar__divider" />
                <div className="control-group">
                  <span className="control-label color-count__label"><Palette size={14} /> Colors</span>
                  <div className="segmented">
                    {(["clusters", "redness"] as ColorMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={colorMode === mode ? "is-active" : ""}
                        onClick={() => setColorMode(mode)}
                        aria-pressed={colorMode === mode}
                        title={mode === "clusters"
                          ? "Shared palette from area-weighted k-means in CIELAB"
                          : "Two classes split by a fixed CIELAB redness (a*) threshold"}
                      >
                        {mode === "clusters" ? "CLUSTERS" : "REDNESS"}
                      </button>
                    ))}
                  </div>
                </div>
                {colorMode === "clusters" ? (
                  <label className="control-group color-count" title="Colors in the shared palette">
                    <input type="range" min={2} max={20} value={colorCount} onChange={(event) => setColorCount(Number(event.target.value))} aria-label="Number of palette colors" />
                    <output>{colorCount}</output>
                  </label>
                ) : (
                  <label className="control-group color-count" title="Surface with CIELAB a* above this value counts as pink">
                    <input type="range" min={0} max={60} value={rednessThreshold} onChange={(event) => setRednessThreshold(Number(event.target.value))} aria-label="Redness threshold (CIELAB a*)" />
                    <output>a* &gt; {rednessThreshold}</output>
                  </label>
                )}
                <button className={`toggle-button${showClasses ? " is-active" : ""}`} type="button" onClick={() => setShowClasses((value) => !value)} aria-pressed={showClasses} title="Paint each surface in its palette color">
                  Classes <span className="toggle-button__state">{showClasses ? "ON" : "OFF"}</span>
                </button>
              </>
            )}
            <div className="controlbar__spacer" />
            <button className="button button--quiet" type="button" onClick={() => setResetVersion((value) => value + 1)}>
              Reset all views
            </button>
            <span className="gesture-hint"><Columns3 size={14} /> Drag to orbit · scroll to zoom · double-click to reset</span>
          </section>

          {message && <p className="workspace-message" role="status">{message}</p>}
          <section
            className="viewer-grid"
            style={{ "--grid-columns": columns } as React.CSSProperties}
            aria-label="Mesh comparison grid"
          >
            {meshes.map((entry, index) => (
              <Suspense
                key={entry.id}
                fallback={<article className="viewer-card viewer-card--engine-loading">Loading 3D engine</article>}
              >
                <MeshViewer
                  entry={entry}
                  index={index}
                  wireframe={wireframe}
                  cameraSyncBus={cameraSyncBus}
                  resetVersion={resetVersion}
                  palette={palette}
                  showClasses={showClasses}
                  onSurface={handleSurface}
                  onRemove={removeMesh}
                />
              </Suspense>
            ))}
            {meshes.length % columns !== 0 && (
              <button className="add-tile" type="button" onClick={openPicker} aria-label="Add more mesh files">
                <FilePlus2 size={23} strokeWidth={1.4} />
                <span>Add mesh</span>
              </button>
            )}
          </section>
        </>
      )}

      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div><Upload size={30} /> Release to compare</div>
        </div>
      )}
    </main>
  );
}
