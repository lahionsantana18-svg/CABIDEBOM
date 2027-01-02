const UTM_STORAGE_KEY = 'cabide_bom_utm_v1';
const TRACKED_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
] as const;

export function captureUtmParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const incoming: Record<string, string> = {};
    for (const key of TRACKED_PARAMS) {
      const val = urlParams.get(key)?.trim();
      if (val) incoming[key] = val.slice(0, 200);
    }
    if (Object.keys(incoming).length > 0) {
      const existing = getStoredUtmParams();
      window.sessionStorage.setItem(
        UTM_STORAGE_KEY,
        JSON.stringify({ ...existing, ...incoming })
      );
    }
  } catch {
    // Ignore storage access failures in private browsing
  }
}

export function getStoredUtmParams(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const key of TRACKED_PARAMS) {
      const val = (parsed as Record<string, unknown>)[key];
      if (typeof val === 'string' && val.trim()) {
        out[key] = val.trim().slice(0, 200);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function buildPathWithUtm(pathname: string): string {
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  if (typeof window === 'undefined') return cleanPath;
  const params = new URLSearchParams();
  const stored = getStoredUtmParams();
  for (const [k, v] of Object.entries(stored)) {
    params.set(k, v);
  }
  const current = new URLSearchParams(window.location.search);
  for (const key of TRACKED_PARAMS) {
    const val = current.get(key)?.trim();
    if (val) params.set(key, val);
  }
  const qs = params.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}
