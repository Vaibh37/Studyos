// Generate editable recall prompts from existing Markdown, without inventing
// answers or making a network request. This is a structured-text parser, not AI.
export const MAX_RECALL_CARDS = 12;
const MAX_SOURCE = 40_000;

function plain(line) {
  return line.trim().replace(/^\s*(?:[-+*]|\d+\.)\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1")
    .replace(/(?<!`)`([^`]+)`(?!`)/g, "$1").trim();
}

export function suggestRecallCards(markdown) {
  const cards = [];
  const seen = new Set();
  const add = (front, back) => {
    front = front.trim(); back = back.trim();
    if (!front || !back || front.length > 240 || back.length > 400 ||
        front === back || cards.length >= MAX_RECALL_CARDS) return;
    const key = front.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    cards.push({ front, back });
  };
  let fence = null;
  let question = "";
  let section = null;
  const flush = () => {
    if (section && !section.structured && section.lines.length) {
      add(`Recall: ${section.title}`, section.lines.join("\n"));
    }
    section = null;
  };
  const source = String(markdown || "").slice(0, MAX_SOURCE);
  // Ignore a possibly truncated final line rather than generate an incomplete answer.
  const lines = source.split(/\r?\n/);
  if (String(markdown || "").length > MAX_SOURCE) lines.pop();
  for (const raw of lines) {
    if (cards.length >= MAX_RECALL_CARDS) break;
    const marker = raw.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) { fence = marker[1]; question = ""; }
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !raw.slice(marker[0].length).trim()) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = raw.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flush(); question = "";
      section = { title: plain(heading[1]), lines: [], structured: false };
      continue;
    }
    const line = plain(raw);
    if (!line || /^\s*(?:>|\||<|!\[)/.test(line) || /https?:\/\//i.test(line)) continue;
    const q = line.match(/^(?:Q|Question)\s*:\s*(.+)$/i);
    const a = line.match(/^(?:A|Answer)\s*:\s*(.+)$/i);
    if (q) { question = q[1]; if (section) section.structured = true; continue; }
    if (a) {
      if (question) add(question, a[1]);
      question = ""; if (section) section.structured = true;
      continue;
    }
    if (question) question = "";
    const definition = line.match(/^([^:—]{2,80})\s*(?::|\s—\s)\s*(\S.*)$/);
    if (definition && !/[?=<>]/.test(definition[1])) {
      add(`Explain: ${definition[1].trim()}`, definition[2]);
      if (section) section.structured = true;
      continue;
    }
    if (section && section.lines.length < 8) {
      section.lines.push(line);
      // Too long to make a useful flashcard: don't silently omit text.
      if (section.lines.join("\n").length > 400) section.structured = true;
    } else if (section) section.structured = true;
  }
  if (String(markdown || "").length <= MAX_SOURCE) flush();
  return cards;
}
