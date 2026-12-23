export type Heading = { level: number; text: string; pos: number };

/** Textarea selection offsets count UTF-16 code units with normalized line breaks. */
export function sourceHeadings(markdown: string): Heading[] {
  const result: Heading[] = [];
  let fence = "";
  let pos = 0;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
    } else if (marker) {
      fence = marker[1];
    } else {
      const match = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
      if (match) result.push({ level: match[1].length, text: match[2].trim(), pos });
    }
    pos += line.length + 1;
  }
  return result;
}

/** Measure the wrapped text above the target without replacing the user's draft. */
export function revealSourceHeading(input: HTMLTextAreaElement, pos: number) {
  input.focus({ preventScroll: true });
  input.setSelectionRange(pos, pos);
  const mirror = input.cloneNode(false) as HTMLTextAreaElement;
  mirror.value = input.value.slice(0, pos);
  mirror.removeAttribute("id");
  mirror.removeAttribute("placeholder");
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "fixed", visibility: "hidden", height: "0", minHeight: "0",
    width: input.clientWidth + "px", maxWidth: "none", overflow: "hidden",
  });
  input.after(mirror);
  const line = parseFloat(getComputedStyle(input).lineHeight);
  input.scrollTop = Math.max(0, mirror.scrollHeight - 2 * line);
  mirror.remove();
}
