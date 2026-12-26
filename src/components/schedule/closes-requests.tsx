/**
 * What a window says of the requests it closes (`closesRequestsLines`): a
 * paragraph for the requests and one for each sentence about callouts (1.41.9).
 */
export function ClosesRequests({ lines }: { lines: string[] | null }) {
  return lines?.map((line) => <p key={line}>{line}</p>) ?? null;
}
