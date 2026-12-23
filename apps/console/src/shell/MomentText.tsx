/**
 * Words with a day and its time in them (`dateTime`, `shortTime`, `shortWhen`: the kit's moment.ts), each day and time in
 * one piece: whole on the next line where it does not fit at the end of one, and parted between the two, never inside the
 * figures, only where the line is narrower than both.
 */
const MOMENT = /(\S+(?:\u00a0\S+)+)/;

export function MomentText({ children }: { children: string }) {
  return children.split(MOMENT).map((part, i) =>
    i % 2 ? (
      <span key={i} data-slot="moment" className="inline-block w-max max-w-full">
        {part.replaceAll("\u00a0", " ")}
      </span>
    ) : (
      part
    ),
  );
}
