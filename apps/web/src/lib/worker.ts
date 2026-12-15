/** Internal worker HTTP API. Never expose the base URL to the browser. */
const base = () => (process.env.WORKER_URL ?? "http://worker:8001").replace(/\/$/, "");

/** POST JSON to the worker; null when it is unreachable or times out. */
export async function callWorker(path: string, body: unknown, timeoutMs: number): Promise<Response | null> {
  try {
    return await fetch(`${base()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    return null;
  }
}
