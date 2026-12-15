import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createParser } from "@openuidev/lang-core";
import { RECORDED_AUDITS } from "../src/lib/fixtures/recorded.ts";
import { chunkOpenUIProgram } from "../src/lib/openui/program.ts";

const specPath = path.resolve(process.cwd(), "src/generated/spec.json");
const spec = JSON.parse(fs.readFileSync(specPath, "utf8")) as {
  root: string;
  schema: Record<string, unknown>;
};

describe("OpenUI Lang 1.0 schema & streaming parser validation", () => {
  const parser = createParser(spec.schema, spec.root);

  it("parses every recorded Monid fixture into a valid AuditSheet tree with zero validation errors", () => {
    for (const [slug, bundle] of Object.entries(RECORDED_AUDITS)) {
      const parsed = parser.parse(bundle.program) as {
        root?: { type?: string; typeName?: string; props?: Record<string, unknown> } | null;
        meta?: {
          incomplete?: boolean;
          errors?: Array<{ message: string }>;
          unresolved?: string[];
        };
      };

      assert.ok(parsed.root, `${slug}: expected non-null OpenUI root element`);
      assert.equal(parsed.root?.type, "element", `${slug}: root node type must be element`);
      assert.equal(parsed.root?.typeName, "AuditSheet", `${slug}: root typeName must be AuditSheet`);
      assert.equal(
        parsed.meta?.errors?.length ?? 0,
        0,
        `${slug}: parser returned errors: ${JSON.stringify(parsed.meta?.errors)}`,
      );
      assert.equal(
        parsed.meta?.unresolved?.length ?? 0,
        0,
        `${slug}: parser left unresolved refs: ${JSON.stringify(parsed.meta?.unresolved)}`,
      );
      assert.equal(parsed.meta?.incomplete, false, `${slug}: complete program flagged incomplete`);

      const props = parsed.root?.props ?? {};
      assert.ok(Array.isArray(props.callouts) && props.callouts.length >= 2, `${slug}: callouts`);
      assert.ok(Array.isArray(props.milestones) && props.milestones.length >= 2, `${slug}: milestones`);
      assert.ok(props.simulator && typeof props.simulator === "object", `${slug}: simulator`);
      assert.ok(Array.isArray(props.quotes) && props.quotes.length >= 2, `${slug}: quotes`);
      assert.ok(Array.isArray(props.leads) && props.leads.length >= 1, `${slug}: leads`);
    }
  });

  it("handles progressive line-by-line streaming chunks without null-root flashes", () => {
    const sony = RECORDED_AUDITS["sony-wh-1000xm5"];
    const chunks = chunkOpenUIProgram(sony.program);
    assert.ok(chunks.length >= 10, "expected multi-line OpenUI program");

    for (let i = 1; i <= chunks.length; i += 1) {
      const partial = chunks.slice(0, i).join("\n");
      const parsed = parser.parse(partial) as {
        root?: { typeName?: string } | null;
      };
      assert.equal(
        parsed.root?.typeName,
        "AuditSheet",
        `chunk ${i}: root must resolve immediately during progressive streaming`,
      );
    }
  });
});
