import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { jsComments, shellComments } from "./check-comments.js";

function bodies(comments) {
  return comments.map((comment) => comment.body);
}

test("a slash pair inside a regex is not a javascript comment", () => {
  const text = "const re = /https?:\\/\\//;\nconst n = 1;\nconst klass = /[//]/;\n";
  assert.deepEqual(bodies(jsComments(text)), []);
});

test("a comment inside a template interpolation is reported", () => {
  const text = "const s = `hello ${\n  // real comment\n  1\n}`;\nconst t = `plain // still text`;\n";
  const comments = jsComments(text);
  assert.equal(comments.length, 1);
  assert.match(comments[0].body, /real comment/);
});

test("a hash inside a substitution quote is not a shell comment", () => {
  const text = [
    "echo \"$(echo \"foo # bar\")\"",
    "echo \"`echo \"foo # bar\"`\"",
    "echo $'foo # bar'",
    "echo $((1 + 2))",
    "# real",
    "",
  ].join("\n");
  const comments = shellComments(text);
  assert.deepEqual(bodies(comments), [" real"]);
});

test("a hash inside a nested substitution is not a shell comment", () => {
  const text = "echo \"$(echo \"$(echo \"a # b\")\")\"\n# after\n";
  assert.deepEqual(bodies(shellComments(text)), [" after"]);
});

test("a case arm does not end a command substitution", () => {
  const text = 'echo "$(case $x in x) echo "a # b";; esac)"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a subshell inside a substitution is not its end", () => {
  const text = 'echo "$( ( echo x ) echo "a # b" )"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("an arithmetic for loop inside a substitution is not its end", () => {
  const text = 'echo "$(for ((i=0; i<1; i++)); do echo "a # b"; done)"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a hash glued to a substitution is not a comment", () => {
  const text = "echo $(echo hi)#suffix\necho $((1))#suffix\n# real\n";
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a hash after a case pattern, subshell, or function is a comment", () => {
  const text = [
    "case x in",
    "x)# arm",
    "  echo hi;;",
    "esac",
    "( echo hi )# sub",
    "foo()# fn",
    "{ echo hi; }",
    "for ((i=0; i<1; i++))# loop",
    "do echo hi; done",
    "# real",
    "",
  ].join("\n");
  assert.deepEqual(bodies(shellComments(text)), [" arm", " sub", " fn", " loop", " real"]);
});

test("an argument named case does not hide a later comment", () => {
  const text = 'echo "$(echo case)"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("an assignment prefix does not hide the following case", () => {
  const text = 'echo "$(FOO=bar case x in x) echo "a # b";; esac)"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a command named by a path or punctuation ends command position", () => {
  for (const command of ["/bin/echo", "./run", '"cmd"', "$cmd"]) {
    const dropped = `echo "$(FOO=bar ${command} case x)" # after\n# real\n`;
    assert.deepEqual(bodies(shellComments(dropped)), [" after", " real"], command);
    const quoted = `echo "$(FOO=bar ${command} case x) # in string"\n# real\n`;
    assert.deepEqual(bodies(shellComments(quoted)), [" real"], command);
  }
});

test("an argument named if does not start a case", () => {
  const text = 'echo "$(echo if case)"\n# real\n';
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a comment inside a nested expansion is not skipped", () => {
  const text = "echo ${x-$(echo hi # inside\n)}\n# real\n";
  assert.deepEqual(bodies(shellComments(text)), [" inside", " real"]);
});

test("a brace inside a nested substitution does not end the expansion", () => {
  const text = "echo ${x-$(echo }) # notend\n}\n# real\n";
  assert.deepEqual(bodies(shellComments(text)), [" real"]);
});

test("a regex in a tagged template interpolation is not a comment", () => {
  const text = "const n = 1\nfoo`${/http:\\/\\//}`\n// real\n";
  assert.deepEqual(bodies(jsComments(text)), [" real"]);
});

test("a postfix increment does not turn division into a regex", () => {
  const text = "function f(i, n) {\n  return i++ / n;\n  // real\n}\n";
  assert.deepEqual(bodies(jsComments(text)), [" real"]);
});

test("a nosemgrep directive needs one rule id and a reason", () => {
  const checker = fileURLToPath(new URL("./check-comments.js", import.meta.url));
  const file = join(mkdtempSync(join(tmpdir(), "check-comments-")), "sample.js");
  const statusOf = (directive, open = "//", close = "") => {
    writeFileSync(file, `call(); ${open} ${directive}${close}\n`);
    return spawnSync(process.execPath, [checker, file], { encoding: "utf8" }).status;
  };
  assert.equal(statusOf("nosemgrep: agentguard.js-ssrf-fetch -- loopback only"), 0);
  assert.equal(statusOf("nosemgrep"), 1);
  assert.equal(statusOf("nosem"), 1);
  assert.equal(statusOf("nosemgrep: agentguard.js-ssrf-fetch"), 1);
  assert.equal(statusOf("nosemgrep: rule.one, rule.two -- reason"), 1);
  assert.equal(statusOf("nosemgrep: rule.one -- reason", "//", "\r"), 0);
  assert.equal(statusOf("nosemgrep: rule.one -- reason", "/*", " */"), 0);
  assert.equal(statusOf("nosemgrep: rule.one -- reason\r\nmore", "/*", " */"), 1);
  assert.equal(statusOf("nosemgrep: rule.one -- reason\nmore", "/*", " */"), 1);
  assert.equal(statusOf("nosemgrep: rule.one -- reason\n", "/*", " */"), 1);
});
