export async function apiFetch(url: string, init?: RequestInit): Promise<any> {
  let res: Response;
  const method = init?.method || 'GET';
  const startTime = performance.now();

  try {
    res = await fetch(url, init);
  } catch (err) {
    const latency = Math.round(performance.now() - startTime);
    console.error(`[API Network Error] ${method} ${url} (${latency}ms):`, err);
    throw new Error(`Network error connecting to ${url}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const latency = Math.round(performance.now() - startTime);
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();

  if (contentType.includes('text/html') || text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
    console.error(`[API HTML Error] ${method} ${url} returned HTML instead of JSON (Status ${res.status}, ${latency}ms):`, text.slice(0, 300));
    throw new Error(`API endpoint returned HTML instead of JSON (Status ${res.status}). The requested endpoint may not exist or the server returned an error page.`);
  }

  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (err) {
    console.error(`[API JSON Parse Error] ${method} ${url} failed to parse JSON (Status ${res.status}, ${latency}ms):`, text.slice(0, 300));
    throw new Error(`Invalid JSON response from ${url} (Status ${res.status})`);
  }

  if (!res.ok) {
    const errorMsg = data?.error || data?.message || `API request failed with status ${res.status}`;
    console.warn(`[API Failure] ${method} ${url} (Status ${res.status}, ${latency}ms):`, errorMsg);
    throw new Error(errorMsg);
  }

  return data;
}
