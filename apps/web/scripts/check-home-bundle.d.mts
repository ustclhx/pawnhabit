export const FORBIDDEN_MARKERS: readonly string[]
export const RENDERER_MARKERS: readonly string[]
export function htmlScripts(html: string): string[]
export function staticClosure(clientDir: string, entries: readonly string[]): string[]
export function checkHomeBundle(clientDir: string): {
  files: string[]
  gzipBytes: number
  violations: { asset: string; marker: string }[]
  hydration: string[]
  hydrationGzipBytes: number
  zodSources: string[]
  hydrationViolations: { asset: string; marker: string }[]
}
export const HYDRATION_PATTERNS: readonly { marker: string; pattern: RegExp }[]
export const HYDRATION_SOURCES: readonly { marker: string; pattern: RegExp }[]
export function hydrationViolations(
  clientDir: string,
  files: readonly string[],
): { asset: string; marker: string }[]
export function entryScripts(html: string): string[]
export function entryDynamicImports(clientDir: string, entries: readonly string[]): string[]
export function decodeMappings(mappings: string): [number, number][]
export function zodBindings(sourceCode: string): Set<string>
export function zodSources(
  clientDir: string,
  files: readonly string[],
  offending: readonly string[],
): string[]
export function checkServerHomeBundle(serverDir: string): {
  files: string[]
  routeEntries: string[]
  gzipBytes: number
  violations: { asset: string; marker: string }[]
}
export const ZOD_MARKERS: readonly string[]
export function budgetViolation(
  gzipBytes: number,
  budget: number | null | undefined,
  scope?: string,
): string | null
export const IDLE_SOURCES: readonly RegExp[]
export function idleEntries(clientDir: string, accounts?: boolean): string[]
export function automaticScripts(
  clientDir: string,
  hydration: readonly string[],
  accounts?: boolean,
): { files: string[]; gzipBytes: number }
export function readPerformanceOptions(
  distDir: string,
): { prerender?: boolean; accounts?: boolean; homeScriptGzipBudget?: number | null } | null
