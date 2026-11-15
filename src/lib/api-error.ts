/** The API's `error` text from a parsed response body, or `fallback`. */
export function errorTextFrom(body: unknown, fallback: string): string {
  if (
    body &&
    typeof body === "object" &&
    typeof (body as { error?: unknown }).error === "string" &&
    (body as { error: string }).error !== ""
  ) {
    return (body as { error: string }).error;
  }
  return fallback;
}
