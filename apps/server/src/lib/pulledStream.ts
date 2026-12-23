/**
 * A long response body made as it is read: each piece of `chunks` is asked for only once the client took the one before,
 * so for a slow client only what `chunks` itself holds stays in memory, not the rest of the answer, and nothing goes on
 * for one that left (`chunks` is ended there, its `finally` run). `failed` is told an error of `chunks`, which breaks the
 * body off.
 */
export function pulledStream(chunks: AsyncGenerator<string, void, void>, failed: (err: unknown) => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let left = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (left) return;
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (err) {
        if (left) return;
        failed(err);
        controller.error(err);
      }
    },
    async cancel() {
      left = true;
      await chunks.return();
    },
  });
}
