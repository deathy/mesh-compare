export interface MeshEntry {
  id: string;
  file: File;
  companions: File[];
  color: string;
}

export interface MeshStats {
  triangles: number;
}
