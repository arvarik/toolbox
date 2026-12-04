export interface ContrastViolation {
  file: string;
  line: number;
  mode: string;
  state?: string;
  pair: string;
  ratio: number;
  threshold: number;
}

export interface ContrastAuditReport {
  filesScanned: number;
  scannedPairs: number;
  violations: ContrastViolation[];
}

export function hexToRgb(hex: string): [number, number, number];
export function blendOver(
  fg: [number, number, number],
  alpha: number,
  bg: [number, number, number],
): [number, number, number];
export function relativeLuminance(rgb: [number, number, number]): number;
export function contrastRatio(
  a: [number, number, number],
  b: [number, number, number],
): number;
export function runContrastAudit(): ContrastAuditReport;
