import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PREFIXES = [
  "whack", "unbreak", "polish", "brainwave", "experiment",
  "blueprint", "scribble", "tune", "checkpoint"
];

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 12 * 1024 * 1024
  });
}

const ignoredPath = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)(secrets?|credentials?|patient-data|uploads|backups)(\/|$)/i,
  /\.(pem|key|p12|pfx|sqlite|db|zip|pdf|png|jpe?g|webp)$/i
];

function redact(text) {
  return text
    .replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/((?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*)["']?[^"' \s,;]+/gi, "$1[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, "Bearer [REDACTED]");
}

const DESCRIPTION = {
  scribble: "update project documentation",
  checkpoint: "update automated tests",
  brainwave: "improve voice, vision and memory intelligence",
  polish: "improve application interface",
  blueprint: "improve application structure and data model",
  tune: "improve application performance",
  unbreak: "fix application behaviour",
  experiment: "explore implementation approach",
  whack: "add new application functionality"
};

// Every changed file votes for the category it most looks like; added lines add weaker votes. The top category is the suggestion,
// and any close second is returned too, so a change that is really two things is shown as such and the developer decides.
export function rank(files, diff) {
  const score = Object.fromEntries(Object.keys(DESCRIPTION).map(k => [k, 0]));
  for (const f of files) {
    const n = f.toLowerCase();
    if (/(^|\/)(readme|changelog|license)|\.md$|(^|\/)docs\//.test(n)) score.scribble += 3;
    else if (/\.(test|spec)\.[^.]+$|(^|\/)(__tests__|test|tests)\//.test(n)) score.checkpoint += 3;
    else if (/\.(css|scss)$|\/components?\/|\/views\/|\.jsx$|\.tsx$|\.html$/.test(n)) score.polish += 2;
    else if (/(^|\/)migrations?\/|schema|architecture|(^|\/)shared\//.test(n)) score.blueprint += 2;
    else if (/(^|\/)(memory|ai|llm|ml|vision|voice|recall|supportive|knowledge)([\/.]|$)|\/(voice|vision|memory)\//.test(n)) score.brainwave += 2;
    else if (/(^|\/)(scripts|\.github|\.githooks)\/|package(-lock)?\.json$|dockerfile/.test(n)) score.blueprint += 1;
    else score.whack += 1;
  }
  const added = diff.split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).join("\n").toLowerCase();
  if (/\b(optimi[sz]e|cache|debounce|lazy|gzip|performance)\b/.test(added)) score.tune += 2;
  if (/\b(fix(es|ed)?|bug|regression|incorrect|crash|timeout)\b/.test(added)) score.unbreak += 2;
  if (/\b(prototype|experiment|spike)\b/.test(added)) score.experiment += 1;
  if (/(^|\n)\+\s*(export )?(async )?function |=>\s*\{|\n\+\s*r\.(get|post|put|delete)\(/.test(added) && !files.every(f => /\.md$/i.test(f))) score.whack += 1;
  return Object.entries(score).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
}

function fallback(files, diff) {
  const ranked = rank(files, diff);
  const [top = ["whack", 1]] = ranked;
  const others = ranked.slice(1).filter(([, v]) => v >= top[1] * 0.5).map(([k]) => `${k}: ${DESCRIPTION[k]}`);
  const areas = [...new Set(files.map(f => path.basename(f).replace(/(.)\.[^.]+$/, "$1")))].slice(0, 3).join(", ");
  const more = files.length > 3 ? ` +${files.length - 3} more` : "";
  return { message: `${top[0]}: ${DESCRIPTION[top[0]]} (${areas}${more})`, others };
}

async function aiClassify(files, diff) {
  const local = fallback(files, diff);
  if (process.env.WHACKIEST_AI_ENABLED !== "true" || !process.env.OPENROUTER_API_KEY) {
    return local;
  }

  const prompt = `Classify this staged Git change into exactly one category:
whack=new feature; unbreak=bug fix; polish=UI/UX; brainwave=AI/ML;
experiment=prototype; blueprint=architecture/refactor; scribble=documentation;
tune=performance; checkpoint=tests/validation.
Choose the dominant purpose. Do not infer features not shown in the diff.
Return JSON only: {"prefix":"allowed-prefix","description":"imperative summary, max 80 chars"}.

FILES:
${files.join("\n")}

STAGED DIFF:
${diff.slice(0, 18000)}`;

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.WHACKIEST_MODEL || "openai/gpt-4o-mini",
        temperature: 0.1,
        messages: [
          { role: "system", content: "You are a precise commit classifier. Return valid JSON only." },
          { role: "user", content: prompt }
        ]
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Classifier HTTP ${response.status}`);
    const payload = await response.json();
    const raw = payload.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    const prefix = String(parsed.prefix || "").toLowerCase();
    const description = String(parsed.description || "").replace(/[\r\n:]/g, " ").trim().slice(0, 80);
    if (!PREFIXES.includes(prefix) || description.length < 5) throw new Error("Invalid model response");
    return { message: `${prefix}: ${description}`, others: local.others };
  } catch (error) {
    console.warn(`AI classification unavailable (${error.message}); using local rules.`);
    return local;
  }
}

async function main() {
  const staged = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"])
    .split("\n").filter(Boolean);
  if (!staged.length) return console.log("No staged changes.");

  const eligible = staged.filter(file => !ignoredPath.some(pattern => pattern.test(file)));
  if (!eligible.length) return console.warn("wHACKiest: only sensitive-looking or binary files are staged, so no suggestion was made. Write the message yourself: <prefix>: <description>.");

  const diff = git(["diff", "--cached", "--no-ext-diff", "--unified=2", "--", ...eligible]);
  const { message, others } = await aiClassify(eligible, redact(diff));
  const gitDir = git(["rev-parse", "--git-dir"]).trim();
  // Lines starting with # are comments in the commit editor and are dropped by git, so the alternatives are only a hint.
  const hint = others.length
    ? `\n${others.map(o => `# Also looks like: ${o}`).join("\n")}\n# This change covers more than one kind of work. Keep the line above, pick another prefix, or split it into separate commits.\n`
    : "";
  fs.writeFileSync(path.join(gitDir, "WHACKIEST_SUGGESTION"), `${message}\n${hint}`, { mode: 0o600 });
  console.log(`\nSuggested wHACKiest commit:\n  ${message}`);
  if (others.length) console.log(`  (also looks like: ${others.join("; ")} - consider splitting)`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
