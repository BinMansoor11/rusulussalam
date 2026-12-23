export type FollowUp = { question: string; goodAnswer: string };
export type Question = {
  id: number;
  title: string;
  approved: boolean;
  use: "opening" | "ending";
  answer: string;
  keyPoints: string[];
  followUps: FollowUp[];
};

/** Reads questions/en.md or ur.md. Throws with the question number when an entry is broken. */
export function parseQuestions(markdown: string): Question[] {
  const text = markdown.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const seen = new Set<number>();
  return text.split(/^## /m).slice(1).map(entry => {
    const heading = /^(\d+)\. (.+)/.exec(entry);
    if (!heading) throw new Error(`Bad question heading: ${entry.slice(0, 40)}`);
    const id = Number(heading[1]);
    const fail = (part: string): never => { throw new Error(`Question ${id}: check ${part}`); };
    if (seen.has(id)) fail("the number, it is used twice");
    seen.add(id);

    const [head, ...parts] = entry.split(/^### /m);
    const section = (name: string) =>
      parts.find(part => part.startsWith(`${name}\n`))?.slice(name.length).trim() || fail(`"${name}"`);
    const status = /^Status: *(draft|approved) *$/m.exec(head)?.[1] ?? fail('"Status"');
    const use = /^Use: *(opening|ending) *$/m.exec(head)?.[1] ?? fail('"Use"');
    const keyPoints = section("Key points").split("\n").filter(line => line.startsWith("- ")).map(line => line.slice(2).trim());
    const followUps = [...section("Follow-ups").matchAll(/^\d+\. (.+)\n+ +- Good answer: (.+)$/gm)]
      .map(match => ({ question: match[1].trim(), goodAnswer: match[2].trim() }));
    if (!keyPoints.length) fail('"Key points"');
    if (followUps.length !== 3) fail('"Follow-ups", there must be 3 with a good answer');

    return {
      id, title: heading[2].trim(), approved: status === "approved", use: use as Question["use"],
      answer: section("Answer"), keyPoints, followUps,
    };
  });
}
