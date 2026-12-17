export function merchantRedirect(value: string | undefined, allowedOrigins: readonly string[] = []): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && allowedOrigins.includes(url.origin)
      ? url : null
  } catch {
    return null
  }
}
