import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
}
function read(relative, limit = 10000) {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").slice(0, limit) : "";
}

async function main() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Set OPENROUTER_API_KEY before generating the README.");

  const trackedFiles = git(["ls-files"]).split("\n").filter(Boolean)
    .filter(f => !/(^|\/)(node_modules|dist|build|coverage|uploads|patient-data|secrets?)(\/|$)/i.test(f))
    .filter(f => !/(^|\/)\.env($|\.)/i.test(f))
    .slice(0, 300);

  const context = {
    projectBrief: read("docs/problem-statement.md"),
    currentReadme: read("README.md", 14000),
    packageJson: read("package.json", 8000),
    architectureDoc: read("docs/architecture.md", 10000),
    trackedFiles
  };

  const prompt = `Write a polished, project-specific README.md using only the evidence below.
Requirements:
- Explain the problem, intended users, solution, architecture, technologies, setup, testing and limitations where supported.
- Clearly separate implemented features from planned/not-yet-built features.
- Never invent commands, endpoints, environment variables, test results, integrations or capabilities.
- Preserve useful factual material from the existing README.
- Do not include secrets, patient information or personal data.
- Return Markdown only, without an outer code fence.

EVIDENCE:
${JSON.stringify(context, null, 2)}`;

  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.WHACKIEST_MODEL || "openai/gpt-4o-mini",
      temperature: 0.15,
      messages: [
        { role: "system", content: "You are a conservative technical documentation engineer. Accuracy is more important than completeness." },
        { role: "user", content: prompt }
      ]
    }),
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error(`README generation failed: HTTP ${response.status}`);
  const data = await response.json();
  const markdown = data.choices?.[0]?.message?.content?.trim();
  if (!markdown || markdown.length < 500 || /^```/m.test(markdown)) {
    throw new Error("Generated README failed basic output validation.");
  }

  const output = process.env.README_OUTPUT || "README.generated.md";
  if (path.isAbsolute(output) || output.split(/[\\/]/).includes("..")) {
    throw new Error("README_OUTPUT must be a safe repository-relative path.");
  }
  fs.writeFileSync(path.join(root, output), markdown + "\n", { flag: "w" });
  console.log(`Generated ${output}. Review all claims before publishing.`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
