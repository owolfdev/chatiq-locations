/** Turn a database or Cloudflare failure into one sentence for the page. */
export function readableStoreError(message: string): string {
  const text = message.replace(/\s+/g, " ").trim();
  if (
    /<!doctype|<html|cf-error|error code 522|connection timed out|timed out|aborted/i.test(
      text
    )
  ) {
    return "The place database did not respond. Try again in a moment.";
  }
  if (text.length > 240) return `${text.slice(0, 240)}…`;
  return text || "Could not reach the place database.";
}
