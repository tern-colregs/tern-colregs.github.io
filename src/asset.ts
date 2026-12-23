// In the standalone preview only, embedded files have document-local blob URLs.
export function asset(path: string): string {
  const embedded = (window as Window & { ternAssets?: Record<string, string> }).ternAssets
  return embedded?.[path] ?? import.meta.env.BASE_URL + path
}
